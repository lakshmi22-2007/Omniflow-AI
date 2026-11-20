export type AppointmentStatus =
  | 'scheduled'
  | 'checked_in'
  | 'in_consultation'
  | 'completed'
  | 'cancelled';

export interface RawDoctor {
  id: string;
  branchId: string;
  fullName: string;
  specialization: string;
  registrationNo: string;
  consultationFee: number;
  avgConsultMin: number;
  isAvailable: boolean;
}

export interface RawQueueAppointment {
  id: string;
  branchId: string;
  branchName: string;
  patientId: string;
  patientName: string;
  patientUhid: string;
  patientPhone: string;
  patientGender: string;
  patientIsSynthetic: boolean;
  doctorId: string;
  doctorName: string;
  doctorSpecialization: string;
  doctorAvgConsultMin: number;
  doctorIsAvailable: boolean;
  tokenNo: number;
  appointmentType: 'booked' | 'walk_in';
  scheduledAt: string;
  createdAt: string;
  status: AppointmentStatus;
  storedEstimatedWaitMin: number;
  chiefComplaint: string | null;
}

export interface ComputedQueueItem extends RawQueueAppointment {
  queuePosition: number | null; // 1 = next in line for that doctor
  liveEstimatedWaitMin: number;
  elapsedWaitMin: number;
  isNextInLineForDoctor: boolean;
  isGlobalNextInLine: boolean;
  isLongWait: boolean;
}

export interface DoctorQueueSummary extends RawDoctor {
  nowServing: ComputedQueueItem | null;
  nextInLine: ComputedQueueItem | null;
  waitingCount: number;
  scheduledCount: number;
  completedCount: number;
  estimatedClearMin: number;
}

export interface ClinicQueueComputation {
  items: ComputedQueueItem[];
  doctorSummaries: DoctorQueueSummary[];
  globalNextInLine: ComputedQueueItem | null;
  kpis: {
    inConsultationCount: number;
    waitingCount: number;
    scheduledCount: number;
    completedCount: number;
    cancelledCount: number;
    totalTokens: number;
    avgWaitMin: number;
    longestWaitMin: number;
    availableDoctorsCount: number;
    totalDoctorsCount: number;
  };
}

const VALID_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  scheduled: ['checked_in', 'in_consultation', 'cancelled'],
  checked_in: ['in_consultation', 'completed', 'cancelled', 'scheduled'],
  in_consultation: ['completed', 'checked_in', 'cancelled'],
  completed: ['in_consultation'],
  cancelled: ['scheduled', 'checked_in'],
};

export function validateQueueTransition(
  fromStatus: AppointmentStatus,
  toStatus: AppointmentStatus
): { valid: boolean; reason?: string } {
  if (fromStatus === toStatus) {
    return { valid: true };
  }
  const allowed = VALID_TRANSITIONS[fromStatus] ?? [];
  if (!allowed.includes(toStatus)) {
    return {
      valid: false,
      reason: `Cannot transition appointment from '${fromStatus}' directly to '${toStatus}'.`,
    };
  }
  return { valid: true };
}

export function getNextTokenNumber(existingTokens: number[]): number {
  if (existingTokens.length === 0) return 101;
  const maxToken = Math.max(100, ...existingTokens.filter((t) => Number.isFinite(t)));
  return maxToken + 1;
}

export function computeElapsedMinutes(isoTimestamp: string, nowMs: number): number {
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) return 0;
  const diffMin = Math.floor((nowMs - ts) / 60_000);
  return Math.max(0, Math.min(720, diffMin));
}

/**
 * Computes real-time queue positions, per-doctor & global next-in-line indicators,
 * dynamic wait-time estimates, and clinic queue KPIs.
 */
export function computeClinicQueueState(
  doctorsList: RawDoctor[],
  rawAppointments: RawQueueAppointment[],
  nowMs: number = Date.now()
): ClinicQueueComputation {
  const byDoctor = new Map<string, RawQueueAppointment[]>();
  for (const doc of doctorsList) {
    byDoctor.set(doc.id, []);
  }
  for (const appt of rawAppointments) {
    const bucket = byDoctor.get(appt.doctorId) ?? [];
    bucket.push(appt);
    byDoctor.set(appt.doctorId, bucket);
  }

  const computedById = new Map<string, ComputedQueueItem>();
  const doctorSummaries: DoctorQueueSummary[] = [];

  for (const doc of doctorsList) {
    const docAppts = byDoctor.get(doc.id) ?? [];
    const avgMin = Math.max(5, doc.avgConsultMin || 15);

    const inConsult = docAppts
      .filter((a) => a.status === 'in_consultation')
      .sort((a, b) => a.tokenNo - b.tokenNo);
    const checkedIn = docAppts
      .filter((a) => a.status === 'checked_in')
      .sort((a, b) => a.tokenNo - b.tokenNo);
    const scheduled = docAppts
      .filter((a) => a.status === 'scheduled')
      .sort((a, b) => a.tokenNo - b.tokenNo);
    const finished = docAppts.filter(
      (a) => a.status === 'completed' || a.status === 'cancelled'
    );

    const hasActiveConsult = inConsult.length > 0;
    // Remaining consult time for active patient is modeled as half of avgConsultMin
    const activeRemainingMin = hasActiveConsult ? Math.ceil(avgMin * 0.5) : 0;

    for (const appt of inConsult) {
      computedById.set(appt.id, {
        ...appt,
        queuePosition: 0,
        liveEstimatedWaitMin: 0,
        elapsedWaitMin: computeElapsedMinutes(appt.scheduledAt, nowMs),
        isNextInLineForDoctor: false,
        isGlobalNextInLine: false,
        isLongWait: false,
      });
    }

    checkedIn.forEach((appt, idx) => {
      const estWait = activeRemainingMin + idx * avgMin;
      const elapsed = computeElapsedMinutes(appt.createdAt || appt.scheduledAt, nowMs);
      computedById.set(appt.id, {
        ...appt,
        queuePosition: idx + 1,
        liveEstimatedWaitMin: estWait,
        elapsedWaitMin: elapsed,
        isNextInLineForDoctor: idx === 0,
        isGlobalNextInLine: false,
        isLongWait: estWait >= 25 || elapsed >= 30,
      });
    });

    scheduled.forEach((appt, idx) => {
      const position = checkedIn.length + idx + 1;
      const estWait = activeRemainingMin + (checkedIn.length + idx) * avgMin;
      const elapsed = computeElapsedMinutes(appt.scheduledAt, nowMs);
      computedById.set(appt.id, {
        ...appt,
        queuePosition: position,
        liveEstimatedWaitMin: estWait,
        elapsedWaitMin: elapsed,
        isNextInLineForDoctor: checkedIn.length === 0 && idx === 0,
        isGlobalNextInLine: false,
        isLongWait: estWait >= 35,
      });
    });

    for (const appt of finished) {
      computedById.set(appt.id, {
        ...appt,
        queuePosition: null,
        liveEstimatedWaitMin: 0,
        elapsedWaitMin: 0,
        isNextInLineForDoctor: false,
        isGlobalNextInLine: false,
        isLongWait: false,
      });
    }

    const nowServing = inConsult[0] ? computedById.get(inConsult[0].id) ?? null : null;
    const nextInLine = checkedIn[0]
      ? computedById.get(checkedIn[0].id) ?? null
      : scheduled[0]
        ? computedById.get(scheduled[0].id) ?? null
        : null;

    const estimatedClearMin = activeRemainingMin + checkedIn.length * avgMin;

    doctorSummaries.push({
      ...doc,
      nowServing,
      nextInLine,
      waitingCount: checkedIn.length,
      scheduledCount: scheduled.length,
      completedCount: docAppts.filter((a) => a.status === 'completed').length,
      estimatedClearMin,
    });
  }

  // Handle any appointment whose doctor wasn't in doctorsList safely
  for (const appt of rawAppointments) {
    if (!computedById.has(appt.id)) {
      computedById.set(appt.id, {
        ...appt,
        queuePosition: null,
        liveEstimatedWaitMin: appt.storedEstimatedWaitMin,
        elapsedWaitMin: computeElapsedMinutes(appt.scheduledAt, nowMs),
        isNextInLineForDoctor: false,
        isGlobalNextInLine: false,
        isLongWait: false,
      });
    }
  }

  const allItems = Array.from(computedById.values());

  // Determine the single global Next-in-Line token for the receptionist spotlight:
  // Prioritize checked_in patients whose doctor is available and has shortest wait (or lowest tokenNo).
  const checkedInCandidates = allItems
    .filter((i) => i.status === 'checked_in')
    .sort((a, b) => {
      if (a.doctorIsAvailable !== b.doctorIsAvailable) return a.doctorIsAvailable ? -1 : 1;
      if (a.isNextInLineForDoctor !== b.isNextInLineForDoctor) {
        return a.isNextInLineForDoctor ? -1 : 1;
      }
      if (a.liveEstimatedWaitMin !== b.liveEstimatedWaitMin) {
        return a.liveEstimatedWaitMin - b.liveEstimatedWaitMin;
      }
      return a.tokenNo - b.tokenNo;
    });

  const scheduledCandidates = allItems
    .filter((i) => i.status === 'scheduled')
    .sort((a, b) => a.tokenNo - b.tokenNo);

  const globalNext = checkedInCandidates[0] ?? scheduledCandidates[0] ?? null;
  if (globalNext) {
    globalNext.isGlobalNextInLine = true;
  }

  // Sort items for receptionist display:
  // in_consultation -> checked_in (by tokenNo) -> scheduled (by tokenNo) -> completed -> cancelled
  const statusRank: Record<AppointmentStatus, number> = {
    in_consultation: 1,
    checked_in: 2,
    scheduled: 3,
    completed: 4,
    cancelled: 5,
  };

  allItems.sort((a, b) => {
    if (statusRank[a.status] !== statusRank[b.status]) {
      return statusRank[a.status] - statusRank[b.status];
    }
    return a.tokenNo - b.tokenNo;
  });

  const activeWaiting = allItems.filter((i) => i.status === 'checked_in');
  const avgWaitMin =
    activeWaiting.length > 0
      ? Math.round(
          activeWaiting.reduce((sum, i) => sum + i.liveEstimatedWaitMin, 0) / activeWaiting.length
        )
      : 0;
  const longestWaitMin =
    activeWaiting.length > 0
      ? Math.max(...activeWaiting.map((i) => i.liveEstimatedWaitMin))
      : 0;

  return {
    items: allItems,
    doctorSummaries,
    globalNextInLine: globalNext,
    kpis: {
      inConsultationCount: allItems.filter((i) => i.status === 'in_consultation').length,
      waitingCount: activeWaiting.length,
      scheduledCount: allItems.filter((i) => i.status === 'scheduled').length,
      completedCount: allItems.filter((i) => i.status === 'completed').length,
      cancelledCount: allItems.filter((i) => i.status === 'cancelled').length,
      totalTokens: allItems.length,
      avgWaitMin,
      longestWaitMin,
      availableDoctorsCount: doctorsList.filter((d) => d.isAvailable).length,
      totalDoctorsCount: doctorsList.length,
    },
  };
}
