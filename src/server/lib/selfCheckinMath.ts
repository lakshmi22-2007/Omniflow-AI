import crypto from 'crypto';

export type CheckinLookupType = 'phone' | 'uhid' | 'token';

export interface CheckinEligibilityResult {
  eligible: boolean;
  code:
    | 'ready_to_check_in'
    | 'already_checked_in'
    | 'in_consultation'
    | 'completed'
    | 'cancelled'
    | 'outside_window';
  message: string;
}

export interface SelfCheckinMetrics {
  totalCheckinsToday: number;
  pendingAckCount: number;
  acknowledgedCount: number;
  qrAdoptionPct: number;
  estimatedDeskMinutesSaved: number;
}

const KIOSK_CODE_REGEX = /^[a-zA-Z0-9_-]{12,64}$/;

/**
 * Generates an unguessable 32-character hex clinic entrance QR kiosk token.
 */
export function generateKioskCode(): string {
  return crypto.randomBytes(16).toString('hex');
}

/**
 * Safely extracts a valid kiosk code from a scanned QR string:
 * - Full URL with ?checkin=<code> or ?kiosk=<code> (http/https only)
 * - Prefixed token "OMNIFLOW-CHECKIN:<code>"
 * - Raw kiosk code string
 * Rejects unsafe schemes (javascript:, data:) and malformed inputs.
 */
export function extractKioskCodeFromQrPayload(rawPayload: string): string | null {
  const trimmed = (rawPayload || '').trim();
  if (!trimmed || trimmed.length > 512) return null;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:')) {
    return null;
  }

  if (trimmed.startsWith('OMNIFLOW-CHECKIN:')) {
    const candidate = trimmed.slice('OMNIFLOW-CHECKIN:'.length).trim();
    return KIOSK_CODE_REGEX.test(candidate) ? candidate : null;
  }

  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      const param = parsed.searchParams.get('checkin') || parsed.searchParams.get('kiosk');
      if (param && KIOSK_CODE_REGEX.test(param.trim())) {
        return param.trim();
      }
      return null;
    } catch {
      return null;
    }
  }

  return KIOSK_CODE_REGEX.test(trimmed) ? trimmed : null;
}

/**
 * Strips non-digit characters and returns the trailing 10 digits for reliable Indian/international phone matching.
 */
export function normalizePhoneDigits(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length <= 10) return digits;
  return digits.slice(-10);
}

/**
 * Checks whether a user-supplied phone string or 4-digit suffix matches a patient's registered phone.
 */
export function doesPhoneMatch(registeredPhone: string, suppliedInput: string, mode: 'full' | 'last4'): boolean {
  const regDigits = normalizePhoneDigits(registeredPhone);
  const inputDigits = (suppliedInput || '').replace(/\D/g, '');
  if (!regDigits || !inputDigits) return false;

  if (mode === 'last4') {
    if (inputDigits.length < 4) return false;
    return regDigits.slice(-4) === inputDigits.slice(-4);
  }

  const normalizedInput = inputDigits.length > 10 ? inputDigits.slice(-10) : inputDigits;
  if (normalizedInput.length < 7) return false;
  return regDigits === normalizedInput || regDigits.endsWith(normalizedInput);
}

/**
 * Privacy-preserving display name for unauthenticated clinic entrance verification screens.
 * Example: "Meenakshi Sundaram (Synthetic)" -> "Meenakshi S."
 */
export function maskPatientName(fullName: string): string {
  const cleaned = (fullName || '').replace(/\s*\(synthetic\)\s*/gi, '').trim();
  if (!cleaned) return 'Patient';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    const first = parts[0];
    return first.length <= 2 ? first : `${first.slice(0, 2)}${'•'.repeat(Math.min(4, first.length - 2))}`;
  }
  const firstName = parts[0];
  const lastInitial = parts[parts.length - 1][0]?.toUpperCase() ?? '';
  return `${firstName} ${lastInitial}.`;
}

/**
 * Masks phone number leaving only the last 4 digits visible.
 */
export function maskPhoneNumber(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `•••• ••${digits.slice(-4)}`;
}

/**
 * Evaluates whether an appointment can be checked in via clinic entrance QR kiosk.
 * Allows scheduled visits within [-12h, +36h] operational window (same clinic day / upcoming appointment)
 * while cleanly blocking cancelled, completed, or distant appointments.
 */
export function evaluateCheckinEligibility(
  scheduledAtIso: string,
  status: string,
  nowMs: number = Date.now()
): CheckinEligibilityResult {
  if (status === 'cancelled') {
    return {
      eligible: false,
      code: 'cancelled',
      message: 'This appointment was cancelled. Please contact the reception desk to rebook.',
    };
  }
  if (status === 'completed') {
    return {
      eligible: false,
      code: 'completed',
      message: 'This consultation is already marked as completed.',
    };
  }
  if (status === 'in_consultation') {
    return {
      eligible: false,
      code: 'in_consultation',
      message: 'You are currently listed as In Consultation. Please proceed to the doctor’s room.',
    };
  }
  if (status === 'checked_in') {
    return {
      eligible: false,
      code: 'already_checked_in',
      message: 'You are already checked in and added to the live OPD queue.',
    };
  }

  const schedMs = Date.parse(scheduledAtIso);
  if (!Number.isFinite(schedMs)) {
    return {
      eligible: false,
      code: 'outside_window',
      message: 'Unable to validate appointment timestamp.',
    };
  }

  const diffHours = (schedMs - nowMs) / 3_600_000;
  // Allow check-in up to 36h before (covers upcoming next-day clinic demos too) or 12h after
  if (diffHours < -12 || diffHours > 36) {
    return {
      eligible: false,
      code: 'outside_window',
      message: 'Appointment is outside the active check-in window. Please verify your date at reception.',
    };
  }

  return {
    eligible: true,
    code: 'ready_to_check_in',
    message: 'Appointment verified and ready for instant check-in.',
  };
}

/**
 * Computes front-desk workload reduction metrics from self-check-in records.
 * Industry baseline: each automated self-check-in saves ~3.5 minutes of manual front-desk lookup & entry.
 */
export function computeSelfCheckinMetrics(
  checkinsToday: Array<{ receptionStatus: string }>,
  totalActiveAppointmentsToday: number
): SelfCheckinMetrics {
  const totalCheckinsToday = checkinsToday.length;
  const pendingAckCount = checkinsToday.filter((c) => c.receptionStatus === 'pending_ack').length;
  const acknowledgedCount = checkinsToday.filter(
    (c) => c.receptionStatus === 'acknowledged' || c.receptionStatus === 'called_in'
  ).length;
  const denom = Math.max(totalActiveAppointmentsToday, totalCheckinsToday);
  const qrAdoptionPct = denom > 0 ? Math.min(100, Math.round((totalCheckinsToday / denom) * 100)) : 0;
  const estimatedDeskMinutesSaved = Math.round(totalCheckinsToday * 3.5);

  return {
    totalCheckinsToday,
    pendingAckCount,
    acknowledgedCount,
    qrAdoptionPct,
    estimatedDeskMinutesSaved,
  };
}
