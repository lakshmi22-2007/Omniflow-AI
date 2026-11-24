import { Router } from 'express';
import { and, asc, desc, eq, gte } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  appointments,
  branches,
  clinicCheckinKiosks,
  doctors,
  notifications,
  organizations,
  patients,
  patientSelfCheckins,
} from '../../db/schema.ts';
import {
  clinicEventBus,
  type ClinicQueueBroadcastEvent,
} from '../lib/clinicEventBus.ts';
import {
  computeSelfCheckinMetrics,
  doesPhoneMatch,
  evaluateCheckinEligibility,
  extractKioskCodeFromQrPayload,
  generateKioskCode,
  maskPatientName,
  maskPhoneNumber,
} from '../lib/selfCheckinMath.ts';
import {
  type AuthRequest,
  recordAuditLog,
  requireAuth,
  requireTenant,
} from '../middleware/auth.ts';

export const clinicSelfCheckinRouter = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Dedicated stricter rate limiter for unauthenticated entrance kiosk lookups (prevents enumeration)
const publicLookupBuckets = new Map<string, { count: number; resetAt: number }>();
function checkPublicKioskRateLimit(ip: string, key: string): boolean {
  const bucketKey = `${ip}:${key}`;
  const now = Date.now();
  const windowMs = 60_000;
  const maxAttempts = 30;
  const existing = publicLookupBuckets.get(bucketKey);

  if (!existing || now > existing.resetAt) {
    publicLookupBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxAttempts) {
    return false;
  }
  existing.count += 1;
  return true;
}

const updateKioskSchema = z.object({
  entranceLabel: z.string().trim().min(2).max(120).optional(),
  welcomeMessage: z.string().trim().min(4).max(240).optional(),
  isActive: z.boolean().optional(),
  requirePhoneLast4: z.boolean().optional(),
  autoAddToQueue: z.boolean().optional(),
});

const publicVerifySchema = z.object({
  kioskCode: z.string().trim().min(8).max(512),
  lookupType: z.enum(['phone', 'uhid', 'token']),
  lookupValue: z.string().trim().min(1).max(64),
  phoneLast4: z.string().trim().max(12).optional(),
});

const publicConfirmSchema = z.object({
  kioskCode: z.string().trim().min(8).max(512),
  appointmentId: z.string().uuid(),
  lookupType: z.enum(['phone', 'uhid', 'token']),
  lookupValue: z.string().trim().min(1).max(64),
  phoneLast4: z.string().trim().max(12).optional(),
  arrivalNote: z.string().trim().max(200).optional(),
});

const acknowledgeSchema = z.object({
  receptionStatus: z.enum(['acknowledged', 'called_in']).default('acknowledged'),
});

async function ensureDefaultKiosk(tenantId: string) {
  const existing = await db
    .select({
      kiosk: clinicCheckinKiosks,
      branchName: branches.name,
      branchCode: branches.code,
      organizationName: organizations.name,
    })
    .from(clinicCheckinKiosks)
    .innerJoin(branches, eq(clinicCheckinKiosks.branchId, branches.id))
    .innerJoin(organizations, eq(clinicCheckinKiosks.tenantId, organizations.id))
    .where(eq(clinicCheckinKiosks.tenantId, tenantId))
    .orderBy(asc(clinicCheckinKiosks.createdAt))
    .limit(1);

  if (existing.length > 0) {
    return existing[0];
  }

  const [primaryBranch] = await db
    .select()
    .from(branches)
    .where(eq(branches.tenantId, tenantId))
    .orderBy(asc(branches.createdAt))
    .limit(1);

  if (!primaryBranch) return null;

  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, tenantId))
    .limit(1);

  const [created] = await db
    .insert(clinicCheckinKiosks)
    .values({
      tenantId,
      branchId: primaryBranch.id,
      kioskCode: generateKioskCode(),
      entranceLabel: `${primaryBranch.name} · Main Entrance`,
      isActive: true,
      requirePhoneLast4: true,
      autoAddToQueue: true,
      welcomeMessage:
        'Welcome! Verify your scheduled appointment below to notify the reception desk and join the live OPD queue.',
    })
    .returning();

  return {
    kiosk: created,
    branchName: primaryBranch.name,
    branchCode: primaryBranch.code,
    organizationName: org?.name ?? 'Clinic',
  };
}

// ============================================================================
// 1. STAFF-AUTHENTICATED RECEPTION & KIOSK MANAGEMENT ROUTES
// ============================================================================

// GET /api/clinic/self-checkin/stream — Real-time authenticated SSE feed for reception desk notifications
clinicSelfCheckinRouter.get(
  '/stream',
  requireAuth,
  requireTenant(),
  (req: AuthRequest, res) => {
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

    const onEvent = (payload: ClinicQueueBroadcastEvent) => {
      if (
        payload.eventType === 'self_checkin_arrival' ||
        payload.eventType === 'self_checkin_acknowledged' ||
        payload.eventType === 'status_updated'
      ) {
        res.write(`event: self_checkin_event\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const unsubscribe = clinicEventBus.subscribeTenant(tenantId, onEvent);
    const heartbeat = setInterval(() => {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  }
);

// GET /api/clinic/self-checkin/overview — Kiosk QR config, live arrival alerts, scheduled test appointments & metrics
clinicSelfCheckinRouter.get(
  '/overview',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const industry = req.tenantContext!.industry;

    try {
      const [docRows, kioskRecord] = await Promise.all([
        db
          .select({ id: doctors.id, fullName: doctors.fullName, specialization: doctors.specialization })
          .from(doctors)
          .where(eq(doctors.tenantId, tenantId)),
        ensureDefaultKiosk(tenantId),
      ]);

      const startOfWindow = new Date(Date.now() - 24 * 3_600_000);

      const [checkinRows, apptRows, notifRows] = await Promise.all([
        db
          .select({
            id: patientSelfCheckins.id,
            appointmentId: patientSelfCheckins.appointmentId,
            patientId: patientSelfCheckins.patientId,
            verificationMethod: patientSelfCheckins.verificationMethod,
            arrivalNote: patientSelfCheckins.arrivalNote,
            receptionStatus: patientSelfCheckins.receptionStatus,
            acknowledgedAt: patientSelfCheckins.acknowledgedAt,
            checkedInAt: patientSelfCheckins.checkedInAt,
            patientName: patients.fullName,
            patientUhid: patients.uhid,
            patientPhone: patients.phone,
            tokenNo: appointments.tokenNo,
            appointmentStatus: appointments.status,
            scheduledAt: appointments.scheduledAt,
            chiefComplaint: appointments.chiefComplaint,
            doctorName: doctors.fullName,
            doctorSpecialization: doctors.specialization,
            branchName: branches.name,
          })
          .from(patientSelfCheckins)
          .innerJoin(patients, eq(patientSelfCheckins.patientId, patients.id))
          .innerJoin(appointments, eq(patientSelfCheckins.appointmentId, appointments.id))
          .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
          .innerJoin(branches, eq(patientSelfCheckins.branchId, branches.id))
          .where(eq(patientSelfCheckins.tenantId, tenantId))
          .orderBy(desc(patientSelfCheckins.checkedInAt))
          .limit(40),
        db
          .select({
            id: appointments.id,
            tokenNo: appointments.tokenNo,
            status: appointments.status,
            scheduledAt: appointments.scheduledAt,
            chiefComplaint: appointments.chiefComplaint,
            patientName: patients.fullName,
            patientUhid: patients.uhid,
            patientPhone: patients.phone,
            doctorName: doctors.fullName,
            doctorSpecialization: doctors.specialization,
          })
          .from(appointments)
          .innerJoin(patients, eq(appointments.patientId, patients.id))
          .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
          .where(
            and(
              eq(appointments.tenantId, tenantId),
              gte(appointments.scheduledAt, startOfWindow)
            )
          )
          .orderBy(asc(appointments.scheduledAt))
          .limit(30),
        db
          .select()
          .from(notifications)
          .where(eq(notifications.tenantId, tenantId))
          .orderBy(desc(notifications.createdAt))
          .limit(15),
      ]);

      const todayStartMs = Date.now() - 24 * 3_600_000;
      const recentCheckinsToday = checkinRows.filter(
        (c) => new Date(c.checkedInAt).getTime() >= todayStartMs
      );
      const activeApptsToday = apptRows.filter((a) => a.status !== 'cancelled').length;

      const metrics = computeSelfCheckinMetrics(recentCheckinsToday, activeApptsToday);

      const scheduledReady = apptRows
        .filter((a) => a.status === 'scheduled')
        .map((a) => ({
          id: a.id,
          tokenNo: a.tokenNo,
          patientName: a.patientName,
          patientUhid: a.patientUhid,
          patientPhone: a.patientPhone,
          doctorName: a.doctorName,
          doctorSpecialization: a.doctorSpecialization,
          scheduledAt: new Date(a.scheduledAt).toISOString(),
          chiefComplaint: a.chiefComplaint,
        }));

      return res.json({
        serverTime: new Date().toISOString(),
        tenantIndustry: industry,
        hasDoctors: docRows.length > 0,
        kiosk: kioskRecord
          ? {
              id: kioskRecord.kiosk.id,
              branchId: kioskRecord.kiosk.branchId,
              branchName: kioskRecord.branchName,
              organizationName: kioskRecord.organizationName,
              kioskCode: kioskRecord.kiosk.kioskCode,
              entranceLabel: kioskRecord.kiosk.entranceLabel,
              isActive: kioskRecord.kiosk.isActive,
              requirePhoneLast4: kioskRecord.kiosk.requirePhoneLast4,
              autoAddToQueue: kioskRecord.kiosk.autoAddToQueue,
              welcomeMessage: kioskRecord.kiosk.welcomeMessage,
              rotatedAt: new Date(kioskRecord.kiosk.rotatedAt).toISOString(),
            }
          : null,
        metrics,
        recentCheckins: checkinRows.map((c) => ({
          ...c,
          scheduledAt: new Date(c.scheduledAt).toISOString(),
          checkedInAt: new Date(c.checkedInAt).toISOString(),
          acknowledgedAt: c.acknowledgedAt ? new Date(c.acknowledgedAt).toISOString() : null,
        })),
        scheduledReadyForTest: scheduledReady,
        receptionNotifications: notifRows.map((n) => ({
          id: n.id,
          title: n.title,
          body: n.body,
          severity: n.severity,
          readAt: n.readAt ? new Date(n.readAt).toISOString() : null,
          createdAt: new Date(n.createdAt).toISOString(),
        })),
      });
    } catch (err) {
      console.error('GET /api/clinic/self-checkin/overview error:', err);
      return res.status(500).json({ error: 'Unable to load Patient Self-Check-in overview.' });
    }
  }
);

// PATCH /api/clinic/self-checkin/kiosk — Update entrance kiosk settings
clinicSelfCheckinRouter.patch(
  '/kiosk',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const parsed = updateKioskSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid kiosk settings payload.',
      });
    }

    try {
      const existing = await ensureDefaultKiosk(tenantId);
      if (!existing) {
        return res.status(400).json({ error: 'No clinic branch found for kiosk configuration.' });
      }

      const [updated] = await db
        .update(clinicCheckinKiosks)
        .set({
          entranceLabel: parsed.data.entranceLabel ?? existing.kiosk.entranceLabel,
          welcomeMessage: parsed.data.welcomeMessage ?? existing.kiosk.welcomeMessage,
          isActive: parsed.data.isActive ?? existing.kiosk.isActive,
          requirePhoneLast4: parsed.data.requirePhoneLast4 ?? existing.kiosk.requirePhoneLast4,
          autoAddToQueue: parsed.data.autoAddToQueue ?? existing.kiosk.autoAddToQueue,
        })
        .where(
          and(
            eq(clinicCheckinKiosks.id, existing.kiosk.id),
            eq(clinicCheckinKiosks.tenantId, tenantId)
          )
        )
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.checkin_kiosk_updated',
        resourceType: 'clinic_checkin_kiosk',
        resourceId: updated.id,
        metadata: {
          entranceLabel: updated.entranceLabel,
          isActive: updated.isActive,
          requirePhoneLast4: updated.requirePhoneLast4,
          autoAddToQueue: updated.autoAddToQueue,
        },
      });

      return res.json({ kiosk: updated });
    } catch (err) {
      console.error('PATCH /api/clinic/self-checkin/kiosk error:', err);
      return res.status(500).json({ error: 'Unable to update check-in kiosk settings.' });
    }
  }
);

// POST /api/clinic/self-checkin/kiosk/rotate — Cryptographically rotate entrance QR code
clinicSelfCheckinRouter.post(
  '/kiosk/rotate',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;

    try {
      const existing = await ensureDefaultKiosk(tenantId);
      if (!existing) {
        return res.status(400).json({ error: 'No clinic branch found for QR kiosk.' });
      }

      const nextCode = generateKioskCode();
      const [updated] = await db
        .update(clinicCheckinKiosks)
        .set({
          kioskCode: nextCode,
          rotatedAt: new Date(),
        })
        .where(
          and(
            eq(clinicCheckinKiosks.id, existing.kiosk.id),
            eq(clinicCheckinKiosks.tenantId, tenantId)
          )
        )
        .returning();

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.checkin_qr_rotated',
        resourceType: 'clinic_checkin_kiosk',
        resourceId: updated.id,
        metadata: { entranceLabel: updated.entranceLabel },
      });

      return res.json({ kiosk: updated });
    } catch (err) {
      console.error('POST /api/clinic/self-checkin/kiosk/rotate error:', err);
      return res.status(500).json({ error: 'Unable to rotate clinic entrance QR code.' });
    }
  }
);

// PATCH /api/clinic/self-checkin/arrivals/:id/acknowledge — Receptionist acknowledges QR arrival
clinicSelfCheckinRouter.patch(
  '/arrivals/:id/acknowledge',
  requireAuth,
  requireTenant(),
  async (req: AuthRequest, res) => {
    const tenantId = req.tenantContext!.tenantId;
    const checkinId = String(req.params.id);
    if (!UUID_REGEX.test(checkinId)) {
      return res.status(400).json({ error: 'Invalid check-in arrival ID.' });
    }

    const parsed = acknowledgeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid acknowledgement status.' });
    }

    try {
      const [updated] = await db
        .update(patientSelfCheckins)
        .set({
          receptionStatus: parsed.data.receptionStatus,
          acknowledgedByUserId: req.dbUser?.id ?? null,
          acknowledgedAt: new Date(),
        })
        .where(
          and(
            eq(patientSelfCheckins.id, checkinId),
            eq(patientSelfCheckins.tenantId, tenantId)
          )
        )
        .returning();

      if (!updated) {
        return res.status(404).json({ error: 'Check-in arrival record not found.' });
      }

      await recordAuditLog({
        tenantId,
        actorUserId: req.dbUser?.id ?? null,
        actorEmail: req.dbUser?.email ?? 'reception@omniflow.local',
        action: 'clinic.self_checkin_acknowledged',
        resourceType: 'patient_self_checkin',
        resourceId: updated.id,
        metadata: {
          appointmentId: updated.appointmentId,
          receptionStatus: updated.receptionStatus,
        },
      });

      clinicEventBus.emitTenantEvent({
        tenantId,
        eventType: 'self_checkin_acknowledged',
        checkinId: updated.id,
        appointmentId: updated.appointmentId,
        status: updated.receptionStatus,
        timestamp: new Date().toISOString(),
      });

      return res.json({ checkin: updated });
    } catch (err) {
      console.error('PATCH /api/clinic/self-checkin/arrivals/:id/acknowledge error:', err);
      return res.status(500).json({ error: 'Unable to acknowledge patient arrival.' });
    }
  }
);

// ============================================================================
// 2. PUBLIC ENTRANCE QR KIOSK ROUTES (Scoped by Active Kiosk Code, Privacy-Safe)
// ============================================================================

async function resolveActiveKioskByPayload(rawCode: string) {
  const extracted = extractKioskCodeFromQrPayload(rawCode);
  if (!extracted) return null;

  const [row] = await db
    .select({
      kiosk: clinicCheckinKiosks,
      branchName: branches.name,
      organizationName: organizations.name,
    })
    .from(clinicCheckinKiosks)
    .innerJoin(branches, eq(clinicCheckinKiosks.branchId, branches.id))
    .innerJoin(organizations, eq(clinicCheckinKiosks.tenantId, organizations.id))
    .where(eq(clinicCheckinKiosks.kioskCode, extracted))
    .limit(1);

  return row ?? null;
}

// GET /api/clinic/self-checkin/public/kiosk/:kioskCode — Non-sensitive clinic entrance metadata
clinicSelfCheckinRouter.get('/public/kiosk/:kioskCode', async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkPublicKioskRateLimit(ip, 'kiosk_meta')) {
    return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
  }

  try {
    const resolved = await resolveActiveKioskByPayload(String(req.params.kioskCode));
    if (!resolved) {
      return res.status(404).json({
        error: 'Entrance QR code is invalid or has been rotated. Please scan the current poster at reception.',
      });
    }

    return res.json({
      kiosk: {
        organizationName: resolved.organizationName,
        branchName: resolved.branchName,
        entranceLabel: resolved.kiosk.entranceLabel,
        welcomeMessage: resolved.kiosk.welcomeMessage,
        isActive: resolved.kiosk.isActive,
        requirePhoneLast4: resolved.kiosk.requirePhoneLast4,
      },
    });
  } catch (err) {
    console.error('GET /api/clinic/self-checkin/public/kiosk/:kioskCode error:', err);
    return res.status(500).json({ error: 'Unable to load clinic entrance check-in portal.' });
  }
});

// POST /api/clinic/self-checkin/public/verify — Privacy-preserving patient appointment verification
clinicSelfCheckinRouter.post('/public/verify', async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkPublicKioskRateLimit(ip, 'verify')) {
    return res.status(429).json({
      error: 'Too many verification attempts. Please wait a minute or ask the reception desk.',
    });
  }

  const parsed = publicVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Please enter valid appointment verification details.',
    });
  }

  const d = parsed.data;

  try {
    const resolved = await resolveActiveKioskByPayload(d.kioskCode);
    if (!resolved) {
      return res.status(404).json({
        error: 'Entrance QR code is invalid or expired. Please scan the latest clinic entrance QR.',
      });
    }
    if (!resolved.kiosk.isActive) {
      return res.status(403).json({
        error: 'Self-check-in is currently paused at this entrance. Please check in directly at reception.',
      });
    }

    const tenantId = resolved.kiosk.tenantId;
    const windowStart = new Date(Date.now() - 24 * 3_600_000);

    const candidateRows = await db
      .select({
        appointmentId: appointments.id,
        tokenNo: appointments.tokenNo,
        status: appointments.status,
        scheduledAt: appointments.scheduledAt,
        durationMin: appointments.durationMin,
        estimatedWaitMin: appointments.estimatedWaitMin,
        chiefComplaint: appointments.chiefComplaint,
        patientId: patients.id,
        patientName: patients.fullName,
        patientUhid: patients.uhid,
        patientPhone: patients.phone,
        doctorName: doctors.fullName,
        doctorSpecialization: doctors.specialization,
        branchName: branches.name,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
      .innerJoin(branches, eq(appointments.branchId, branches.id))
      .where(and(eq(appointments.tenantId, tenantId), gte(appointments.scheduledAt, windowStart)))
      .orderBy(asc(appointments.scheduledAt));

    const matched = candidateRows.filter((row) => {
      if (d.lookupType === 'phone') {
        return doesPhoneMatch(row.patientPhone, d.lookupValue, 'full');
      }
      if (d.lookupType === 'uhid') {
        const uhidMatches = row.patientUhid.toLowerCase() === d.lookupValue.trim().toLowerCase();
        if (!uhidMatches) return false;
        if (resolved.kiosk.requirePhoneLast4) {
          return doesPhoneMatch(row.patientPhone, d.phoneLast4 ?? '', 'last4');
        }
        return true;
      }
      // token lookup
      const cleanedToken = Number(d.lookupValue.replace(/[^0-9]/g, ''));
      if (!Number.isFinite(cleanedToken) || row.tokenNo !== cleanedToken) return false;
      if (resolved.kiosk.requirePhoneLast4) {
        return doesPhoneMatch(row.patientPhone, d.phoneLast4 ?? '', 'last4');
      }
      return true;
    });

    if (matched.length === 0) {
      return res.status(404).json({
        error:
          d.lookupType !== 'phone' && resolved.kiosk.requirePhoneLast4
            ? 'No matching appointment found. Check your ID/Token and the last 4 digits of your registered mobile number.'
            : 'No upcoming appointment found matching these details. Please check with reception.',
      });
    }

    // Prefer scheduled appointments first, then checked_in, then most recent
    const sortedMatches = [...matched].sort((a, b) => {
      const rank = (s: string) =>
        s === 'scheduled' ? 0 : s === 'checked_in' ? 1 : s === 'in_consultation' ? 2 : 3;
      if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
      return new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime();
    });

    const sanitizedMatches = sortedMatches.slice(0, 3).map((m) => {
      const eligibility = evaluateCheckinEligibility(
        new Date(m.scheduledAt).toISOString(),
        m.status
      );
      return {
        appointmentId: m.appointmentId,
        tokenNo: m.tokenNo,
        maskedPatientName: maskPatientName(m.patientName),
        maskedPhone: maskPhoneNumber(m.patientPhone),
        doctorName: m.doctorName,
        doctorSpecialization: m.doctorSpecialization,
        branchName: m.branchName,
        scheduledAt: new Date(m.scheduledAt).toISOString(),
        durationMin: m.durationMin || 15,
        status: m.status,
        estimatedWaitMin: m.estimatedWaitMin,
        eligibility,
      };
    });

    return res.json({
      organizationName: resolved.organizationName,
      branchName: resolved.branchName,
      entranceLabel: resolved.kiosk.entranceLabel,
      appointments: sanitizedMatches,
    });
  } catch (err) {
    console.error('POST /api/clinic/self-checkin/public/verify error:', err);
    return res.status(500).json({ error: 'Unable to verify appointment right now.' });
  }
});

// POST /api/clinic/self-checkin/public/confirm — Confirm patient arrival, update live queue & alert reception
clinicSelfCheckinRouter.post('/public/confirm', async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkPublicKioskRateLimit(ip, 'confirm')) {
    return res.status(429).json({ error: 'Too many check-in attempts. Please wait a moment.' });
  }

  const parsed = publicConfirmSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid check-in confirmation request.',
    });
  }

  const d = parsed.data;

  try {
    const resolved = await resolveActiveKioskByPayload(d.kioskCode);
    if (!resolved || !resolved.kiosk.isActive) {
      return res.status(403).json({
        error: 'Entrance check-in kiosk is unavailable. Please notify the reception desk.',
      });
    }

    const tenantId = resolved.kiosk.tenantId;

    const [apptRow] = await db
      .select({
        id: appointments.id,
        branchId: appointments.branchId,
        patientId: appointments.patientId,
        doctorId: appointments.doctorId,
        tokenNo: appointments.tokenNo,
        status: appointments.status,
        scheduledAt: appointments.scheduledAt,
        estimatedWaitMin: appointments.estimatedWaitMin,
        patientName: patients.fullName,
        patientUhid: patients.uhid,
        patientPhone: patients.phone,
        doctorName: doctors.fullName,
        doctorSpecialization: doctors.specialization,
        doctorAvgConsultMin: doctors.avgConsultMin,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
      .where(and(eq(appointments.id, d.appointmentId), eq(appointments.tenantId, tenantId)))
      .limit(1);

    if (!apptRow) {
      return res.status(404).json({ error: 'Appointment not found for this clinic.' });
    }

    // Re-verify caller owns the appointment using the submitted verification credentials
    let verifiedOwnership = false;
    if (d.lookupType === 'phone') {
      verifiedOwnership = doesPhoneMatch(apptRow.patientPhone, d.lookupValue, 'full');
    } else if (d.lookupType === 'uhid') {
      verifiedOwnership =
        apptRow.patientUhid.toLowerCase() === d.lookupValue.trim().toLowerCase() &&
        (!resolved.kiosk.requirePhoneLast4 ||
          doesPhoneMatch(apptRow.patientPhone, d.phoneLast4 ?? '', 'last4'));
    } else {
      const cleanedToken = Number(d.lookupValue.replace(/[^0-9]/g, ''));
      verifiedOwnership =
        apptRow.tokenNo === cleanedToken &&
        (!resolved.kiosk.requirePhoneLast4 ||
          doesPhoneMatch(apptRow.patientPhone, d.phoneLast4 ?? '', 'last4'));
    }

    if (!verifiedOwnership) {
      return res.status(403).json({ error: 'Appointment verification failed. Please retry.' });
    }

    const eligibility = evaluateCheckinEligibility(
      new Date(apptRow.scheduledAt).toISOString(),
      apptRow.status
    );

    if (!eligibility.eligible && eligibility.code !== 'already_checked_in') {
      return res.status(400).json({ error: eligibility.message });
    }

    const outcome = await db.transaction(async (tx) => {
      // Calculate live queue ahead for this doctor
      const docQueue = await tx
        .select({ id: appointments.id, status: appointments.status })
        .from(appointments)
        .where(and(eq(appointments.tenantId, tenantId), eq(appointments.doctorId, apptRow.doctorId)));

      const aheadCount = docQueue.filter(
        (q) =>
          q.id !== apptRow.id && (q.status === 'checked_in' || q.status === 'in_consultation')
      ).length;
      const estimatedWaitMin = aheadCount * Math.max(5, apptRow.doctorAvgConsultMin || 15);

      let finalStatus = apptRow.status;
      if (apptRow.status === 'scheduled' && resolved.kiosk.autoAddToQueue) {
        await tx
          .update(appointments)
          .set({
            status: 'checked_in',
            estimatedWaitMin,
          })
          .where(and(eq(appointments.id, apptRow.id), eq(appointments.tenantId, tenantId)));
        finalStatus = 'checked_in';
      }

      const [checkinRecord] = await tx
        .insert(patientSelfCheckins)
        .values({
          tenantId,
          branchId: resolved.kiosk.branchId,
          kioskId: resolved.kiosk.id,
          appointmentId: apptRow.id,
          patientId: apptRow.patientId,
          verificationMethod: `${d.lookupType}_qr`,
          arrivalNote: d.arrivalNote || null,
          receptionStatus: 'pending_ack',
        })
        .returning();

      const notifBody = `${apptRow.patientName} (${apptRow.patientUhid}) checked in via entrance QR for ${apptRow.doctorName}.${
        d.arrivalNote ? ` Note: ${d.arrivalNote}` : ''
      }`;

      await tx.insert(notifications).values({
        tenantId,
        userId: null,
        channel: 'in_app',
        title: `Self-Check-In Arrival · Token #${apptRow.tokenNo}`,
        body: notifBody,
        severity: 'info',
      });

      return {
        checkinRecord,
        finalStatus,
        estimatedWaitMin,
        queuePosition: aheadCount + 1,
      };
    });

    await recordAuditLog({
      tenantId,
      actorUserId: null,
      actorEmail: 'kiosk-self-checkin@omniflow.local',
      action: 'clinic.patient_self_checkin',
      resourceType: 'patient_self_checkin',
      resourceId: outcome.checkinRecord.id,
      metadata: {
        appointmentId: apptRow.id,
        tokenNo: apptRow.tokenNo,
        doctorName: apptRow.doctorName,
        verificationMethod: `${d.lookupType}_qr`,
        entranceLabel: resolved.kiosk.entranceLabel,
      },
    });

    // Notify both Live Clinic Queue and Self-Check-In Reception Console immediately via SSE
    clinicEventBus.emitTenantEvent({
      tenantId,
      eventType: 'self_checkin_arrival',
      checkinId: outcome.checkinRecord.id,
      appointmentId: apptRow.id,
      doctorId: apptRow.doctorId,
      tokenNo: apptRow.tokenNo,
      patientName: apptRow.patientName,
      doctorName: apptRow.doctorName,
      status: outcome.finalStatus,
      arrivalNote: d.arrivalNote || null,
      timestamp: new Date().toISOString(),
    });

    return res.status(201).json({
      receipt: {
        checkinId: outcome.checkinRecord.id,
        tokenNo: apptRow.tokenNo,
        maskedPatientName: maskPatientName(apptRow.patientName),
        doctorName: apptRow.doctorName,
        doctorSpecialization: apptRow.doctorSpecialization,
        branchName: resolved.branchName,
        entranceLabel: resolved.kiosk.entranceLabel,
        status: outcome.finalStatus,
        queuePosition: outcome.queuePosition,
        estimatedWaitMin: outcome.estimatedWaitMin,
        checkedInAt: new Date(outcome.checkinRecord.checkedInAt).toISOString(),
        receptionNotified: true,
      },
    });
  } catch (err) {
    console.error('POST /api/clinic/self-checkin/public/confirm error:', err);
    return res.status(500).json({ error: 'Unable to complete self-check-in. Please alert reception.' });
  }
});
