import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  Camera,
  CheckCircle2,
  Clock,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import { toast } from 'sonner';
import { CameraBarcodeScanner } from '../pos/CameraBarcodeScanner';

interface PublicKioskMeta {
  organizationName: string;
  branchName: string;
  entranceLabel: string;
  welcomeMessage: string;
  isActive: boolean;
  requirePhoneLast4: boolean;
}

interface VerifiedAppointmentCandidate {
  appointmentId: string;
  tokenNo: number;
  maskedPatientName: string;
  maskedPhone: string;
  doctorName: string;
  doctorSpecialization: string;
  branchName: string;
  scheduledAt: string;
  durationMin: number;
  status: string;
  estimatedWaitMin: number;
  eligibility: {
    eligible: boolean;
    code: string;
    message: string;
  };
}

interface CheckinReceipt {
  checkinId: string;
  tokenNo: number;
  maskedPatientName: string;
  doctorName: string;
  doctorSpecialization: string;
  branchName: string;
  entranceLabel: string;
  status: string;
  queuePosition: number;
  estimatedWaitMin: number;
  checkedInAt: string;
  receptionNotified: boolean;
}

interface PatientCheckinPortalProps {
  initialKioskCode?: string;
  standalone?: boolean;
  prefillLookup?: {
    lookupType: 'phone' | 'uhid' | 'token';
    lookupValue: string;
    phoneLast4?: string;
  } | null;
  onCheckinCompleted?: (receipt: CheckinReceipt) => void;
  onExitStandalone?: () => void;
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export const PatientCheckinPortal: React.FC<PatientCheckinPortalProps> = ({
  initialKioskCode = '',
  standalone = false,
  prefillLookup = null,
  onCheckinCompleted,
  onExitStandalone,
}) => {
  const [kioskCode, setKioskCode] = useState(initialKioskCode);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [kioskMeta, setKioskMeta] = useState<PublicKioskMeta | null>(null);
  const [kioskLoading, setKioskLoading] = useState(false);
  const [kioskError, setKioskError] = useState<string | null>(null);

  const [lookupType, setLookupType] = useState<'phone' | 'uhid' | 'token'>('phone');
  const [lookupValue, setLookupValue] = useState('');
  const [phoneLast4, setPhoneLast4] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [candidates, setCandidates] = useState<VerifiedAppointmentCandidate[]>([]);
  const [arrivalNote, setArrivalNote] = useState('');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<CheckinReceipt | null>(null);

  useEffect(() => {
    if (initialKioskCode && initialKioskCode !== kioskCode) {
      setKioskCode(initialKioskCode);
    }
  }, [initialKioskCode]);

  useEffect(() => {
    if (prefillLookup) {
      setLookupType(prefillLookup.lookupType);
      setLookupValue(prefillLookup.lookupValue);
      setPhoneLast4(prefillLookup.phoneLast4 ?? '');
      setReceipt(null);
      setCandidates([]);
      setVerifyError(null);
    }
  }, [prefillLookup]);

  // Fetch non-sensitive clinic entrance branding whenever kioskCode changes
  useEffect(() => {
    const trimmed = kioskCode.trim();
    if (!trimmed) {
      setKioskMeta(null);
      setKioskError(null);
      return;
    }

    let cancelled = false;
    setKioskLoading(true);
    setKioskError(null);

    fetch(`/api/clinic/self-checkin/public/kiosk/${encodeURIComponent(trimmed)}`)
      .then(async (res) => {
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload.error || 'Unable to verify entrance QR code.');
        }
        if (!cancelled) {
          setKioskMeta(payload.kiosk);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setKioskMeta(null);
          setKioskError(err instanceof Error ? err.message : 'Invalid entrance QR code.');
        }
      })
      .finally(() => {
        if (!cancelled) setKioskLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [kioskCode]);

  const handleQrDecoded = (rawText: string) => {
    setCameraOpen(false);
    setKioskCode(rawText);
    setCandidates([]);
    setReceipt(null);
    setVerifyError(null);
    toast.success('Entrance QR code scanned.');
  };

  const handleVerifyAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kioskCode.trim()) {
      setVerifyError('Please scan the clinic entrance QR code first.');
      return;
    }

    setVerifying(true);
    setVerifyError(null);
    setCandidates([]);

    try {
      const res = await fetch('/api/clinic/self-checkin/public/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kioskCode: kioskCode.trim(),
          lookupType,
          lookupValue: lookupValue.trim(),
          phoneLast4: phoneLast4.trim() || undefined,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || 'No matching appointment found.');
      }
      setCandidates(payload.appointments ?? []);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Unable to verify appointment.');
    } finally {
      setVerifying(false);
    }
  };

  const handleConfirmCheckin = async (appointmentId: string) => {
    setConfirmingId(appointmentId);
    setVerifyError(null);

    try {
      const res = await fetch('/api/clinic/self-checkin/public/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kioskCode: kioskCode.trim(),
          appointmentId,
          lookupType,
          lookupValue: lookupValue.trim(),
          phoneLast4: phoneLast4.trim() || undefined,
          arrivalNote: arrivalNote.trim() || undefined,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || 'Unable to confirm check-in.');
      }
      setReceipt(payload.receipt);
      setCandidates([]);
      setArrivalNote('');
      toast.success(`Checked in! Reception desk notified for Token #${payload.receipt.tokenNo}.`);
      onCheckinCompleted?.(payload.receipt);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete self-check-in.';
      setVerifyError(msg);
      toast.error(msg);
    } finally {
      setConfirmingId(null);
    }
  };

  const resetForNextPatient = () => {
    setReceipt(null);
    setCandidates([]);
    setLookupValue('');
    setPhoneLast4('');
    setArrivalNote('');
    setVerifyError(null);
  };

  const content = (
    <div className="space-y-5">
      {/* Clinic Entrance Header Banner */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-teal-400">
              <QrCode className="h-4 w-4 shrink-0" />
              <span>Clinic Entrance Self-Check-In</span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {kioskLoading
                ? 'Validating entrance QR...'
                : kioskMeta
                  ? kioskMeta.organizationName
                  : 'Scan Clinic Entrance QR Code'}
            </h2>
            {kioskMeta ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {kioskMeta.branchName} · {kioskMeta.entranceLabel}
              </p>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Scan the QR poster at the clinic entrance using your device camera to verify your booking.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCameraOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                cameraOpen
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                  : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              <span>{cameraOpen ? 'Close Camera' : 'Scan Entrance QR'}</span>
            </button>

            {standalone && onExitStandalone && (
              <button
                type="button"
                onClick={onExitStandalone}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                Staff Sign In
              </button>
            )}
          </div>
        </div>

        {kioskMeta && (
          <p className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {kioskMeta.welcomeMessage}
          </p>
        )}

        {kioskError && (
          <div className="mt-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/30 p-3 flex items-center gap-2 text-xs text-red-700 dark:text-red-400">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{kioskError}</span>
          </div>
        )}

        {kioskMeta && !kioskMeta.isActive && (
          <div className="mt-3 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>Self-check-in is temporarily paused. Please check in directly at the reception desk.</span>
          </div>
        )}
      </div>

      {/* Live Camera QR Code Scanner */}
      {cameraOpen && (
        <CameraBarcodeScanner
          active={cameraOpen}
          onScan={(code) => handleQrDecoded(code)}
          onClose={() => setCameraOpen(false)}
          lastScannedCode={kioskCode || null}
          lastMatchLabel={kioskMeta ? kioskMeta.organizationName : null}
          lastScanStatus={kioskMeta ? 'matched' : kioskError ? 'not_found' : 'idle'}
        />
      )}

      {/* STEP 3: CONFIRMED CHECK-IN PASS */}
      {receipt ? (
        <div className="rounded-xl border border-emerald-300 dark:border-emerald-800/80 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  You Are Checked In
                </h3>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  Reception desk has been notified and your token is live on the OPD display board.
                </p>
              </div>
            </div>
            <BellRing className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Your OPD Token</div>
              <div className="mt-1 font-mono text-3xl font-bold tabular-nums text-teal-700 dark:text-teal-400">
                #{receipt.tokenNo}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Est. Wait Time</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {receipt.estimatedWaitMin <= 0 ? 'Next Up' : `~${receipt.estimatedWaitMin}m`}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Queue Position</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                #{receipt.queuePosition}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Checked In At</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                {formatClock(receipt.checkedInAt)}
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-900 dark:text-white">
                {receipt.maskedPatientName} · {receipt.doctorName}
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                {receipt.doctorSpecialization} · {receipt.branchName}
              </div>
            </div>
            <button
              type="button"
              onClick={resetForNextPatient}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Check In Another Patient</span>
            </button>
          </div>
        </div>
      ) : (
        /* STEP 2: VERIFY APPOINTMENT FORM */
        kioskMeta &&
        kioskMeta.isActive && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Verify Your Scheduled Appointment
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Enter your registered phone number, UHID, or booking token number to confirm arrival.
                </p>
              </div>
              <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" />
            </div>

            <form onSubmit={handleVerifyAppointment} className="space-y-4">
              {/* Lookup Mode Segmented Tabs */}
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    { id: 'phone', label: 'Mobile Number' },
                    { id: 'uhid', label: 'Patient UHID' },
                    { id: 'token', label: 'Token #' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setLookupType(mode.id);
                      setVerifyError(null);
                      setCandidates([]);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                      lookupType === mode.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={lookupType === 'phone' || !kioskMeta.requirePhoneLast4 ? 'sm:col-span-2' : ''}>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {lookupType === 'phone'
                      ? 'Registered Mobile Number'
                      : lookupType === 'uhid'
                        ? 'Patient UHID'
                        : 'Appointment Token Number'}
                  </label>
                  <input
                    type="text"
                    required
                    value={lookupValue}
                    onChange={(e) => setLookupValue(e.target.value)}
                    placeholder={
                      lookupType === 'phone'
                        ? 'e.g., +91 90000 10005 or 9000010005'
                        : lookupType === 'uhid'
                          ? 'e.g., SYN-UHID-1005'
                          : 'e.g., 105'
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                {lookupType !== 'phone' && kioskMeta.requirePhoneLast4 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Last 4 Digits of Registered Phone
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={4}
                      pattern="\d{4}"
                      value={phoneLast4}
                      onChange={(e) => setPhoneLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="e.g., 0005"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={verifying}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-5 py-2.5 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
              >
                <span>{verifying ? 'Verifying Appointment...' : 'Find My Appointment'}</span>
              </button>
            </form>

            {verifyError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/30 p-3 flex items-center gap-2 text-xs text-red-700 dark:text-red-400">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{verifyError}</span>
              </div>
            )}

            {/* Matched Appointment Candidates */}
            {candidates.length > 0 && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Verified Appointment{candidates.length > 1 ? 's' : ''} Found
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Optional Note for Reception Desk
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={arrivalNote}
                    onChange={(e) => setArrivalNote(e.target.value)}
                    placeholder="e.g., Carrying lab results, wheelchair assistance requested"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                  {candidates.map((cand) => (
                    <div
                      key={cand.appointmentId}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50 dark:bg-slate-950/40"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-teal-700 dark:text-teal-400">
                            Token #{cand.tokenNo}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white">
                            · {cand.maskedPatientName}
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            · {cand.maskedPhone}
                          </span>
                        </div>
                        <div className="text-xs text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                          <Stethoscope className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                          <span>
                            {cand.doctorName} ({cand.doctorSpecialization})
                          </span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <Clock className="h-3 w-3 shrink-0" />
                          <span>
                            {formatShortDate(cand.scheduledAt)} · {formatClock(cand.scheduledAt)} · {cand.durationMin}m
                          </span>
                        </div>
                        {!cand.eligibility.eligible && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                            {cand.eligibility.message}
                          </div>
                        )}
                      </div>

                      <div className="shrink-0">
                        {cand.eligibility.eligible ||
                        cand.eligibility.code === 'already_checked_in' ? (
                          <button
                            type="button"
                            disabled={confirmingId === cand.appointmentId}
                            onClick={() => handleConfirmCheckin(cand.appointmentId)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                          >
                            <BellRing className="h-3.5 w-3.5" />
                            <span>
                              {confirmingId === cand.appointmentId
                                ? 'Notifying Reception...'
                                : cand.eligibility.code === 'already_checked_in'
                                  ? 'Notify Reception Again'
                                  : 'Confirm Check-In'}
                            </span>
                          </button>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            Check in at desk
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )
      )}
    </div>
  );

  if (!standalone) {
    return content;
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 py-8 px-4">
      <div className="max-w-xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white">
            OmniFlow AI
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Contactless Entrance Check-In
          </span>
        </div>
        {content}
        <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
          For medical emergencies or urgent symptoms, bypass self-check-in and alert clinical staff immediately.
        </p>
      </div>
    </div>
  );
};
