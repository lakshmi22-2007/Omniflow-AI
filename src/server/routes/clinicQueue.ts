import { EventEmitter } from 'events';
import { Router } from 'express';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { appointments, branches, doctors, patients } from '../../db/schema.ts';
import {
  computeClinicQueueState,
  computeDailyPatientFlowAnalytics,
  computeElapsedMinutes,
  getNextTokenNumber,
  validateQueueTransition,
  type AppointmentStatus,
  type FlowAnalyticsRange,
  type RawDoctor,
  type RawQueueAppointment,
} from '../lib/clinicQueueMath.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const clinicQueueRouter = Router();

// Server-authoritative real-time pub/sub for connected receptionist consoles
const queueEventBus = new EventEmitter();
queueEventBus.setMaxListeners(200);

interface QueueBroadcastEvent {
  tenantId: string;
  eventType:
    | 'token_issued'
    | 'status_updated'
    | 'called_next'
    | 'doctor_availability_changed'
    | 'queue_bootstrapped';
  appointmentId?: string;
  doctorId?: string;
  tokenNo?: number;
  status?: string;
  timestamp: string;
}

function broadcastQueueEvent(event: QueueBroadcastEvent) {
  queueEventBus.emit(`tenant:${event.tenantId}`, event);
}

const issueTokenSchema = z
  .object({
    doctorId: z.string().uuid(),
    branchId: z.string().uuid().optional(),
    appointmentType: z.enum(['walk_in', 'booked']).default('walk_in'),
    initialStatus: z.enum(['checked_in', 'scheduled']).default('checked_in'),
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

const updateStatusSchema = z.object({
  status: z.enum(['scheduled', 'checked_in', 'in_consultation', 'completed', 'cancelled']),
  autoCompleteCurrent: z.boolean().default(true),
});

const toggleAvailabilitySchema = z.object({
  isAvailable: z.boolean(),
});

/**
 * Ensures a clinic tenant with existing seeded doctors has a rich synthetic OPD queue
 * (5 tokens across active states) if it only had the minimal initial 2-token seed,
 * without touching tenants that already have active clinic operations.
 */
async function ensureClinicDemoQueueEnriched(tenantId: string, industry: string) {
  if (industry !== 'clinic') return;

  const [docRows, apptRows, patRows, branchRows] = await Promise.all([
    db.select().from(doctors).where(eq(doctors.tenantId, tenantId)),
    db.select().from(appointments).where(eq(appointments.tenantId, tenantId)),
    db.select().from(patients).where(eq(patients.tenantId, tenantId)),
    db.select().from(branches).where(eq(branches.tenantId, tenantId)),
  ]);

  if (docRows.length === 0 || branchRows.length === 0) return;

  // Only enrich once if tenant has <= 2 synthetic appointments and zero completed/cancelled history
  const hasHistory = apptRows.some((a) => a.status === 'completed' || a.status === 'cancelled');
  if (apptRows.length > 2 || hasHistory) return;

  const branchId = docRows[0].branchId || branchRows[0].id;
  const dr1 = docRows[0];
  const dr2 = docRows[1] ?? docRows[0];

  const existingUhids = new Set(patRows.map((p) => p.uhid));
  const extraPatientsSeed = [
    {
      uhid: 'SYN-UHID-1003',
      fullName: 'Meenakshi Sundaram (Synthetic)',
      dob: '1965-03-11',
      gender: 'female',
      phone: '+91 90000 10003',
      bloodGroup: 'A+',
      allergies: 'None reported',
    },
    {
      uhid: 'SYN-UHID-1004',
      fullName: 'Arvind Subramanian (Synthetic)',
      dob: '1988-11-04',
      gender: 'male',
      phone: '+91 90000 10004',
      bloodGroup: 'AB+',
      allergies: 'Penicillin',
    },
    {
      uhid: 'SYN-UHID-1005',
      fullName: 'Lakshmi Narayanan (Synthetic)',
      dob: '2016-07-19',
      gender: 'female',
      phone: '+91 90000 10005',
      bloodGroup: 'B+',
      allergies: 'None reported',
    },
  ];

  const createdPatients: Array<{ id: string; uhid: string }> = [];
  for (const p of extraPatientsSeed) {
    if (existingUhids.has(p.uhid)) {
      const found = patRows.find((r) => r.uhid === p.uhid);
      if (found) createdPatients.push({ id: found.id, uhid: found.uhid });
      continue;
    }
    const [inserted] = await db
      .insert(patients)
      .values({
        tenantId,
        ...p,
        isSynthetic: true,
      })
      .returning({ id: patients.id, uhid: patients.uhid });
    if (inserted) createdPatients.push(inserted);
  }

  if (createdPatients.length < 3) return;

  let nextTok = getNextTokenNumber(apptRows.map((a) => a.tokenNo));
  const now = Date.now();

  await db.insert(appointments).values([
    {
      tenantId,
      branchId,
      patientId: createdPatients[0].id,
      doctorId: dr1.id,
      tokenNo: nextTok++,
      appointmentType: 'walk_in',
      scheduledAt: new Date(now - 18 * 60_000),
      status: 'checked_in',
      estimatedWaitMin: 12,
      chiefComplaint: 'Thyroid & HbA1c report review (Synthetic)',
    },
    {
      tenantId,
      branchId,
      patientId: createdPatients[1].id,
      doctorId: dr1.id,
      tokenNo: nextTok++,
      appointmentType: 'booked',
      scheduledAt: new Date(now - 8 * 60_000),
      status: 'checked_in',
      estimatedWaitMin: 26,
      chiefComplaint: 'Recurring migraine consultation (Synthetic)',
    },
    {
      tenantId,
      branchId,
      patientId: createdPatients[2].id,
      doctorId: dr2.id,
      tokenNo: nextTok++,
      appointmentType: 'booked',
      scheduledAt: new Date(now + 15 * 60_000),
      status: 'scheduled',
      estimatedWaitMin: 24,
      chiefComplaint: 'Pediatric immunization checkup (Synthetic)',
    },
  ]);
}

/**
 * Seeds realistic synthetic 7-day completed OPD flow history (morning & evening clinic waves)
 * once for clinic tenants that have doctors & patients but minimal historical completed visits,
 * so the Daily Patient Flow Trends dashboard visualizes rich PostgreSQL-backed peak hours and wait times.
 */
async function ensureClinicFlowHistorySeeded(
  tenantId: string,
  industry: string,
  tzOffsetMin: number
) {
  if (industry !== 'clinic') return;

  const [docRows, patRows, branchRows, apptRows] = await Promise.all([
    db.select().from(doctors).where(eq(doctors.tenantId, tenantId)),
    db.select().from(patients).where(eq(patients.tenantId, tenantId)),
    db.select().from(branches).where(eq(branches.tenantId, tenantId)),
    db
      .select({ id: appointments.id, status: appointments.status })
      .from(appointments)
      .where(eq(appointments.tenantId, tenantId)),
  ]);

  if (docRows.length === 0 || patRows.length === 0 || branchRows.length === 0) return;

  const completedCount = apptRows.filter((a) => a.status === 'completed').length;
  if (completedCount >= 8) return;

  const branchId = docRows[0].branchId || branchRows[0].id;
  const clampedOffset = Math.max(-840, Math.min(840, Math.round(tzOffsetMin)));

  // Compute start-of-today in the clinic's local timezone
  const nowMs = Date.now();
  const nowLocal = new Date(nowMs - clampedOffset * 60_000);
  const startOfTodayLocalMs = Date.UTC(
    nowLocal.getUTCFullYear(),
    nowLocal.getUTCMonth(),
    nowLocal.getUTCDate()
  );

  // Convert (daysAgo, localHour, localMinute) back into UTC Date
  const makeLocalTimestamp = (daysAgo: number, hour: number, minute: number) => {
    const localMs =
      startOfTodayLocalMs - daysAgo * 86_400_000 + hour * 3_600_000 + minute * 60_000;
    return new Date(localMs + clampedOffset * 60_000);
  };

  // Realistic clinic daily flow profile: morning surge (10-12) & evening surge (17-19)
  const dailyTemplates: Array<{
    daysAgo: number;
    slots: Array<{ hour: number; min: number; type: 'walk_in' | 'booked'; waitMin: number; complaint: string }>;
  }> = [
    {
      daysAgo: 6,
      slots: [
        { hour: 9, min: 15, type: 'booked', waitMin: 8, complaint: 'Routine diabetes review (Synthetic)' },
        { hour: 10, min: 10, type: 'walk_in', waitMin: 18, complaint: 'Viral fever & body ache (Synthetic)' },
        { hour: 10, min: 35, type: 'booked', waitMin: 22, complaint: 'Hypertension follow-up (Synthetic)' },
        { hour: 11, min: 20, type: 'walk_in', waitMin: 19, complaint: 'Seasonal allergy consult (Synthetic)' },
        { hour: 17, min: 15, type: 'walk_in', waitMin: 16, complaint: 'Pediatric cough evaluation (Synthetic)' },
        { hour: 18, min: 10, type: 'booked', waitMin: 14, complaint: 'Thyroid panel follow-up (Synthetic)' },
      ],
    },
    {
      daysAgo: 5,
      slots: [
        { hour: 9, min: 30, type: 'booked', waitMin: 9, complaint: 'Lipid profile consultation (Synthetic)' },
        { hour: 10, min: 5, type: 'booked', waitMin: 17, complaint: 'Post-viral fatigue check (Synthetic)' },
        { hour: 10, min: 45, type: 'walk_in', waitMin: 24, complaint: 'Acute gastritis symptoms (Synthetic)' },
        { hour: 11, min: 15, type: 'walk_in', waitMin: 21, complaint: 'Migraine management review (Synthetic)' },
        { hour: 12, min: 10, type: 'booked', waitMin: 12, complaint: 'Immunization follow-up (Synthetic)' },
        { hour: 17, min: 30, type: 'walk_in', waitMin: 19, complaint: 'Earache & cold checkup (Synthetic)' },
      ],
    },
    {
      daysAgo: 4,
      slots: [
        { hour: 9, min: 20, type: 'booked', waitMin: 7, complaint: 'Annual wellness screening (Synthetic)' },
        { hour: 10, min: 15, type: 'walk_in', waitMin: 20, complaint: 'Throat infection consult (Synthetic)' },
        { hour: 11, min: 5, type: 'booked', waitMin: 16, complaint: 'Asthma inhaler review (Synthetic)' },
        { hour: 11, min: 40, type: 'walk_in', waitMin: 23, complaint: 'Lower back strain evaluation (Synthetic)' },
        { hour: 16, min: 45, type: 'booked', waitMin: 11, complaint: 'Lab results review (Synthetic)' },
        { hour: 18, min: 20, type: 'walk_in', waitMin: 17, complaint: 'Pediatric fever check (Synthetic)' },
      ],
    },
    {
      daysAgo: 3,
      slots: [
        { hour: 10, min: 10, type: 'booked', waitMin: 15, complaint: 'Blood pressure titration (Synthetic)' },
        { hour: 10, min: 35, type: 'walk_in', waitMin: 25, complaint: 'Sinus headache consult (Synthetic)' },
        { hour: 11, min: 25, type: 'walk_in', waitMin: 18, complaint: 'Skin rash assessment (Synthetic)' },
        { hour: 15, min: 30, type: 'booked', waitMin: 9, complaint: 'Vitamin D & B12 follow-up (Synthetic)' },
        { hour: 17, min: 45, type: 'walk_in', waitMin: 20, complaint: 'Evening walk-in fever check (Synthetic)' },
      ],
    },
    {
      daysAgo: 2,
      slots: [
        { hour: 9, min: 10, type: 'booked', waitMin: 8, complaint: 'Fasting glucose follow-up (Synthetic)' },
        { hour: 10, min: 20, type: 'walk_in', waitMin: 22, complaint: 'Upper respiratory symptoms (Synthetic)' },
        { hour: 10, min: 50, type: 'booked', waitMin: 26, complaint: 'Cardiac risk assessment (Synthetic)' },
        { hour: 11, min: 30, type: 'walk_in', waitMin: 20, complaint: 'Joint pain consultation (Synthetic)' },
        { hour: 17, min: 10, type: 'booked', waitMin: 15, complaint: 'Pediatric nutrition check (Synthetic)' },
        { hour: 18, min: 35, type: 'walk_in', waitMin: 18, complaint: 'Mild sprain evaluation (Synthetic)' },
      ],
    },
    {
      daysAgo: 1,
      slots: [
        { hour: 9, min: 25, type: 'booked', waitMin: 10, complaint: 'HbA1c quarterly review (Synthetic)' },
        { hour: 10, min: 15, type: 'walk_in', waitMin: 21, complaint: 'Persistent cough consult (Synthetic)' },
        { hour: 10, min: 40, type: 'walk_in', waitMin: 27, complaint: 'Fever & dehydration check (Synthetic)' },
        { hour: 11, min: 15, type: 'booked', waitMin: 19, complaint: 'Thyroid dosage adjustment (Synthetic)' },
        { hour: 14, min: 20, type: 'booked', waitMin: 9, complaint: 'Routine prescription renewal (Synthetic)' },
        { hour: 17, min: 25, type: 'walk_in', waitMin: 17, complaint: 'Childhood vaccination visit (Synthetic)' },
        { hour: 18, min: 15, type: 'booked', waitMin: 14, complaint: 'Evening general OPD consult (Synthetic)' },
      ],
    },
    {
      daysAgo: 0,
      slots: [
        { hour: 9, min: 10, type: 'booked', waitMin: 9, complaint: 'Early morning BP review (Synthetic)' },
        { hour: 10, min: 5, type: 'walk_in', waitMin: 19, complaint: 'Morning fever walk-in (Synthetic)' },
        { hour: 10, min: 35, type: 'booked', waitMin: 22, complaint: 'Diabetes follow-up (Synthetic)' },
        { hour: 11, min: 10, type: 'walk_in', waitMin: 17, complaint: 'Pediatric checkup (Synthetic)' },
      ],
    },
  ];

  const rowsToInsert: Array<typeof appointments.$inferInsert> = [];
  let histToken = 21;
  let patIdx = 0;
  let docIdx = 0;

  for (const day of dailyTemplates) {
    for (const slot of day.slots) {
      const scheduledAt = makeLocalTimestamp(day.daysAgo, slot.hour, slot.min);
      // Avoid inserting future completed appointments for today if local time is earlier
      if (day.daysAgo === 0 && scheduledAt.getTime() > nowMs - 15 * 60_000) {
        continue;
      }
      const pat = patRows[patIdx % patRows.length];
      const doc = docRows[docIdx % docRows.length];
      patIdx += 1;
      docIdx += 1;

      rowsToInsert.push({
        tenantId,
        branchId,
        patientId: pat.id,
        doctorId: doc.id,
        tokenNo: histToken++,
        appointmentType: slot.type,
        scheduledAt,
        status: 'completed',
        estimatedWaitMin: slot.waitMin,
        chiefComplaint: slot.complaint,
      });
    }
  }

  if (rowsToInsert.length > 0) {
    await db.insert(appointments).values(rowsToInsert);
  }
}

// GET /api/clinic/queue/stream — Real-time authenticated SSE broadcast stream for receptionists
clinicQueueRouter.get('/stream', requireAuth, requireTenant(), (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  res.write(
    `event: connected\ndata: ${JSON.stringify({
      tenantId,
      connectedAt: new Date().toISOString(),
    })}\n\n`
  );

  const onEvent = (payload: QueueBroadcastEvent) => {
    res.write(`event: queue_updated\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  queueEventBus.on(`tenant:${tenantId}`, onEvent);

  const heartbeat = setInterval(() => {
    res.write(`: heartbeat ${Date.now()}\n\n`);
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    queueEventBus.off(`tenant:${tenantId}`, onEvent);
  });
});

// GET /api/clinic/queue — Real-time computed queue state, doctors, patients, next-in-line & KPIs
clinicQueueRouter.get('/', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const industry = req.tenantContext!.industry;
  const doctorFilter = typeof req.query.doctorId === 'string' ? req.query.doctorId.trim() : '';
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : 'active';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  try {
    await ensureClinicDemoQueueEnriched(tenantId, industry);

    const [branchRows, doctorRows, patientRows, apptRows] = await Promise.all([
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
          patientId: appointments.patientId,
          doctorId: appointments.doctorId,
          tokenNo: appointments.tokenNo,
          appointmentType: appointments.appointmentType,
          scheduledAt: appointments.scheduledAt,
          createdAt: appointments.createdAt,
          status: appointments.status,
          estimatedWaitMin: appointments.estimatedWaitMin,
          chiefComplaint: appointments.chiefComplaint,
          patientName: patients.fullName,
          patientUhid: patients.uhid,
          patientPhone: patients.phone,
          patientGender: patients.gender,
          patientIsSynthetic: patients.isSynthetic,
          doctorName: doctors.fullName,
          doctorSpecialization: doctors.specialization,
          doctorAvgConsultMin: doctors.avgConsultMin,
          doctorIsAvailable: doctors.isAvailable,
          branchName: branches.name,
        })
        .from(appointments)
        .innerJoin(patients, eq(appointments.patientId, patients.id))
        .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
        .innerJoin(branches, eq(appointments.branchId, branches.id))
        .where(eq(appointments.tenantId, tenantId))
        .orderBy(asc(appointments.tokenNo)),
    ]);

    const normalizedDoctors: RawDoctor[] = doctorRows.map((d) => ({
      id: d.id,
      branchId: d.branchId,
      fullName: d.fullName,
      specialization: d.specialization,
      registrationNo: d.registrationNo,
      consultationFee: Number(d.consultationFee ?? 500),
      avgConsultMin: d.avgConsultMin,
      isAvailable: d.isAvailable,
    }));

    const normalizedAppts: RawQueueAppointment[] = apptRows.map((a) => ({
      id: a.id,
      branchId: a.branchId,
      branchName: a.branchName,
      patientId: a.patientId,
      patientName: a.patientName,
      patientUhid: a.patientUhid,
      patientPhone: a.patientPhone,
      patientGender: a.patientGender,
      patientIsSynthetic: a.patientIsSynthetic,
      doctorId: a.doctorId,
      doctorName: a.doctorName,
      doctorSpecialization: a.doctorSpecialization,
      doctorAvgConsultMin: a.doctorAvgConsultMin,
      doctorIsAvailable: a.doctorIsAvailable,
      tokenNo: a.tokenNo,
      appointmentType: a.appointmentType === 'booked' ? 'booked' : 'walk_in',
      scheduledAt: new Date(a.scheduledAt).toISOString(),
      createdAt: new Date(a.createdAt).toISOString(),
      status: a.status as AppointmentStatus,
      storedEstimatedWaitMin: a.estimatedWaitMin,
      chiefComplaint: a.chiefComplaint,
    }));

    const computed = computeClinicQueueState(normalizedDoctors, normalizedAppts);

    // Filter queue list for table display while keeping full doctorSummaries & global KPIs accurate
    const filteredItems = computed.items.filter((item) => {
      if (doctorFilter && item.doctorId !== doctorFilter) return false;
      if (statusFilter === 'active') {
        if (item.status === 'completed' || item.status === 'cancelled') return false;
      } else if (statusFilter && statusFilter !== 'all' && item.status !== statusFilter) {
        return false;
      }
      if (search) {
        const hay = `#${item.tokenNo} ${item.patientName} ${item.patientUhid} ${item.patientPhone} ${item.doctorName} ${item.chiefComplaint ?? ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const filteredGlobalNext = doctorFilter
      ? computed.doctorSummaries.find((d) => d.id === doctorFilter)?.nextInLine ?? null
      : computed.globalNextInLine;

    return res.json({
      serverTime: new Date().toISOString(),
      tenantIndustry: industry,
      branches: branchRows,
      doctors: computed.doctorSummaries,
      patients: patientRows,
      globalNextInLine: filteredGlobalNext,
      kpis: computed.kpis,
      queue: filteredItems,
    });
  } catch (err) {
    console.error('GET /api/clinic/queue error:', err);
    return res.status(500).json({ error: 'Unable to load clinic queue data.' });
  }
});

// GET /api/clinic/queue/analytics — Daily patient flow trends, peak hours & average waiting times
clinicQueueRouter.get('/analytics', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const industry = req.tenantContext!.industry;

  const rawRange = typeof req.query.range === 'string' ? req.query.range.trim().toLowerCase() : '7d';
  const range: FlowAnalyticsRange =
    rawRange === 'today' || rawRange === '7d' || rawRange === '14d' ? rawRange : '7d';

  const doctorFilter = typeof req.query.doctorId === 'string' ? req.query.doctorId.trim() : '';
  const rawTz = typeof req.query.tzOffsetMin === 'string' ? Number(req.query.tzOffsetMin) : -330;
  const tzOffsetMin = Number.isFinite(rawTz) ? Math.max(-840, Math.min(840, Math.round(rawTz))) : -330;

  try {
    await ensureClinicDemoQueueEnriched(tenantId, industry);
    await ensureClinicFlowHistorySeeded(tenantId, industry, tzOffsetMin);

    const [doctorRows, apptRows] = await Promise.all([
      db
        .select()
        .from(doctors)
        .where(eq(doctors.tenantId, tenantId))
        .orderBy(asc(doctors.fullName)),
      db
        .select({
          id: appointments.id,
          branchId: appointments.branchId,
          patientId: appointments.patientId,
          doctorId: appointments.doctorId,
          tokenNo: appointments.tokenNo,
          appointmentType: appointments.appointmentType,
          scheduledAt: appointments.scheduledAt,
          createdAt: appointments.createdAt,
          status: appointments.status,
          estimatedWaitMin: appointments.estimatedWaitMin,
          chiefComplaint: appointments.chiefComplaint,
          patientName: patients.fullName,
          patientUhid: patients.uhid,
          patientPhone: patients.phone,
          patientGender: patients.gender,
          patientIsSynthetic: patients.isSynthetic,
          doctorName: doctors.fullName,
          doctorSpecialization: doctors.specialization,
          doctorAvgConsultMin: doctors.avgConsultMin,
          doctorIsAvailable: doctors.isAvailable,
          branchName: branches.name,
        })
        .from(appointments)
        .innerJoin(patients, eq(appointments.patientId, patients.id))
        .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
        .innerJoin(branches, eq(appointments.branchId, branches.id))
        .where(eq(appointments.tenantId, tenantId))
        .orderBy(asc(appointments.scheduledAt)),
    ]);

    const normalizedDoctors: RawDoctor[] = doctorRows.map((d) => ({
      id: d.id,
      branchId: d.branchId,
      fullName: d.fullName,
      specialization: d.specialization,
      registrationNo: d.registrationNo,
      consultationFee: Number(d.consultationFee ?? 500),
      avgConsultMin: d.avgConsultMin,
      isAvailable: d.isAvailable,
    }));

    const normalizedAppts: RawQueueAppointment[] = apptRows.map((a) => ({
      id: a.id,
      branchId: a.branchId,
      branchName: a.branchName,
      patientId: a.patientId,
      patientName: a.patientName,
      patientUhid: a.patientUhid,
      patientPhone: a.patientPhone,
      patientGender: a.patientGender,
      patientIsSynthetic: a.patientIsSynthetic,
      doctorId: a.doctorId,
      doctorName: a.doctorName,
      doctorSpecialization: a.doctorSpecialization,
      doctorAvgConsultMin: a.doctorAvgConsultMin,
      doctorIsAvailable: a.doctorIsAvailable,
      tokenNo: a.tokenNo,
      appointmentType: a.appointmentType === 'booked' ? 'booked' : 'walk_in',
      scheduledAt: new Date(a.scheduledAt).toISOString(),
      createdAt: new Date(a.createdAt).toISOString(),
      status: a.status as AppointmentStatus,
      storedEstimatedWaitMin: a.estimatedWaitMin,
      chiefComplaint: a.chiefComplaint,
    }));

    const analytics = computeDailyPatientFlowAnalytics(normalizedDoctors, normalizedAppts, {
      range,
      doctorId: doctorFilter || undefined,
      tzOffsetMin,
    });

    return res.json({
      serverTime: new Date().toISOString(),
      tenantIndustry: industry,
      doctors: normalizedDoctors.map((d) => ({
        id: d.id,
        fullName: d.fullName,
        specialization: d.specialization,
      })),
      analytics,
    });
  } catch (err) {
    console.error('GET /api/clinic/queue/analytics error:', err);
    return res.status(500).json({ error: 'Unable to load daily patient flow analytics.' });
  }
});

// POST /api/clinic/queue/bootstrap-demo — Initialize OPD doctors & synthetic queue for tenants without clinic records
clinicQueueRouter.post(
  '/bootstrap-demo',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;

    try {
      const existingDocs = await db
        .select({ id: doctors.id })
        .from(doctors)
        .where(eq(doctors.tenantId, tenantId))
        .limit(1);

      if (existingDocs.length > 0) {
        await ensureClinicDemoQueueEnriched(tenantId, 'clinic');
        return res.json({ bootstrapped: true, message: 'Clinic OPD queue ready.' });
      }

      const branchRows = await db
        .select()
        .from(branches)
        .where(eq(branches.tenantId, tenantId))
        .limit(1);

      if (branchRows.length === 0) {
        return res.status(400).json({ error: 'At least one branch is required before initializing clinic OPD.' });
      }

      const branchId = branchRows[0].id;

      await db.transaction(async (tx) => {
        const [dr1, dr2] = await tx
          .insert(doctors)
          .values([
            {
              tenantId,
              branchId,
              fullName: 'Dr. Kavitha Balasubramanian',
              specialization: 'Internal Medicine',
              registrationNo: 'TNMC-84920',
              consultationFee: '600.00',
              avgConsultMin: 15,
              isAvailable: true,
            },
            {
              tenantId,
              branchId,
              fullName: 'Dr. Senthil Kumar R.',
              specialization: 'Pediatrics & Family Care',
              registrationNo: 'TNMC-91204',
              consultationFee: '500.00',
              avgConsultMin: 12,
              isAvailable: true,
            },
          ])
          .returning();

        const [p1, p2, p3, p4] = await tx
          .insert(patients)
          .values([
            {
              tenantId,
              uhid: 'SYN-UHID-2001',
              fullName: 'Raghavan Iyer (Synthetic)',
              dob: '1978-05-14',
              gender: 'male',
              phone: '+91 90000 20001',
              bloodGroup: 'O+',
              isSynthetic: true,
            },
            {
              tenantId,
              uhid: 'SYN-UHID-2002',
              fullName: 'Divya Krishnan (Synthetic)',
              dob: '1992-09-22',
              gender: 'female',
              phone: '+91 90000 20002',
              bloodGroup: 'B+',
              isSynthetic: true,
            },
            {
              tenantId,
              uhid: 'SYN-UHID-2003',
              fullName: 'Meenakshi Sundaram (Synthetic)',
              dob: '1965-03-11',
              gender: 'female',
              phone: '+91 90000 20003',
              bloodGroup: 'A+',
              isSynthetic: true,
            },
            {
              tenantId,
              uhid: 'SYN-UHID-2004',
              fullName: 'Arvind Subramanian (Synthetic)',
              dob: '1988-11-04',
              gender: 'male',
              phone: '+91 90000 20004',
              bloodGroup: 'AB+',
              isSynthetic: true,
            },
          ])
          .returning();

        const now = Date.now();
        await tx.insert(appointments).values([
          {
            tenantId,
            branchId,
            patientId: p1.id,
            doctorId: dr1.id,
            tokenNo: 101,
            appointmentType: 'booked',
            scheduledAt: new Date(now - 15 * 60_000),
            status: 'in_consultation',
            estimatedWaitMin: 0,
            chiefComplaint: 'Routine blood pressure review (Synthetic)',
          },
          {
            tenantId,
            branchId,
            patientId: p2.id,
            doctorId: dr1.id,
            tokenNo: 102,
            appointmentType: 'walk_in',
            scheduledAt: new Date(now - 12 * 60_000),
            status: 'checked_in',
            estimatedWaitMin: 8,
            chiefComplaint: 'Seasonal fever & fatigue (Synthetic)',
          },
          {
            tenantId,
            branchId,
            patientId: p3.id,
            doctorId: dr2.id,
            tokenNo: 103,
            appointmentType: 'walk_in',
            scheduledAt: new Date(now - 6 * 60_000),
            status: 'checked_in',
            estimatedWaitMin: 0,
            chiefComplaint: 'Pediatric cough follow-up (Synthetic)',
          },
          {
            tenantId,
            branchId,
            patientId: p4.id,
            doctorId: dr1.id,
            tokenNo: 104,
            appointmentType: 'booked',
            scheduledAt: new Date(now + 10 * 60_000),
            status: 'scheduled',
            estimatedWaitMin: 23,
            chiefComplaint: 'Lipid profile review (Synthetic)',
          },
        ]);
      });

      broadcastQueueEvent({
        tenantId,
        eventType: 'queue_bootstrapped',
        timestamp: new Date().toISOString(),
      });

      return res.status(201).json({ bootstrapped: true });
    } catch (err) {
      console.error('POST /api/clinic/queue/bootstrap-demo error:', err);
      return res.status(500).json({ error: 'Unable to initialize clinic OPD queue.' });
    }
  }
);

// POST /api/clinic/queue/tokens — Issue a new Walk-In or Booked token (with optional inline patient registration)
clinicQueueRouter.post('/tokens', requireAuth, requireTenant(), async (req: AuthRequest, res) => {
  const tenantId = req.tenantContext!.tenantId;
  const parsed = issueTokenSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid token issuance payload.',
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
      return res.status(404).json({ error: 'Selected doctor not found in this organization.' });
    }

    const branchId = d.branchId || doctor.branchId;

    const result = await db.transaction(async (tx) => {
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

      const existingTokens = await tx
        .select({ tokenNo: appointments.tokenNo, status: appointments.status, doctorId: appointments.doctorId })
        .from(appointments)
        .where(eq(appointments.tenantId, tenantId));

      const nextTokenNo = getNextTokenNumber(existingTokens.map((t) => t.tokenNo));
      const aheadForDoctor = existingTokens.filter(
        (t) =>
          t.doctorId === doctor.id &&
          (t.status === 'checked_in' || t.status === 'in_consultation')
      ).length;
      const estimatedWaitMin = aheadForDoctor * Math.max(5, doctor.avgConsultMin || 15);

      const [created] = await tx
        .insert(appointments)
        .values({
          tenantId,
          branchId,
          patientId: resolvedPatientId!,
          doctorId: doctor.id,
          tokenNo: nextTokenNo,
          appointmentType: d.appointmentType,
          scheduledAt: new Date(),
          status: d.initialStatus,
          estimatedWaitMin,
          chiefComplaint: d.chiefComplaint,
        })
        .returning();

      return created;
    });

    await recordAuditLog({
      tenantId,
      actorUserId: req.dbUser?.id ?? null,
      actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
      action: 'clinic.token_issued',
      resourceType: 'appointment',
      resourceId: result.id,
      metadata: {
        tokenNo: result.tokenNo,
        doctorName: doctor.fullName,
        appointmentType: result.appointmentType,
        status: result.status,
      },
    });

    broadcastQueueEvent({
      tenantId,
      eventType: 'token_issued',
      appointmentId: result.id,
      doctorId: doctor.id,
      tokenNo: result.tokenNo,
      status: result.status,
      timestamp: new Date().toISOString(),
    });

    return res.status(201).json({ appointment: result });
  } catch (err) {
    if (err instanceof Error && err.message === 'PATIENT_NOT_FOUND') {
      return res.status(404).json({ error: 'Selected patient not found.' });
    }
    console.error('POST /api/clinic/queue/tokens error:', err);
    return res.status(500).json({ error: 'Unable to issue clinic queue token.' });
  }
});

// PATCH /api/clinic/queue/tokens/:id/status — Update patient token status in real time
clinicQueueRouter.patch(
  '/tokens/:id/status',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const appointmentId = String(req.params.id);
    const parsed = updateStatusSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid status update.',
      });
    }

    try {
      const [existing] = await db
        .select()
        .from(appointments)
        .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)))
        .limit(1);

      if (!existing) {
        return res.status(404).json({ error: 'Queue token not found.' });
      }

      const check = validateQueueTransition(
        existing.status as AppointmentStatus,
        parsed.data.status
      );
      if (!check.valid) {
        return res.status(400).json({ error: check.reason });
      }

      const updated = await db.transaction(async (tx) => {
        // When calling a patient into consultation, auto-complete any prior active consultation for that same doctor
        if (parsed.data.status === 'in_consultation' && parsed.data.autoCompleteCurrent) {
          await tx
            .update(appointments)
            .set({ status: 'completed' })
            .where(
              and(
                eq(appointments.tenantId, tenantId),
                eq(appointments.doctorId, existing.doctorId),
                eq(appointments.status, 'in_consultation')
              )
            );
        }

        // Preserve observed wait minutes when moving into consultation so flow analytics stay accurate
        let nextWaitMin = existing.estimatedWaitMin;
        if (parsed.data.status === 'in_consultation' && existing.status !== 'in_consultation') {
          const observedElapsed = computeElapsedMinutes(
            new Date(existing.createdAt || existing.scheduledAt).toISOString(),
            Date.now()
          );
          nextWaitMin = Math.max(1, Math.min(180, observedElapsed || existing.estimatedWaitMin || 8));
        } else if (parsed.data.status === 'cancelled') {
          nextWaitMin = 0;
        }

        const [nextAppt] = await tx
          .update(appointments)
          .set({
            status: parsed.data.status,
            estimatedWaitMin: nextWaitMin,
          })
          .where(and(eq(appointments.id, appointmentId), eq(appointments.tenantId, tenantId)))
          .returning();

        return nextAppt;
      });

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.token_status_updated',
        resourceType: 'appointment',
        resourceId: appointmentId,
        metadata: {
          tokenNo: existing.tokenNo,
          fromStatus: existing.status,
          toStatus: updated.status,
        },
      });

      broadcastQueueEvent({
        tenantId,
        eventType: 'status_updated',
        appointmentId: updated.id,
        doctorId: updated.doctorId,
        tokenNo: updated.tokenNo,
        status: updated.status,
        timestamp: new Date().toISOString(),
      });

      return res.json({ appointment: updated });
    } catch (err) {
      console.error('PATCH /api/clinic/queue/tokens/:id/status error:', err);
      return res.status(500).json({ error: 'Unable to update token status.' });
    }
  }
);

// POST /api/clinic/queue/doctors/:doctorId/call-next — Advance next-in-line patient into consultation
clinicQueueRouter.post(
  '/doctors/:doctorId/call-next',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const doctorId = String(req.params.doctorId);

    try {
      const [doctor] = await db
        .select()
        .from(doctors)
        .where(and(eq(doctors.id, doctorId), eq(doctors.tenantId, tenantId)))
        .limit(1);

      if (!doctor) {
        return res.status(404).json({ error: 'Doctor not found.' });
      }

      const outcome = await db.transaction(async (tx) => {
        const docAppts = await tx
          .select()
          .from(appointments)
          .where(and(eq(appointments.tenantId, tenantId), eq(appointments.doctorId, doctorId)))
          .orderBy(asc(appointments.tokenNo));

        const nextCheckedIn = docAppts.find((a) => a.status === 'checked_in');
        if (!nextCheckedIn) {
          return { called: null };
        }

        // Complete any current in_consultation appointment for this doctor (preserving recorded wait min)
        await tx
          .update(appointments)
          .set({ status: 'completed' })
          .where(
            and(
              eq(appointments.tenantId, tenantId),
              eq(appointments.doctorId, doctorId),
              eq(appointments.status, 'in_consultation')
            )
          );

        const observedElapsed = computeElapsedMinutes(
          new Date(nextCheckedIn.createdAt || nextCheckedIn.scheduledAt).toISOString(),
          Date.now()
        );
        const recordedWaitMin = Math.max(
          1,
          Math.min(180, observedElapsed || nextCheckedIn.estimatedWaitMin || 8)
        );

        const [called] = await tx
          .update(appointments)
          .set({ status: 'in_consultation', estimatedWaitMin: recordedWaitMin })
          .where(and(eq(appointments.id, nextCheckedIn.id), eq(appointments.tenantId, tenantId)))
          .returning();

        return { called };
      });

      if (!outcome.called) {
        return res.status(400).json({
          error: `No checked-in patients are currently waiting for ${doctor.fullName}.`,
        });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.next_patient_called',
        resourceType: 'appointment',
        resourceId: outcome.called.id,
        metadata: {
          doctorName: doctor.fullName,
          tokenNo: outcome.called.tokenNo,
        },
      });

      broadcastQueueEvent({
        tenantId,
        eventType: 'called_next',
        appointmentId: outcome.called.id,
        doctorId,
        tokenNo: outcome.called.tokenNo,
        status: 'in_consultation',
        timestamp: new Date().toISOString(),
      });

      return res.json({ called: outcome.called });
    } catch (err) {
      console.error('POST /api/clinic/queue/doctors/:doctorId/call-next error:', err);
      return res.status(500).json({ error: 'Unable to call next patient.' });
    }
  }
);

// PATCH /api/clinic/queue/doctors/:doctorId/availability — Toggle doctor OPD availability
clinicQueueRouter.patch(
  '/doctors/:doctorId/availability',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const doctorId = String(req.params.doctorId);
    const parsed = toggleAvailabilitySchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid availability toggle payload.' });
    }

    try {
      const [updated] = await db
        .update(doctors)
        .set({ isAvailable: parsed.data.isAvailable })
        .where(and(eq(doctors.id, doctorId), eq(doctors.tenantId, tenantId)))
        .returning();

      if (!updated) {
        return res.status(404).json({ error: 'Doctor not found.' });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.doctor_availability_updated',
        resourceType: 'doctor',
        resourceId: doctorId,
        metadata: {
          doctorName: updated.fullName,
          isAvailable: updated.isAvailable,
        },
      });

      broadcastQueueEvent({
        tenantId,
        eventType: 'doctor_availability_changed',
        doctorId,
        timestamp: new Date().toISOString(),
      });

      return res.json({ doctor: updated });
    } catch (err) {
      console.error('PATCH /api/clinic/queue/doctors/:doctorId/availability error:', err);
      return res.status(500).json({ error: 'Unable to update doctor availability.' });
    }
  }
);
