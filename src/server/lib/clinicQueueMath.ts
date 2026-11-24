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

export type FlowAnalyticsRange = 'today' | '7d' | '14d';

export interface HourlyFlowBucket {
  hour: number;
  label: string; // e.g., "09:00"
  displayLabel: string; // e.g., "9 AM"
  windowLabel: string; // e.g., "09:00 – 10:00"
  totalPatients: number;
  walkInCount: number;
  bookedCount: number;
  completedCount: number;
  activeCount: number;
  cancelledCount: number;
  avgWaitMin: number;
  maxWaitMin: number;
  isPeakHour: boolean;
}

export interface DailyFlowPoint {
  dateKey: string; // YYYY-MM-DD in local clinic timezone
  label: string; // e.g., "Nov 23"
  dayOfWeek: string; // e.g., "Mon"
  totalPatients: number;
  walkInCount: number;
  bookedCount: number;
  completedCount: number;
  avgWaitMin: number;
  peakHourLabel: string;
  peakHourCount: number;
}

export interface DoctorFlowBreakdown {
  doctorId: string;
  doctorName: string;
  specialization: string;
  visitsCount: number;
  completedCount: number;
  avgWaitMin: number;
  avgConsultMin: number;
  walkInCount: number;
  bookedCount: number;
}

export interface DailyPatientFlowAnalytics {
  range: FlowAnalyticsRange;
  tzOffsetMin: number;
  summary: {
    totalVisits: number;
    completedVisits: number;
    cancelledVisits: number;
    completionRatePct: number;
    walkInCount: number;
    bookedCount: number;
    walkInSharePct: number;
    bookedSharePct: number;
    overallAvgWaitMin: number;
    longestWaitMin: number;
    peakHour: number | null;
    peakHourLabel: string;
    peakHourWindowLabel: string;
    peakHourVolume: number;
    peakHourAvgWaitMin: number;
    highestWaitHourLabel: string;
    highestWaitHourAvgMin: number;
    busiestDoctorName: string | null;
    busiestDoctorVisits: number;
  };
  hourlyFlow: HourlyFlowBucket[];
  dailyTrends: DailyFlowPoint[];
  topPeakHours: HourlyFlowBucket[];
  doctorBreakdown: DoctorFlowBreakdown[];
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function formatHourLabel(hour: number): {
  label: string;
  displayLabel: string;
  windowLabel: string;
} {
  const h = ((hour % 24) + 24) % 24;
  const nextH = (h + 1) % 24;
  const pad = (n: number) => String(n).padStart(2, '0');
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return {
    label: `${pad(h)}:00`,
    displayLabel: `${h12} ${suffix}`,
    windowLabel: `${pad(h)}:00 – ${pad(nextH)}:00`,
  };
}

/**
 * Shift UTC ms into clinic-local clock components using JS getTimezoneOffset convention
 * (e.g., IST UTC+05:30 => tzOffsetMin = -330; PST UTC-08:00 => tzOffsetMin = 480).
 */
function toClinicLocalDate(ms: number, tzOffsetMin: number): Date {
  const clampedOffset = Math.max(-840, Math.min(840, Math.round(tzOffsetMin)));
  return new Date(ms - clampedOffset * 60_000);
}

function getLocalDateKey(localDate: Date): string {
  const y = localDate.getUTCFullYear();
  const m = String(localDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(localDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getLocalDateLabel(localDate: Date): { label: string; dayOfWeek: string } {
  return {
    label: `${SHORT_MONTHS[localDate.getUTCMonth()]} ${localDate.getUTCDate()}`,
    dayOfWeek: SHORT_DAYS[localDate.getUTCDay()],
  };
}

/**
 * Computes hourly patient flow, peak hours, average waiting times, multi-day volume trends,
 * and per-doctor load metrics from clinic appointments.
 */
export function computeDailyPatientFlowAnalytics(
  doctorsList: RawDoctor[],
  rawAppointments: RawQueueAppointment[],
  options: {
    range?: FlowAnalyticsRange;
    doctorId?: string;
    tzOffsetMin?: number;
    nowMs?: number;
  } = {}
): DailyPatientFlowAnalytics {
  const range: FlowAnalyticsRange = options.range ?? '7d';
  const tzOffsetMin =
    typeof options.tzOffsetMin === 'number' && Number.isFinite(options.tzOffsetMin)
      ? Math.max(-840, Math.min(840, Math.round(options.tzOffsetMin)))
      : -330; // Default IST (+05:30)
  const nowMs = options.nowMs ?? Date.now();
  const doctorFilter = options.doctorId?.trim() || '';

  const daysWindow = range === 'today' ? 1 : range === '14d' ? 14 : 7;

  // Build local-date day list ending today
  const nowLocal = toClinicLocalDate(nowMs, tzOffsetMin);
  const startOfTodayLocalMs = Date.UTC(
    nowLocal.getUTCFullYear(),
    nowLocal.getUTCMonth(),
    nowLocal.getUTCDate()
  );

  const daySlots: Array<{ dateKey: string; label: string; dayOfWeek: string }> = [];
  const allowedDateKeys = new Set<string>();
  for (let i = daysWindow - 1; i >= 0; i--) {
    const slotDate = new Date(startOfTodayLocalMs - i * 86_400_000);
    const dateKey = getLocalDateKey(slotDate);
    const { label, dayOfWeek } = getLocalDateLabel(slotDate);
    daySlots.push({ dateKey, label, dayOfWeek });
    allowedDateKeys.add(dateKey);
  }

  // Compute live wait times for currently active tokens so active queue waits are up to date
  const liveQueue = computeClinicQueueState(doctorsList, rawAppointments, nowMs);
  const liveById = new Map(liveQueue.items.map((item) => [item.id, item]));

  interface AnnotatedAppt {
    appt: RawQueueAppointment;
    dateKey: string;
    hour: number;
    observedWaitMin: number;
  }

  const inRange: AnnotatedAppt[] = [];

  for (const appt of rawAppointments) {
    if (doctorFilter && appt.doctorId !== doctorFilter) continue;

    const scheduledMs = Date.parse(appt.scheduledAt || appt.createdAt);
    if (!Number.isFinite(scheduledMs)) continue;

    const localDt = toClinicLocalDate(scheduledMs, tzOffsetMin);
    const dateKey = getLocalDateKey(localDt);
    if (!allowedDateKeys.has(dateKey)) continue;

    const liveItem = liveById.get(appt.id);
    let observedWaitMin = Math.max(0, Math.round(appt.storedEstimatedWaitMin || 0));

    if (appt.status === 'checked_in' || appt.status === 'scheduled') {
      observedWaitMin = Math.max(
        observedWaitMin,
        liveItem ? liveItem.liveEstimatedWaitMin : 0
      );
    } else if (observedWaitMin === 0 && appt.status !== 'cancelled') {
      // Fallback for completed/in_consultation visits whose wait wasn't explicitly stored
      observedWaitMin = Math.max(5, Math.round((appt.doctorAvgConsultMin || 15) * 0.65));
    }

    inRange.push({
      appt,
      dateKey,
      hour: localDt.getUTCHours(),
      observedWaitMin,
    });
  }

  // Determine hour window: standard OPD 08:00..20:00, expanded if appointments fall outside
  let minHour = 8;
  let maxHour = 20;
  for (const row of inRange) {
    if (row.hour < minHour) minHour = row.hour;
    if (row.hour > maxHour) maxHour = row.hour;
  }

  const hourlyAcc = new Map<
    number,
    {
      total: number;
      walkIn: number;
      booked: number;
      completed: number;
      active: number;
      cancelled: number;
      waitSum: number;
      waitCount: number;
      maxWait: number;
    }
  >();

  for (let h = minHour; h <= maxHour; h++) {
    hourlyAcc.set(h, {
      total: 0,
      walkIn: 0,
      booked: 0,
      completed: 0,
      active: 0,
      cancelled: 0,
      waitSum: 0,
      waitCount: 0,
      maxWait: 0,
    });
  }

  // Daily accumulators
  const dailyAcc = new Map<
    string,
    {
      total: number;
      walkIn: number;
      booked: number;
      completed: number;
      waitSum: number;
      waitCount: number;
      hourCounts: Map<number, number>;
    }
  >();
  for (const slot of daySlots) {
    dailyAcc.set(slot.dateKey, {
      total: 0,
      walkIn: 0,
      booked: 0,
      completed: 0,
      waitSum: 0,
      waitCount: 0,
      hourCounts: new Map(),
    });
  }

  // Doctor accumulators
  const docAcc = new Map<
    string,
    {
      doctorId: string;
      doctorName: string;
      specialization: string;
      avgConsultMin: number;
      visits: number;
      completed: number;
      walkIn: number;
      booked: number;
      waitSum: number;
      waitCount: number;
    }
  >();

  for (const doc of doctorsList) {
    if (doctorFilter && doc.id !== doctorFilter) continue;
    docAcc.set(doc.id, {
      doctorId: doc.id,
      doctorName: doc.fullName,
      specialization: doc.specialization,
      avgConsultMin: doc.avgConsultMin,
      visits: 0,
      completed: 0,
      walkIn: 0,
      booked: 0,
      waitSum: 0,
      waitCount: 0,
    });
  }

  let totalWaitSum = 0;
  let totalWaitCount = 0;
  let longestWaitMin = 0;
  let totalWalkIn = 0;
  let totalBooked = 0;
  let totalCompleted = 0;
  let totalCancelled = 0;

  for (const row of inRange) {
    const { appt, hour, dateKey, observedWaitMin } = row;
    const isCancelled = appt.status === 'cancelled';
    const isCompleted = appt.status === 'completed';
    const isActive =
      appt.status === 'checked_in' ||
      appt.status === 'in_consultation' ||
      appt.status === 'scheduled';

    const hBucket = hourlyAcc.get(hour);
    if (hBucket) {
      if (!isCancelled) {
        hBucket.total += 1;
        if (appt.appointmentType === 'walk_in') hBucket.walkIn += 1;
        else hBucket.booked += 1;
        hBucket.waitSum += observedWaitMin;
        hBucket.waitCount += 1;
        if (observedWaitMin > hBucket.maxWait) hBucket.maxWait = observedWaitMin;
      } else {
        hBucket.cancelled += 1;
      }
      if (isCompleted) hBucket.completed += 1;
      if (isActive) hBucket.active += 1;
    }

    const dBucket = dailyAcc.get(dateKey);
    if (dBucket && !isCancelled) {
      dBucket.total += 1;
      if (appt.appointmentType === 'walk_in') dBucket.walkIn += 1;
      else dBucket.booked += 1;
      if (isCompleted) dBucket.completed += 1;
      dBucket.waitSum += observedWaitMin;
      dBucket.waitCount += 1;
      dBucket.hourCounts.set(hour, (dBucket.hourCounts.get(hour) ?? 0) + 1);
    }

    if (!isCancelled) {
      totalWaitSum += observedWaitMin;
      totalWaitCount += 1;
      if (observedWaitMin > longestWaitMin) longestWaitMin = observedWaitMin;
      if (appt.appointmentType === 'walk_in') totalWalkIn += 1;
      else totalBooked += 1;
      if (isCompleted) totalCompleted += 1;

      const docEntry = docAcc.get(appt.doctorId) ?? {
        doctorId: appt.doctorId,
        doctorName: appt.doctorName,
        specialization: appt.doctorSpecialization,
        avgConsultMin: appt.doctorAvgConsultMin,
        visits: 0,
        completed: 0,
        walkIn: 0,
        booked: 0,
        waitSum: 0,
        waitCount: 0,
      };
      docEntry.visits += 1;
      if (isCompleted) docEntry.completed += 1;
      if (appt.appointmentType === 'walk_in') docEntry.walkIn += 1;
      else docEntry.booked += 1;
      docEntry.waitSum += observedWaitMin;
      docEntry.waitCount += 1;
      docAcc.set(appt.doctorId, docEntry);
    } else {
      totalCancelled += 1;
    }
  }

  // Peak hour volume across the window
  let maxHourlyVolume = 0;
  for (const acc of hourlyAcc.values()) {
    if (acc.total > maxHourlyVolume) maxHourlyVolume = acc.total;
  }

  const hourlyFlow: HourlyFlowBucket[] = [];
  for (let h = minHour; h <= maxHour; h++) {
    const acc = hourlyAcc.get(h)!;
    const fmt = formatHourLabel(h);
    const avgWaitMin = acc.waitCount > 0 ? Math.round(acc.waitSum / acc.waitCount) : 0;
    hourlyFlow.push({
      hour: h,
      label: fmt.label,
      displayLabel: fmt.displayLabel,
      windowLabel: fmt.windowLabel,
      totalPatients: acc.total,
      walkInCount: acc.walkIn,
      bookedCount: acc.booked,
      completedCount: acc.completed,
      activeCount: acc.active,
      cancelledCount: acc.cancelled,
      avgWaitMin,
      maxWaitMin: acc.maxWait,
      isPeakHour: maxHourlyVolume > 0 && acc.total === maxHourlyVolume,
    });
  }

  const topPeakHours = [...hourlyFlow]
    .filter((b) => b.totalPatients > 0)
    .sort((a, b) => {
      if (b.totalPatients !== a.totalPatients) return b.totalPatients - a.totalPatients;
      return b.avgWaitMin - a.avgWaitMin;
    })
    .slice(0, 4);

  const primaryPeak = topPeakHours[0] ?? null;

  const highestWaitBucket = [...hourlyFlow]
    .filter((b) => b.totalPatients > 0)
    .sort((a, b) => b.avgWaitMin - a.avgWaitMin)[0] ?? null;

  const dailyTrends: DailyFlowPoint[] = daySlots.map((slot) => {
    const acc = dailyAcc.get(slot.dateKey)!;
    let peakH: number | null = null;
    let peakCnt = 0;
    for (const [hr, cnt] of acc.hourCounts.entries()) {
      if (cnt > peakCnt) {
        peakCnt = cnt;
        peakH = hr;
      }
    }
    return {
      dateKey: slot.dateKey,
      label: slot.label,
      dayOfWeek: slot.dayOfWeek,
      totalPatients: acc.total,
      walkInCount: acc.walkIn,
      bookedCount: acc.booked,
      completedCount: acc.completed,
      avgWaitMin: acc.waitCount > 0 ? Math.round(acc.waitSum / acc.waitCount) : 0,
      peakHourLabel: peakH !== null ? formatHourLabel(peakH).displayLabel : '—',
      peakHourCount: peakCnt,
    };
  });

  const doctorBreakdown: DoctorFlowBreakdown[] = Array.from(docAcc.values())
    .map((d) => ({
      doctorId: d.doctorId,
      doctorName: d.doctorName,
      specialization: d.specialization,
      visitsCount: d.visits,
      completedCount: d.completed,
      avgWaitMin: d.waitCount > 0 ? Math.round(d.waitSum / d.waitCount) : 0,
      avgConsultMin: d.avgConsultMin,
      walkInCount: d.walkIn,
      bookedCount: d.booked,
    }))
    .sort((a, b) => b.visitsCount - a.visitsCount);

  const totalVisits = totalWalkIn + totalBooked;
  const busiestDoc = doctorBreakdown[0] && doctorBreakdown[0].visitsCount > 0 ? doctorBreakdown[0] : null;

  return {
    range,
    tzOffsetMin,
    summary: {
      totalVisits,
      completedVisits: totalCompleted,
      cancelledVisits: totalCancelled,
      completionRatePct: totalVisits > 0 ? Math.round((totalCompleted / totalVisits) * 100) : 0,
      walkInCount: totalWalkIn,
      bookedCount: totalBooked,
      walkInSharePct: totalVisits > 0 ? Math.round((totalWalkIn / totalVisits) * 100) : 0,
      bookedSharePct: totalVisits > 0 ? Math.round((totalBooked / totalVisits) * 100) : 0,
      overallAvgWaitMin: totalWaitCount > 0 ? Math.round(totalWaitSum / totalWaitCount) : 0,
      longestWaitMin,
      peakHour: primaryPeak ? primaryPeak.hour : null,
      peakHourLabel: primaryPeak ? primaryPeak.displayLabel : '—',
      peakHourWindowLabel: primaryPeak ? primaryPeak.windowLabel : 'No visits yet',
      peakHourVolume: primaryPeak ? primaryPeak.totalPatients : 0,
      peakHourAvgWaitMin: primaryPeak ? primaryPeak.avgWaitMin : 0,
      highestWaitHourLabel: highestWaitBucket ? highestWaitBucket.windowLabel : '—',
      highestWaitHourAvgMin: highestWaitBucket ? highestWaitBucket.avgWaitMin : 0,
      busiestDoctorName: busiestDoc ? busiestDoc.doctorName : null,
      busiestDoctorVisits: busiestDoc ? busiestDoc.visitsCount : 0,
    },
    hourlyFlow,
    dailyTrends,
    topPeakHours,
    doctorBreakdown,
  };
}

