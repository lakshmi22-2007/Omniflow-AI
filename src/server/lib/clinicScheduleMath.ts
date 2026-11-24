export type AvailabilityBlockType = 'available' | 'break' | 'leave' | 'procedure';

export interface ScheduleDoctor {
  id: string;
  branchId: string;
  fullName: string;
  specialization: string;
  registrationNo: string;
  consultationFee: number;
  avgConsultMin: number;
  isAvailable: boolean;
}

export interface ScheduleAppointment {
  id: string;
  branchId: string;
  branchName: string;
  patientId: string;
  patientName: string;
  patientUhid: string;
  patientPhone: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialization: string;
  tokenNo: number;
  appointmentType: 'booked' | 'walk_in';
  scheduledAt: string; // ISO UTC
  durationMin: number;
  status: 'scheduled' | 'checked_in' | 'in_consultation' | 'completed' | 'cancelled';
  chiefComplaint: string | null;
}

export interface AvailabilityBlock {
  id: string;
  branchId: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialization: string;
  blockType: AvailabilityBlockType;
  title: string;
  startTime: string; // ISO UTC
  endTime: string; // ISO UTC
  slotDurationMin: number;
  notes: string | null;
}

export type SlotState = 'available' | 'booked' | 'blocked' | 'off_shift';

export interface ComputedTimeSlot {
  slotKey: string; // e.g., "2026-11-23T09:00"
  startIso: string; // ISO UTC
  endIso: string; // ISO UTC
  startLabel: string; // e.g., "09:00"
  endLabel: string; // e.g., "09:15"
  displayTime: string; // e.g., "9:00 AM"
  durationMin: number;
  state: SlotState;
  appointment: ScheduleAppointment | null;
  block: AvailabilityBlock | null;
}

export interface DoctorDaySchedule {
  doctor: ScheduleDoctor;
  slotDurationMin: number;
  slots: ComputedTimeSlot[];
  openSlotCount: number;
  bookedSlotCount: number;
  blockedSlotCount: number;
  utilizationPct: number;
}

export interface CalendarWeekDaySummary {
  dateKey: string; // YYYY-MM-DD
  label: string; // e.g., "Nov 23"
  dayOfWeek: string; // e.g., "Mon"
  dayNumber: number;
  isToday: boolean;
  isSelected: boolean;
  appointmentCount: number;
  bookedCount: number;
  checkedInCount: number;
  blockedBlockCount: number;
  shiftBlockCount: number;
  appointments: ScheduleAppointment[];
  blocks: AvailabilityBlock[];
}

export interface SlotConflictResult {
  hasConflict: boolean;
  reason?: 'invalid_interval' | 'slot_double_booked' | 'doctor_blocked';
  message?: string;
  conflictingAppointment?: ScheduleAppointment;
  conflictingBlock?: AvailabilityBlock;
  withinAvailableShift: boolean;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const VALID_SLOT_DURATIONS = new Set([10, 15, 20, 30, 45, 60]);

export function clampTzOffset(tzOffsetMin: number): number {
  if (!Number.isFinite(tzOffsetMin)) return -330;
  return Math.max(-840, Math.min(840, Math.round(tzOffsetMin)));
}

/**
 * Half-open interval overlap check: [startA, endA) overlaps [startB, endB) iff startA < endB && startB < endA.
 * Back-to-back slots (10:00–10:15 and 10:15–10:30) do NOT overlap.
 */
export function doIntervalsOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean {
  return startA < endB && startB < endA;
}

export function isBlockingType(blockType: AvailabilityBlockType): boolean {
  return blockType === 'break' || blockType === 'leave' || blockType === 'procedure';
}

export function validateAvailabilityBlockInput(
  startIso: string,
  endIso: string,
  slotDurationMin: number
): { valid: boolean; reason?: string } {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { valid: false, reason: 'Start and end timestamps must be valid ISO dates.' };
  }
  if (endMs <= startMs) {
    return { valid: false, reason: 'End time must be after start time.' };
  }
  const durationMinutes = Math.round((endMs - startMs) / 60_000);
  if (durationMinutes < 15) {
    return { valid: false, reason: 'Availability block must be at least 15 minutes long.' };
  }
  if (durationMinutes > 16 * 60) {
    return { valid: false, reason: 'Availability block cannot exceed 16 hours in a single entry.' };
  }
  if (!VALID_SLOT_DURATIONS.has(slotDurationMin)) {
    return { valid: false, reason: 'Slot duration must be 10, 15, 20, 30, 45, or 60 minutes.' };
  }
  return { valid: true };
}

/**
 * Checks if a candidate appointment [candidateStartMs, candidateEndMs) conflicts with
 * an existing non-cancelled appointment or blocking availability block for the same doctor.
 */
export function checkSlotBookingConflict(params: {
  doctorId: string;
  candidateStartMs: number;
  candidateEndMs: number;
  existingAppointments: ScheduleAppointment[];
  availabilityBlocks: AvailabilityBlock[];
  ignoreAppointmentId?: string;
}): SlotConflictResult {
  const {
    doctorId,
    candidateStartMs,
    candidateEndMs,
    existingAppointments,
    availabilityBlocks,
    ignoreAppointmentId,
  } = params;

  if (
    !Number.isFinite(candidateStartMs) ||
    !Number.isFinite(candidateEndMs) ||
    candidateEndMs <= candidateStartMs
  ) {
    return {
      hasConflict: true,
      reason: 'invalid_interval',
      message: 'Appointment end time must be after start time.',
      withinAvailableShift: false,
    };
  }

  const docBlocks = availabilityBlocks.filter((b) => b.doctorId === doctorId);
  const blockingBlocks = docBlocks.filter((b) => isBlockingType(b.blockType));
  const availableBlocks = docBlocks.filter((b) => b.blockType === 'available');

  const withinAvailableShift =
    availableBlocks.length === 0
      ? true
      : availableBlocks.some((b) => {
          const bStart = Date.parse(b.startTime);
          const bEnd = Date.parse(b.endTime);
          return candidateStartMs >= bStart && candidateEndMs <= bEnd;
        });

  for (const block of blockingBlocks) {
    const bStart = Date.parse(block.startTime);
    const bEnd = Date.parse(block.endTime);
    if (doIntervalsOverlap(candidateStartMs, candidateEndMs, bStart, bEnd)) {
      return {
        hasConflict: true,
        reason: 'doctor_blocked',
        message: `Selected time overlaps doctor unavailability: "${block.title}" (${block.blockType}).`,
        conflictingBlock: block,
        withinAvailableShift,
      };
    }
  }

  for (const appt of existingAppointments) {
    if (appt.doctorId !== doctorId) continue;
    if (appt.status === 'cancelled') continue;
    if (ignoreAppointmentId && appt.id === ignoreAppointmentId) continue;

    const aStart = Date.parse(appt.scheduledAt);
    const aEnd = aStart + Math.max(5, appt.durationMin || 15) * 60_000;
    if (doIntervalsOverlap(candidateStartMs, candidateEndMs, aStart, aEnd)) {
      return {
        hasConflict: true,
        reason: 'slot_double_booked',
        message: `Time slot conflicts with existing Token #${appt.tokenNo} (${appt.patientName}).`,
        conflictingAppointment: appt,
        withinAvailableShift,
      };
    }
  }

  return {
    hasConflict: false,
    withinAvailableShift,
  };
}

/**
 * Parses a clinic-local dateKey ("YYYY-MM-DD") and converts clinic-local hour/min to UTC ms.
 */
export function localDateTimeToUtcMs(
  dateKey: string,
  hour: number,
  minute: number,
  tzOffsetMin: number
): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const offset = clampTzOffset(tzOffsetMin);
  const localMs = Date.UTC(y, (m || 1) - 1, d || 1, hour, minute, 0, 0);
  return localMs + offset * 60_000;
}

export function utcMsToLocalDateKey(utcMs: number, tzOffsetMin: number): string {
  const offset = clampTzOffset(tzOffsetMin);
  const local = new Date(utcMs - offset * 60_000);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, '0');
  const d = String(local.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatMinutesToClock(totalMinutes: number): { label: string; displayTime: string } {
  const h = Math.floor(totalMinutes / 60) % 24;
  const m = totalMinutes % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return {
    label: `${pad(h)}:${pad(m)}`,
    displayTime: `${h12}:${pad(m)} ${suffix}`,
  };
}

/**
 * Returns the 7-day Monday..Sunday date keys surrounding a selected clinic-local dateKey.
 */
export function getWeekDateKeys(selectedDateKey: string): string[] {
  const [y, m, d] = selectedDateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const dayOfWeek = dt.getUTCDay(); // 0=Sun..6=Sat
  const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const mondayMs = dt.getTime() + offsetToMonday * 86_400_000;

  const keys: string[] = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(mondayMs + i * 86_400_000);
    const cy = cur.getUTCFullYear();
    const cm = String(cur.getUTCMonth() + 1).padStart(2, '0');
    const cd = String(cur.getUTCDate()).padStart(2, '0');
    keys.push(`${cy}-${cm}-${cd}`);
  }
  return keys;
}

/**
 * Generates bookable/booked/blocked/off-shift time slots for a doctor on a given clinic-local date.
 */
export function generateDoctorDaySchedule(params: {
  dateKey: string;
  tzOffsetMin: number;
  doctor: ScheduleDoctor;
  appointments: ScheduleAppointment[];
  availabilityBlocks: AvailabilityBlock[];
  startHour?: number;
  endHour?: number;
}): DoctorDaySchedule {
  const {
    dateKey,
    tzOffsetMin,
    doctor,
    appointments,
    availabilityBlocks,
    startHour = 9,
    endHour = 19,
  } = params;

  const dayStartUtc = localDateTimeToUtcMs(dateKey, 0, 0, tzOffsetMin);
  const dayEndUtc = dayStartUtc + 86_400_000;

  const docAppts = appointments.filter((a) => {
    if (a.doctorId !== doctor.id || a.status === 'cancelled') return false;
    const ms = Date.parse(a.scheduledAt);
    return ms >= dayStartUtc && ms < dayEndUtc;
  });

  const docBlocks = availabilityBlocks.filter((b) => {
    if (b.doctorId !== doctor.id) return false;
    const bStart = Date.parse(b.startTime);
    const bEnd = Date.parse(b.endTime);
    return doIntervalsOverlap(bStart, bEnd, dayStartUtc, dayEndUtc);
  });

  const availableShifts = docBlocks.filter((b) => b.blockType === 'available');
  const blockingBlocks = docBlocks.filter((b) => isBlockingType(b.blockType));

  // Choose clean slot step: prefer doctor's configured shift slotDurationMin, else normalize avgConsultMin to 15/20/30
  let slotStepMin = availableShifts[0]?.slotDurationMin ?? 15;
  if (!VALID_SLOT_DURATIONS.has(slotStepMin)) {
    slotStepMin = doctor.avgConsultMin >= 25 ? 30 : doctor.avgConsultMin >= 18 ? 20 : 15;
  }

  const slots: ComputedTimeSlot[] = [];
  const startMinutes = startHour * 60;
  const endMinutes = endHour * 60;

  let openSlotCount = 0;
  let bookedSlotCount = 0;
  let blockedSlotCount = 0;

  for (let mins = startMinutes; mins + slotStepMin <= endMinutes; mins += slotStepMin) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const slotStartMs = localDateTimeToUtcMs(dateKey, h, m, tzOffsetMin);
    const slotEndMs = slotStartMs + slotStepMin * 60_000;

    const startClock = formatMinutesToClock(mins);
    const endClock = formatMinutesToClock(mins + slotStepMin);

    const overlappingAppt =
      docAppts.find((a) => {
        const aStart = Date.parse(a.scheduledAt);
        const aEnd = aStart + Math.max(5, a.durationMin || 15) * 60_000;
        return doIntervalsOverlap(slotStartMs, slotEndMs, aStart, aEnd);
      }) ?? null;

    const overlappingBlock =
      blockingBlocks.find((b) => {
        const bStart = Date.parse(b.startTime);
        const bEnd = Date.parse(b.endTime);
        return doIntervalsOverlap(slotStartMs, slotEndMs, bStart, bEnd);
      }) ?? null;

    const inShift =
      availableShifts.length === 0
        ? true
        : availableShifts.some((b) => {
            const bStart = Date.parse(b.startTime);
            const bEnd = Date.parse(b.endTime);
            return slotStartMs >= bStart && slotEndMs <= bEnd;
          });

    let state: SlotState;
    if (overlappingAppt) {
      state = 'booked';
      bookedSlotCount += 1;
    } else if (overlappingBlock) {
      state = 'blocked';
      blockedSlotCount += 1;
    } else if (!inShift) {
      state = 'off_shift';
    } else {
      state = 'available';
      openSlotCount += 1;
    }

    slots.push({
      slotKey: `${dateKey}T${startClock.label}`,
      startIso: new Date(slotStartMs).toISOString(),
      endIso: new Date(slotEndMs).toISOString(),
      startLabel: startClock.label,
      endLabel: endClock.label,
      displayTime: startClock.displayTime,
      durationMin: slotStepMin,
      state,
      appointment: overlappingAppt,
      block: overlappingBlock,
    });
  }

  const bookableCapacity = openSlotCount + bookedSlotCount;
  const utilizationPct =
    bookableCapacity > 0 ? Math.round((bookedSlotCount / bookableCapacity) * 100) : 0;

  return {
    doctor,
    slotDurationMin: slotStepMin,
    slots,
    openSlotCount,
    bookedSlotCount,
    blockedSlotCount,
    utilizationPct,
  };
}

/**
 * Builds the 7-day week calendar grid summary for the Clinic Appointments Calendar.
 */
export function buildWeekCalendarDays(params: {
  selectedDateKey: string;
  todayDateKey: string;
  tzOffsetMin: number;
  appointments: ScheduleAppointment[];
  availabilityBlocks: AvailabilityBlock[];
}): CalendarWeekDaySummary[] {
  const { selectedDateKey, todayDateKey, tzOffsetMin, appointments, availabilityBlocks } = params;
  const weekKeys = getWeekDateKeys(selectedDateKey);

  return weekKeys.map((dateKey) => {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    const dayStartUtc = localDateTimeToUtcMs(dateKey, 0, 0, tzOffsetMin);
    const dayEndUtc = dayStartUtc + 86_400_000;

    const dayAppts = appointments
      .filter((a) => {
        if (a.status === 'cancelled') return false;
        const ms = Date.parse(a.scheduledAt);
        return ms >= dayStartUtc && ms < dayEndUtc;
      })
      .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));

    const dayBlocks = availabilityBlocks
      .filter((b) => {
        const bStart = Date.parse(b.startTime);
        const bEnd = Date.parse(b.endTime);
        return doIntervalsOverlap(bStart, bEnd, dayStartUtc, dayEndUtc);
      })
      .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));

    return {
      dateKey,
      label: `${SHORT_MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`,
      dayOfWeek: SHORT_DAYS[dt.getUTCDay()],
      dayNumber: dt.getUTCDate(),
      isToday: dateKey === todayDateKey,
      isSelected: dateKey === selectedDateKey,
      appointmentCount: dayAppts.length,
      bookedCount: dayAppts.filter((a) => a.appointmentType === 'booked').length,
      checkedInCount: dayAppts.filter(
        (a) => a.status === 'checked_in' || a.status === 'in_consultation'
      ).length,
      blockedBlockCount: dayBlocks.filter((b) => isBlockingType(b.blockType)).length,
      shiftBlockCount: dayBlocks.filter((b) => b.blockType === 'available').length,
      appointments: dayAppts,
      blocks: dayBlocks,
    };
  });
}
