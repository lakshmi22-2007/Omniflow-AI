import { Router } from 'express';
import { and, asc, eq, gte, lt } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  appointments,
  branches,
  doctorAvailabilityBlocks,
  doctors,
  patients,
} from '../../db/schema.ts';
import { getNextTokenNumber } from '../lib/clinicQueueMath.ts';
import {
  buildWeekCalendarDays,
  checkSlotBookingConflict,
  clampTzOffset,
  generateDoctorDaySchedule,
  getWeekDateKeys,
  isBlockingType,
  localDateTimeToUtcMs,
  utcMsToLocalDateKey,
  validateAvailabilityBlockInput,
  type AvailabilityBlock,
  type AvailabilityBlockType,
  type ScheduleAppointment,
  type ScheduleDoctor,
} from '../lib/clinicScheduleMath.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const clinicAppointmentsRouter = Router();

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createAppointmentSchema = z
  .object({
    doctorId: z.string().uuid(),
    branchId: z.string().uuid().optional(),
    scheduledAt: z.string().datetime(),
    durationMin: z.coerce.number().int().min(10).max(120).default(15),
    appointmentType: z.enum(['booked', 'walk_in']).default('booked'),
    status: z.enum(['scheduled', 'checked_in']).default('scheduled'),
    chiefComplaint: z.string().trim().min(2).max(240),
    patientId: z.string().uuid().optional(),
    newPatient: z
      .object({
        fullName: z.string().trim().min(2).max(120),
        phone: z.string().trim().min(7).max(20),
        gender: z.enum(['male', 'female', 'other']).default('other'),
        bloodGroup: z.string().trim().max(8).optional(),
      })
      .optional(),
  })
  .refine((d) => Boolean(d.patientId) || Boolean(d.newPatient), {
    message: 'Select an existing patient or enter new patient registration details.',
  });

const updateAppointmentSchema = z.object({
  doctorId: z.string().uuid().optional(),
  scheduledAt: z.string().datetime().optional(),
  durationMin: z.coerce.number().int().min(10).max(120).optional(),
  status: z
    .enum(['scheduled', 'checked_in', 'in_consultation', 'completed', 'cancelled'])
    .optional(),
  chiefComplaint: z.string().trim().min(2).max(240).optional(),
});

const createBlockSchema = z.object({
  doctorId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  blockType: z.enum(['available', 'break', 'leave', 'procedure']),
  title: z.string().trim().min(2).max(120),
  dateKey: z.string().regex(DATE_KEY_REGEX, 'Date must be in YYYY-MM-DD format.'),
  startHour: z.coerce.number().int().min(0).max(23),
  startMinute: z.coerce.number().int().min(0).max(59),
  endHour: z.coerce.number().int().min(0).max(23),
  endMinute: z.coerce.number().int().min(0).max(59),
  tzOffsetMin: z.coerce.number().int().min(-840).max(840).default(-330),
  slotDurationMin: z.coerce.number().int().default(15),
  repeatDays: z.coerce.number().int().min(1).max(7).default(1),
  notes: z.string().trim().max(240).optional(),
});

/**
 * Seeds default OPD availability shifts, lunch breaks, a sample procedure block,
 * and a few upcoming scheduled appointments for clinic tenants once if no availability
 * blocks have been configured yet.
 */
async function ensureClinicCalendarSeeded(
  tenantId: string,
  industry: string,
  tzOffsetMin: number
) {
  if (industry !== 'clinic') return;

  const [existingBlocks, docRows, patRows, branchRows] = await Promise.all([
    db
      .select({ id: doctorAvailabilityBlocks.id })
      .from(doctorAvailabilityBlocks)
      .where(eq(doctorAvailabilityBlocks.tenantId, tenantId))
      .limit(1),
    db.select().from(doctors).where(eq(doctors.tenantId, tenantId)).orderBy(asc(doctors.fullName)),
    db.select().from(patients).where(eq(patients.tenantId, tenantId)).orderBy(asc(patients.fullName)),
    db.select().from(branches).where(eq(branches.tenantId, tenantId)).limit(1),
  ]);

  if (existingBlocks.length > 0 || docRows.length === 0 || branchRows.length === 0) return;

  const todayKey = utcMsToLocalDateKey(Date.now(), tzOffsetMin);
  const weekKeys = getWeekDateKeys(todayKey);
  const branchId = docRows[0].branchId || branchRows[0].id;

  const blockRows: Array<typeof doctorAvailabilityBlocks.$inferInsert> = [];

  // Create Mon–Sat OPD shifts & lunch breaks for each doctor across the current week
  for (let dayIdx = 0; dayIdx < 6; dayIdx++) {
    const dk = weekKeys[dayIdx];
    for (let docIdx = 0; docIdx < docRows.length; docIdx++) {
      const doc = docRows[docIdx];
      const slotDur = doc.avgConsultMin >= 20 ? 20 : 15;

      // Morning OPD Shift 09:00–13:00
      blockRows.push({
        tenantId,
        branchId: doc.branchId || branchId,
        doctorId: doc.id,
        blockType: 'available',
        title: 'Morning OPD Shift',
        startTime: new Date(localDateTimeToUtcMs(dk, 9, 0, tzOffsetMin)),
        endTime: new Date(localDateTimeToUtcMs(dk, 13, 0, tzOffsetMin)),
        slotDurationMin: slotDur,
        notes: 'Standard morning outpatient consultation block',
      });

      // Midday Lunch Break 13:00–14:00
      blockRows.push({
        tenantId,
        branchId: doc.branchId || branchId,
        doctorId: doc.id,
        blockType: 'break',
        title: 'Lunch & Charting Break',
        startTime: new Date(localDateTimeToUtcMs(dk, 13, 0, tzOffsetMin)),
        endTime: new Date(localDateTimeToUtcMs(dk, 14, 0, tzOffsetMin)),
        slotDurationMin: slotDur,
        notes: 'Clinic midday break',
      });

      // Evening OPD Shift 14:00–19:00
      blockRows.push({
        tenantId,
        branchId: doc.branchId || branchId,
        doctorId: doc.id,
        blockType: 'available',
        title: 'Afternoon & Evening OPD',
        startTime: new Date(localDateTimeToUtcMs(dk, 14, 0, tzOffsetMin)),
        endTime: new Date(localDateTimeToUtcMs(dk, 19, 0, tzOffsetMin)),
        slotDurationMin: slotDur,
        notes: 'Afternoon follow-ups and evening walk-in consultations',
      });

      // Add a realistic procedure/rounds block on today or tomorrow for Dr. 1
      if (docIdx === 0 && dk === todayKey) {
        blockRows.push({
          tenantId,
          branchId: doc.branchId || branchId,
          doctorId: doc.id,
          blockType: 'procedure',
          title: 'Diagnostic ECG & Case Review',
          startTime: new Date(localDateTimeToUtcMs(dk, 15, 0, tzOffsetMin)),
          endTime: new Date(localDateTimeToUtcMs(dk, 16, 0, tzOffsetMin)),
          slotDurationMin: slotDur,
          notes: 'Reserved for scheduled ECG interpretation & inpatient consults',
        });
      }
    }
  }

  if (blockRows.length > 0) {
    await db.insert(doctorAvailabilityBlocks).values(blockRows);
  }

  // Also add 3 upcoming booked appointments in this week if patients exist and future bookings are sparse
  if (patRows.length > 0) {
    const existingAppts = await db
      .select({ tokenNo: appointments.tokenNo, scheduledAt: appointments.scheduledAt })
      .from(appointments)
      .where(eq(appointments.tenantId, tenantId));

    const futureCount = existingAppts.filter(
      (a) => new Date(a.scheduledAt).getTime() > Date.now() + 2 * 3_600_000
    ).length;

    if (futureCount < 2) {
      let nextTok = getNextTokenNumber(existingAppts.map((a) => a.tokenNo));
      const todayIdx = Math.max(0, weekKeys.indexOf(todayKey));
      const tomorrowKey = weekKeys[Math.min(5, todayIdx + 1)] ?? todayKey;
      const dayAfterKey = weekKeys[Math.min(5, todayIdx + 2)] ?? tomorrowKey;

      const dr1 = docRows[0];
      const dr2 = docRows[1] ?? docRows[0];

      await db.insert(appointments).values([
        {
          tenantId,
          branchId: dr1.branchId || branchId,
          patientId: patRows[0].id,
          doctorId: dr1.id,
          tokenNo: nextTok++,
          appointmentType: 'booked',
          scheduledAt: new Date(localDateTimeToUtcMs(tomorrowKey, 10, 0, tzOffsetMin)),
          durationMin: 15,
          status: 'scheduled',
          estimatedWaitMin: 10,
          chiefComplaint: 'Scheduled HbA1c & fasting glucose review (Synthetic)',
        },
        {
          tenantId,
          branchId: dr2.branchId || branchId,
          patientId: patRows[1 % patRows.length].id,
          doctorId: dr2.id,
          tokenNo: nextTok++,
          appointmentType: 'booked',
          scheduledAt: new Date(localDateTimeToUtcMs(tomorrowKey, 11, 0, tzOffsetMin)),
          durationMin: 15,
          status: 'scheduled',
          estimatedWaitMin: 8,
          chiefComplaint: 'Pediatric growth & vaccination review (Synthetic)',
        },
        {
          tenantId,
          branchId: dr1.branchId || branchId,
          patientId: patRows[2 % patRows.length].id,
          doctorId: dr1.id,
          tokenNo: nextTok++,
          appointmentType: 'booked',
          scheduledAt: new Date(localDateTimeToUtcMs(dayAfterKey, 16, 30, tzOffsetMin)),
          durationMin: 30,
          status: 'scheduled',
          estimatedWaitMin: 12,
          chiefComplaint: 'Comprehensive preventive cardiac screening (Synthetic)',
        },
      ]);
    }
  }
}

// Helper to fetch normalized tenant appointments and blocks overlapping a UTC range
async function loadScheduleRangeData(tenantId: string, rangeStart: Date, rangeEnd: Date) {
  const [branchRows, doctorRows, patientRows, apptRows, blockRows] = await Promise.all([
    db
      .select({ id: branches.id, name: branches.name, code: branches.code })
      .from(branches)
      .where(eq(branches.tenantId, tenantId))
      .orderBy(asc(branches.name)),
    db
      .select()
      .from(doctors)
      .where(eq(doctors.tenantId, tenantId))
      .orderBy(asc(doctors.fullName)),
    db
      .select({
        id: patients.id,
        uhid: patients.uhid,
        fullName: patients.fullName,
        phone: patients.phone,
        gender: patients.gender,
        bloodGroup: patients.bloodGroup,
        isSynthetic: patients.isSynthetic,
      })
      .from(patients)
      .where(eq(patients.tenantId, tenantId))
      .orderBy(asc(patients.fullName)),
    db
      .select({
        id: appointments.id,
        branchId: appointments.branchId,
        branchName: branches.name,
        patientId: appointments.patientId,
        patientName: patients.fullName,
        patientUhid: patients.uhid,
        patientPhone: patients.phone,
        doctorId: appointments.doctorId,
        doctorName: doctors.fullName,
        doctorSpecialization: doctors.specialization,
        tokenNo: appointments.tokenNo,
        appointmentType: appointments.appointmentType,
        scheduledAt: appointments.scheduledAt,
        durationMin: appointments.durationMin,
        status: appointments.status,
        chiefComplaint: appointments.chiefComplaint,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
      .innerJoin(branches, eq(appointments.branchId, branches.id))
      .where(
        and(
          eq(appointments.tenantId, tenantId),
          gte(appointments.scheduledAt, rangeStart),
          lt(appointments.scheduledAt, rangeEnd)
        )
      )
      .orderBy(asc(appointments.scheduledAt)),
    db
      .select({
        id: doctorAvailabilityBlocks.id,
        branchId: doctorAvailabilityBlocks.branchId,
        doctorId: doctorAvailabilityBlocks.doctorId,
        doctorName: doctors.fullName,
        doctorSpecialization: doctors.specialization,
        blockType: doctorAvailabilityBlocks.blockType,
        title: doctorAvailabilityBlocks.title,
        startTime: doctorAvailabilityBlocks.startTime,
        endTime: doctorAvailabilityBlocks.endTime,
        slotDurationMin: doctorAvailabilityBlocks.slotDurationMin,
        notes: doctorAvailabilityBlocks.notes,
      })
      .from(doctorAvailabilityBlocks)
      .innerJoin(doctors, eq(doctorAvailabilityBlocks.doctorId, doctors.id))
      .where(
        and(
          eq(doctorAvailabilityBlocks.tenantId, tenantId),
          lt(doctorAvailabilityBlocks.startTime, rangeEnd),
          gte(doctorAvailabilityBlocks.endTime, rangeStart)
        )
      )
      .orderBy(asc(doctorAvailabilityBlocks.startTime)),
  ]);

  const normalizedDoctors: ScheduleDoctor[] = doctorRows.map((d) => ({
    id: d.id,
    branchId: d.branchId,
    fullName: d.fullName,
    specialization: d.specialization,
    registrationNo: d.registrationNo,
    consultationFee: Number(d.consultationFee ?? 500),
    avgConsultMin: d.avgConsultMin,
    isAvailable: d.isAvailable,
  }));

  const normalizedAppts: ScheduleAppointment[] = apptRows.map((a) => ({
    id: a.id,
    branchId: a.branchId,
    branchName: a.branchName,
    patientId: a.patientId,
    patientName: a.patientName,
    patientUhid: a.patientUhid,
    patientPhone: a.patientPhone,
    doctorId: a.doctorId,
    doctorName: a.doctorName,
    doctorSpecialization: a.doctorSpecialization,
    tokenNo: a.tokenNo,
    appointmentType: a.appointmentType === 'walk_in' ? 'walk_in' : 'booked',
    scheduledAt: new Date(a.scheduledAt).toISOString(),
    durationMin: a.durationMin || 15,
    status: a.status as ScheduleAppointment['status'],
    chiefComplaint: a.chiefComplaint,
  }));

  const normalizedBlocks: AvailabilityBlock[] = blockRows.map((b) => ({
    id: b.id,
    branchId: b.branchId,
    doctorId: b.doctorId,
    doctorName: b.doctorName,
    doctorSpecialization: b.doctorSpecialization,
    blockType: b.blockType as AvailabilityBlockType,
    title: b.title,
    startTime: new Date(b.startTime).toISOString(),
    endTime: new Date(b.endTime).toISOString(),
    slotDurationMin: b.slotDurationMin || 15,
    notes: b.notes,
  }));

  return {
    branches: branchRows,
    doctors: normalizedDoctors,
    patients: patientRows,
    appointments: normalizedAppts,
    availabilityBlocks: normalizedBlocks,
  };
}

// GET /api/clinic/appointments/calendar — Calendar week/day grid, bookable slots & availability blocks
clinicAppointmentsRouter.get(
  '/calendar',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const industry = req.tenantContext!.industry;

    const rawTz = typeof req.query.tzOffsetMin === 'string' ? Number(req.query.tzOffsetMin) : -330;
    const tzOffsetMin = clampTzOffset(rawTz);
    const todayDateKey = utcMsToLocalDateKey(Date.now(), tzOffsetMin);

    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : todayDateKey;
    const selectedDateKey = DATE_KEY_REGEX.test(rawDate) ? rawDate : todayDateKey;
    const doctorFilter = typeof req.query.doctorId === 'string' ? req.query.doctorId.trim() : '';

    try {
      await ensureClinicCalendarSeeded(tenantId, industry, tzOffsetMin);

      const weekKeys = getWeekDateKeys(selectedDateKey);
      const rangeStart = new Date(localDateTimeToUtcMs(weekKeys[0], 0, 0, tzOffsetMin));
      const rangeEnd = new Date(localDateTimeToUtcMs(weekKeys[6], 23, 59, tzOffsetMin) + 60_000);

      const loaded = await loadScheduleRangeData(tenantId, rangeStart, rangeEnd);

      const filteredDoctors = doctorFilter
        ? loaded.doctors.filter((d) => d.id === doctorFilter)
        : loaded.doctors;
      const filteredAppts = doctorFilter
        ? loaded.appointments.filter((a) => a.doctorId === doctorFilter)
        : loaded.appointments;
      const filteredBlocks = doctorFilter
        ? loaded.availabilityBlocks.filter((b) => b.doctorId === doctorFilter)
        : loaded.availabilityBlocks;

      const daySchedules = filteredDoctors.map((doc) =>
        generateDoctorDaySchedule({
          dateKey: selectedDateKey,
          tzOffsetMin,
          doctor: doc,
          appointments: filteredAppts,
          availabilityBlocks: filteredBlocks,
          startHour: 9,
          endHour: 19,
        })
      );

      const weekDays = buildWeekCalendarDays({
        selectedDateKey,
        todayDateKey,
        tzOffsetMin,
        appointments: filteredAppts,
        availabilityBlocks: filteredBlocks,
      });

      const activeWeekAppts = filteredAppts.filter((a) => a.status !== 'cancelled');
      const totalOpenSlotsDay = daySchedules.reduce((s, d) => s + d.openSlotCount, 0);
      const totalBookedSlotsDay = daySchedules.reduce((s, d) => s + d.bookedSlotCount, 0);
      const dayCapacity = totalOpenSlotsDay + totalBookedSlotsDay;

      return res.json({
        serverTime: new Date().toISOString(),
        tenantIndustry: industry,
        selectedDateKey,
        todayDateKey,
        tzOffsetMin,
        weekRange: {
          startDateKey: weekKeys[0],
          endDateKey: weekKeys[6],
        },
        branches: loaded.branches,
        doctors: loaded.doctors,
        patients: loaded.patients,
        daySchedules,
        weekDays,
        availabilityBlocks: filteredBlocks,
        summary: {
          weekScheduledCount: activeWeekAppts.length,
          weekCheckedInCount: activeWeekAppts.filter(
            (a) => a.status === 'checked_in' || a.status === 'in_consultation'
          ).length,
          selectedDayBookedCount: totalBookedSlotsDay,
          selectedDayOpenSlots: totalOpenSlotsDay,
          selectedDayUtilizationPct:
            dayCapacity > 0 ? Math.round((totalBookedSlotsDay / dayCapacity) * 100) : 0,
          shiftBlocksCount: filteredBlocks.filter((b) => b.blockType === 'available').length,
          unavailableBlocksCount: filteredBlocks.filter((b) => isBlockingType(b.blockType)).length,
          activeDoctorsCount: loaded.doctors.filter((d) => d.isAvailable).length,
          totalDoctorsCount: loaded.doctors.length,
        },
      });
    } catch (err) {
      console.error('GET /api/clinic/appointments/calendar error:', err);
      return res.status(500).json({ error: 'Unable to load clinic appointment calendar.' });
    }
  }
);

// POST /api/clinic/appointments — Book a patient into a specific doctor calendar slot
clinicAppointmentsRouter.post(
  '/',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const parsed = createAppointmentSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid appointment booking payload.',
      });
    }

    const d = parsed.data;
    const candidateStartMs = Date.parse(d.scheduledAt);
    const candidateEndMs = candidateStartMs + d.durationMin * 60_000;

    try {
      const [doctor] = await db
        .select()
        .from(doctors)
        .where(and(eq(doctors.id, d.doctorId), eq(doctors.tenantId, tenantId)))
        .limit(1);

      if (!doctor) {
        return res.status(404).json({ error: 'Selected doctor not found in this organization.' });
      }

      const branchId = d.branchId || doctor.branchId;
      const dayWindowStart = new Date(candidateStartMs - 24 * 3_600_000);
      const dayWindowEnd = new Date(candidateEndMs + 24 * 3_600_000);

      const created = await db.transaction(async (tx) => {
        const [existingApptRows, existingBlockRows] = await Promise.all([
          tx
            .select({
              id: appointments.id,
              branchId: appointments.branchId,
              patientId: appointments.patientId,
              patientName: patients.fullName,
              patientUhid: patients.uhid,
              patientPhone: patients.phone,
              doctorId: appointments.doctorId,
              tokenNo: appointments.tokenNo,
              appointmentType: appointments.appointmentType,
              scheduledAt: appointments.scheduledAt,
              durationMin: appointments.durationMin,
              status: appointments.status,
              chiefComplaint: appointments.chiefComplaint,
            })
            .from(appointments)
            .innerJoin(patients, eq(appointments.patientId, patients.id))
            .where(
              and(
                eq(appointments.tenantId, tenantId),
                eq(appointments.doctorId, doctor.id),
                gte(appointments.scheduledAt, dayWindowStart),
                lt(appointments.scheduledAt, dayWindowEnd)
              )
            ),
          tx
            .select()
            .from(doctorAvailabilityBlocks)
            .where(
              and(
                eq(doctorAvailabilityBlocks.tenantId, tenantId),
                eq(doctorAvailabilityBlocks.doctorId, doctor.id),
                lt(doctorAvailabilityBlocks.startTime, dayWindowEnd),
                gte(doctorAvailabilityBlocks.endTime, dayWindowStart)
              )
            ),
        ]);

        const conflict = checkSlotBookingConflict({
          doctorId: doctor.id,
          candidateStartMs,
          candidateEndMs,
          existingAppointments: existingApptRows.map((a) => ({
            ...a,
            branchName: '',
            doctorName: doctor.fullName,
            doctorSpecialization: doctor.specialization,
            appointmentType: a.appointmentType === 'walk_in' ? 'walk_in' : 'booked',
            scheduledAt: new Date(a.scheduledAt).toISOString(),
            durationMin: a.durationMin || 15,
            status: a.status as ScheduleAppointment['status'],
          })),
          availabilityBlocks: existingBlockRows.map((b) => ({
            id: b.id,
            branchId: b.branchId,
            doctorId: b.doctorId,
            doctorName: doctor.fullName,
            doctorSpecialization: doctor.specialization,
            blockType: b.blockType as AvailabilityBlockType,
            title: b.title,
            startTime: new Date(b.startTime).toISOString(),
            endTime: new Date(b.endTime).toISOString(),
            slotDurationMin: b.slotDurationMin || 15,
            notes: b.notes,
          })),
        });

        if (conflict.hasConflict) {
          throw new Error(`CONFLICT:${conflict.message}`);
        }

        let resolvedPatientId = d.patientId;
        if (!resolvedPatientId && d.newPatient) {
          const uhid = `UHID-${Math.floor(100000 + Math.random() * 899999)}`;
          const [newPat] = await tx
            .insert(patients)
            .values({
              tenantId,
              uhid,
              fullName: d.newPatient.fullName,
              phone: d.newPatient.phone,
              gender: d.newPatient.gender,
              bloodGroup: d.newPatient.bloodGroup || null,
              isSynthetic: false,
            })
            .returning({ id: patients.id });
          resolvedPatientId = newPat.id;
        } else if (resolvedPatientId) {
          const [patCheck] = await tx
            .select({ id: patients.id })
            .from(patients)
            .where(and(eq(patients.id, resolvedPatientId), eq(patients.tenantId, tenantId)))
            .limit(1);
          if (!patCheck) {
            throw new Error('PATIENT_NOT_FOUND');
          }
        }

        const allTenantTokens = await tx
          .select({ tokenNo: appointments.tokenNo })
          .from(appointments)
          .where(eq(appointments.tenantId, tenantId));

        const nextTokenNo = getNextTokenNumber(allTenantTokens.map((t) => t.tokenNo));

        const [inserted] = await tx
          .insert(appointments)
          .values({
            tenantId,
            branchId,
            patientId: resolvedPatientId!,
            doctorId: doctor.id,
            tokenNo: nextTokenNo,
            appointmentType: d.appointmentType,
            scheduledAt: new Date(candidateStartMs),
            durationMin: d.durationMin,
            status: d.status,
            estimatedWaitMin: Math.max(5, Math.round((doctor.avgConsultMin || 15) * 0.6)),
            chiefComplaint: d.chiefComplaint,
          })
          .returning();

        return inserted;
      });

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.appointment_booked',
        resourceType: 'appointment',
        resourceId: created.id,
        metadata: {
          tokenNo: created.tokenNo,
          doctorName: doctor.fullName,
          scheduledAt: created.scheduledAt,
          durationMin: created.durationMin,
          status: created.status,
        },
      });

      return res.status(201).json({ appointment: created });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('CONFLICT:')) {
        return res.status(409).json({ error: err.message.replace('CONFLICT:', '') });
      }
      if (err instanceof Error && err.message === 'PATIENT_NOT_FOUND') {
        return res.status(404).json({ error: 'Selected patient not found.' });
      }
      console.error('POST /api/clinic/appointments error:', err);
      return res.status(500).json({ error: 'Unable to book clinic appointment.' });
    }
  }
);

// PATCH /api/clinic/appointments/:id — Reschedule slot, update duration/doctor, or change status
clinicAppointmentsRouter.patch(
  '/:id',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const appointmentId = String(req.params.id);
    if (!UUID_REGEX.test(appointmentId)) {
      return res.status(400).json({ error: 'Invalid appointment ID.' });
    }
    const parsed = updateAppointmentSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid appointment update payload.',
      });
    }

    const d = parsed.data;

    try {
      const [existing] = await db
        .select()
        .from(appointments)
        .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'Appointment not found.' });
      }

      const targetDoctorId = d.doctorId ?? existing.doctorId;
      const targetStartMs = d.scheduledAt
        ? Date.parse(d.scheduledAt)
        : new Date(existing.scheduledAt).getTime();
      const targetDurationMin = d.durationMin ?? existing.durationMin ?? 15;
      const targetEndMs = targetStartMs + targetDurationMin * 60_000;
      const targetStatus = d.status ?? existing.status;

      const [doctor] = await db
        .select()
        .from(doctors)
        .where(and(eq(doctors.id, targetDoctorId), eq(doctors.tenantId, tenantId)))
        .limit(1);

      if (!doctor) {
        return res.status(404).json({ error: 'Target doctor not found.' });
      }

      const updated = await db.transaction(async (tx) => {
        // Run conflict verification if rescheduling or changing doctor while active
        const isTimeOrDoctorChanged =
          Boolean(d.scheduledAt) || Boolean(d.durationMin) || Boolean(d.doctorId);

        if (isTimeOrDoctorChanged && targetStatus !== 'cancelled') {
          const winStart = new Date(targetStartMs - 24 * 3_600_000);
          const winEnd = new Date(targetEndMs + 24 * 3_600_000);

          const [otherAppts, docBlocks] = await Promise.all([
            tx
              .select({
                id: appointments.id,
                branchId: appointments.branchId,
                patientId: appointments.patientId,
                patientName: patients.fullName,
                patientUhid: patients.uhid,
                patientPhone: patients.phone,
                doctorId: appointments.doctorId,
                tokenNo: appointments.tokenNo,
                appointmentType: appointments.appointmentType,
                scheduledAt: appointments.scheduledAt,
                durationMin: appointments.durationMin,
                status: appointments.status,
                chiefComplaint: appointments.chiefComplaint,
              })
              .from(appointments)
              .innerJoin(patients, eq(appointments.patientId, patients.id))
              .where(
                and(
                  eq(appointments.tenantId, tenantId),
                  eq(appointments.doctorId, targetDoctorId),
                  gte(appointments.scheduledAt, winStart),
                  lt(appointments.scheduledAt, winEnd)
                )
              ),
            tx
              .select()
              .from(doctorAvailabilityBlocks)
              .where(
                and(
                  eq(doctorAvailabilityBlocks.tenantId, tenantId),
                  eq(doctorAvailabilityBlocks.doctorId, targetDoctorId),
                  lt(doctorAvailabilityBlocks.startTime, winEnd),
                  gte(doctorAvailabilityBlocks.endTime, winStart)
                )
              ),
          ]);

          const conflict = checkSlotBookingConflict({
            doctorId: targetDoctorId,
            candidateStartMs: targetStartMs,
            candidateEndMs: targetEndMs,
            ignoreAppointmentId: appointmentId,
            existingAppointments: otherAppts.map((a) => ({
              ...a,
              branchName: '',
              doctorName: doctor.fullName,
              doctorSpecialization: doctor.specialization,
              appointmentType: a.appointmentType === 'walk_in' ? 'walk_in' : 'booked',
              scheduledAt: new Date(a.scheduledAt).toISOString(),
              durationMin: a.durationMin || 15,
              status: a.status as ScheduleAppointment['status'],
            })),
            availabilityBlocks: docBlocks.map((b) => ({
              id: b.id,
              branchId: b.branchId,
              doctorId: b.doctorId,
              doctorName: doctor.fullName,
              doctorSpecialization: doctor.specialization,
              blockType: b.blockType as AvailabilityBlockType,
              title: b.title,
              startTime: new Date(b.startTime).toISOString(),
              endTime: new Date(b.endTime).toISOString(),
              slotDurationMin: b.slotDurationMin || 15,
              notes: b.notes,
            })),
          });

          if (conflict.hasConflict) {
            throw new Error(`CONFLICT:${conflict.message}`);
          }
        }

        const [saved] = await tx
          .update(appointments)
          .set({
            doctorId: targetDoctorId,
            scheduledAt: new Date(targetStartMs),
            durationMin: targetDurationMin,
            status: targetStatus,
            chiefComplaint: d.chiefComplaint ?? existing.chiefComplaint,
          })
          .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)))
          .returning();

        return saved;
      });

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.appointment_updated',
        resourceType: 'appointment',
        resourceId: appointmentId,
        metadata: {
          tokenNo: updated.tokenNo,
          status: updated.status,
          scheduledAt: updated.scheduledAt,
          durationMin: updated.durationMin,
        },
      });

      return res.json({ appointment: updated });
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('CONFLICT:')) {
        return res.status(409).json({ error: err.message.replace('CONFLICT:', '') });
      }
      console.error('PATCH /api/clinic/appointments/:id error:', err);
      return res.status(500).json({ error: 'Unable to update appointment.' });
    }
  }
);

// DELETE /api/clinic/appointments/:id — Cancel an appointment slot
clinicAppointmentsRouter.delete(
  '/:id',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const appointmentId = String(req.params.id);
    if (!UUID_REGEX.test(appointmentId)) {
      return res.status(400).json({ error: 'Invalid appointment ID.' });
    }

    try {
      const [cancelled] = await db
        .update(appointments)
        .set({ status: 'cancelled' })
        .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)))
        .returning();

      if (!cancelled) {
        return res.status(404).json({ error: 'Appointment not found.' });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.appointment_cancelled',
        resourceType: 'appointment',
        resourceId: appointmentId,
        metadata: { tokenNo: cancelled.tokenNo },
      });

      return res.json({ appointment: cancelled });
    } catch (err) {
      console.error('DELETE /api/clinic/appointments/:id error:', err);
      return res.status(500).json({ error: 'Unable to cancel appointment.' });
    }
  }
);

// POST /api/clinic/appointments/blocks — Create doctor OPD shift or unavailability block (with optional multi-day repeat)
clinicAppointmentsRouter.post(
  '/blocks',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const parsed = createBlockSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid availability block payload.',
      });
    }

    const d = parsed.data;

    try {
      const [doctor] = await db
        .select()
        .from(doctors)
        .where(and(eq(doctors.id, d.doctorId), eq(doctors.tenantId, tenantId)))
        .limit(1);

      if (!doctor) {
        return res.status(404).json({ error: 'Selected doctor not found.' });
      }

      const branchId = d.branchId || doctor.branchId;
      const [baseY, baseM, baseD] = d.dateKey.split('-').map(Number);
      const baseMidnightUtc = Date.UTC(baseY, (baseM || 1) - 1, baseD || 1);

      const blocksToInsert: Array<typeof doctorAvailabilityBlocks.$inferInsert> = [];

      for (let i = 0; i < d.repeatDays; i++) {
        const dt = new Date(baseMidnightUtc + i * 86_400_000);
        const dk = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
          dt.getUTCDate()
        ).padStart(2, '0')}`;

        const startMs = localDateTimeToUtcMs(dk, d.startHour, d.startMinute, d.tzOffsetMin);
        const endMs = localDateTimeToUtcMs(dk, d.endHour, d.endMinute, d.tzOffsetMin);
        const startIso = new Date(startMs).toISOString();
        const endIso = new Date(endMs).toISOString();

        const check = validateAvailabilityBlockInput(startIso, endIso, d.slotDurationMin);
        if (!check.valid) {
          return res.status(400).json({ error: check.reason });
        }

        blocksToInsert.push({
          tenantId,
          branchId,
          doctorId: doctor.id,
          blockType: d.blockType,
          title: d.title,
          startTime: new Date(startMs),
          endTime: new Date(endMs),
          slotDurationMin: d.slotDurationMin,
          notes: d.notes || null,
          createdByUserId: req.dbUser?.id ?? null,
        });
      }

      const inserted = await db
        .insert(doctorAvailabilityBlocks)
        .values(blocksToInsert)
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.availability_block_created',
        resourceType: 'doctor_availability_block',
        resourceId: inserted[0]?.id ?? doctor.id,
        metadata: {
          doctorName: doctor.fullName,
          blockType: d.blockType,
          title: d.title,
          daysCreated: inserted.length,
        },
      });

      return res.status(201).json({ blocks: inserted });
    } catch (err) {
      console.error('POST /api/clinic/appointments/blocks error:', err);
      return res.status(500).json({ error: 'Unable to create availability block.' });
    }
  }
);

// DELETE /api/clinic/appointments/blocks/:id — Remove a doctor availability or unavailability block
clinicAppointmentsRouter.delete(
  '/blocks/:id',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const blockId = String(req.params.id);
    if (!UUID_REGEX.test(blockId)) {
      return res.status(400).json({ error: 'Invalid availability block ID.' });
    }

    try {
      const [deleted] = await db
        .delete(doctorAvailabilityBlocks)
        .where(
          and(
            eq(doctorAvailabilityBlocks.id, blockId),
            eq(doctorAvailabilityBlocks.tenantId, tenantId)
          )
        )
        .returning();

      if (!deleted) {
        return res.status(404).json({ error: 'Availability block not found.' });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.availability_block_deleted',
        resourceType: 'doctor_availability_block',
        resourceId: blockId,
        metadata: { title: deleted.title, blockType: deleted.blockType },
      });

      return res.json({ deletedId: deleted.id });
    } catch (err) {
      console.error('DELETE /api/clinic/appointments/blocks/:id error:', err);
      return res.status(500).json({ error: 'Unable to delete availability block.' });
    }
  }
);
