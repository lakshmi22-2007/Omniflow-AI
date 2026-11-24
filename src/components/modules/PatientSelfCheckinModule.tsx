import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import {
  BellRing,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  PauseCircle,
  PlayCircle,
  QrCode,
  RefreshCw,
  RotateCw,
  ScanLine,
  Settings2,
  Stethoscope,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { auth } from '../../lib/firebase';
import { PatientCheckinPortal } from './PatientCheckinPortal';

interface KioskConfig {
  id: string;
  branchId: string;
  branchName: string;
  organizationName: string;
  kioskCode: string;
  entranceLabel: string;
  isActive: boolean;
  requirePhoneLast4: boolean;
  autoAddToQueue: boolean;
  welcomeMessage: string;
  rotatedAt: string;
}

interface SelfCheckinArrival {
  id: string;
  appointmentId: string;
  patientId: string;
  verificationMethod: string;
  arrivalNote: string | null;
  receptionStatus: 'pending_ack' | 'acknowledged' | 'called_in';
  acknowledgedAt: string | null;
  checkedInAt: string;
  patientName: string;
  patientUhid: string;
  patientPhone: string;
  tokenNo: number;
  appointmentStatus: string;
  scheduledAt: string;
  chiefComplaint: string | null;
  doctorName: string;
  doctorSpecialization: string;
  branchName: string;
}

interface ScheduledReadyItem {
  id: string;
  tokenNo: number;
  patientName: string;
  patientUhid: string;
  patientPhone: string;
  doctorName: string;
  doctorSpecialization: string;
  scheduledAt: string;
  chiefComplaint: string | null;
}

interface SelfCheckinOverviewResponse {
  serverTime: string;
  tenantIndustry: string;
  hasDoctors: boolean;
  kiosk: KioskConfig | null;
  metrics: {
    totalCheckinsToday: number;
    pendingAckCount: number;
    acknowledgedCount: number;
    qrAdoptionPct: number;
    estimatedDeskMinutesSaved: number;
  };
  recentCheckins: SelfCheckinArrival[];
  scheduledReadyForTest: ScheduledReadyItem[];
  receptionNotifications: Array<{
    id: string;
    title: string;
    body: string;
    severity: string;
    readAt: string | null;
    createdAt: string;
  }>;
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatRelativeMin(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  return `${hrs}h ${diffMin % 60}m ago`;
}

export const PatientSelfCheckinModule: React.FC = () => {
  const { activeTenantId, memberships, setActiveTenantId } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();

  const [subTab, setSubTab] = useState<'standee' | 'kiosk' | 'settings'>('standee');
  const [streamConnected, setStreamConnected] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [prefillLookup, setPrefillLookup] = useState<{
    lookupType: 'phone' | 'uhid' | 'token';
    lookupValue: string;
    phoneLast4?: string;
  } | null>(null);

  // Settings form state
  const [entranceLabel, setEntranceLabel] = useState('');
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [requirePhoneLast4, setRequirePhoneLast4] = useState(true);
  const [autoAddToQueue, setAutoAddToQueue] = useState(true);

  const clinicMembership = useMemo(
    () => memberships.find((m) => m.industry === 'clinic'),
    [memberships]
  );

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['clinic-self-checkin-overview', activeTenantId],
    queryFn: () =>
      apiRequest<SelfCheckinOverviewResponse>('/api/clinic/self-checkin/overview', {
        tenantId: activeTenantId,
      }),
    enabled: Boolean(activeTenantId),
    refetchInterval: 45_000,
  });

  const kiosk = data?.kiosk ?? null;
  const metrics = data?.metrics;
  const recentCheckins = data?.recentCheckins ?? [];
  const scheduledReady = data?.scheduledReadyForTest ?? [];
  const hasDoctors = data?.hasDoctors ?? false;

  const checkinUrl = useMemo(() => {
    if (!kiosk?.kioskCode) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/?checkin=${encodeURIComponent(kiosk.kioskCode)}`;
  }, [kiosk?.kioskCode]);

  // Sync settings form when kiosk config loads
  useEffect(() => {
    if (kiosk) {
      setEntranceLabel(kiosk.entranceLabel);
      setWelcomeMessage(kiosk.welcomeMessage);
      setRequirePhoneLast4(kiosk.requirePhoneLast4);
      setAutoAddToQueue(kiosk.autoAddToQueue);
    }
  }, [kiosk?.id, kiosk?.entranceLabel, kiosk?.welcomeMessage, kiosk?.requirePhoneLast4, kiosk?.autoAddToQueue]);

  // Generate crisp, scannable ISO QR code image whenever checkinUrl changes
  useEffect(() => {
    if (!checkinUrl) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(checkinUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [checkinUrl]);

  // Authenticated SSE subscription for instant reception desk arrival alerts
  useEffect(() => {
    if (!activeTenantId) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let abortController: AbortController | null = null;

    const connect = async () => {
      if (cancelled) return;
      abortController = new AbortController();
      try {
        const currentUser = auth.currentUser;
        if (!currentUser) return;
        const token = await currentUser.getIdToken();

        const res = await fetch('/api/clinic/self-checkin/stream', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Tenant-Id': activeTenantId,
            Accept: 'text/event-stream',
          },
          signal: abortController.signal,
        });

        if (!res.ok || !res.body) throw new Error('Stream unavailable');
        setStreamConnected(true);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            if (block.includes('event: self_checkin_event')) {
              const dataLine = block
                .split('\n')
                .find((l) => l.startsWith('data: '));
              if (dataLine) {
                try {
                  const parsed = JSON.parse(dataLine.slice(6));
                  if (parsed.eventType === 'self_checkin_arrival') {
                    toast.info(
                      `New QR Self-Check-In: ${parsed.patientName || 'Patient'} (Token #${
                        parsed.tokenNo ?? ''
                      }) arrived for ${parsed.doctorName || 'OPD'}.`
                    );
                  }
                } catch {
                  // Ignore malformed event JSON
                }
              }
              queryClient.invalidateQueries({
                queryKey: ['clinic-self-checkin-overview', activeTenantId],
              });
              queryClient.invalidateQueries({
                queryKey: ['clinic-queue', activeTenantId],
              });
            }
          }
        }
      } catch {
        // Reconnect cleanly
      } finally {
        if (!cancelled) {
          setStreamConnected(false);
          reconnectTimer = setTimeout(connect, 4000);
        }
      }
    };

    connect();
    return () => {
      cancelled = true;
      setStreamConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      abortController?.abort();
    };
  }, [activeTenantId, queryClient]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['clinic-self-checkin-overview', activeTenantId] });
    queryClient.invalidateQueries({ queryKey: ['clinic-queue', activeTenantId] });
    queryClient.invalidateQueries({ queryKey: ['clinic-appointments-calendar', activeTenantId] });
  };

  const bootstrapMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/clinic/queue/bootstrap-demo', {
        method: 'POST',
        tenantId: activeTenantId,
      }),
    onSuccess: () => {
      toast.success('Initialized OPD doctors and sample scheduled appointments.');
      invalidateAll();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to initialize clinic OPD.');
    },
  });

  const updateKioskMutation = useMutation({
    mutationFn: (payload: {
      entranceLabel?: string;
      welcomeMessage?: string;
      isActive?: boolean;
      requirePhoneLast4?: boolean;
      autoAddToQueue?: boolean;
    }) =>
      apiRequest('/api/clinic/self-checkin/kiosk', {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: payload,
      }),
    onSuccess: () => {
      toast.success('Entrance kiosk settings updated.');
      invalidateAll();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to save kiosk settings.');
    },
  });

  const rotateQrMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/clinic/self-checkin/kiosk/rotate', {
        method: 'POST',
        tenantId: activeTenantId,
      }),
    onSuccess: () => {
      toast.success('Entrance QR code rotated. Previous QR codes are now invalidated.');
      invalidateAll();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to rotate entrance QR code.');
    },
  });

  const acknowledgeMutation = useMutation({
    mutationFn: (payload: { id: string; receptionStatus: 'acknowledged' | 'called_in' }) =>
      apiRequest(`/api/clinic/self-checkin/arrivals/${payload.id}/acknowledge`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: { receptionStatus: payload.receptionStatus },
      }),
    onSuccess: () => {
      toast.success('Arrival acknowledged at reception desk.');
      invalidateAll();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to acknowledge arrival.');
    },
  });

  const handleCopyLink = async () => {
    if (!checkinUrl) return;
    try {
      await navigator.clipboard.writeText(checkinUrl);
      setCopied(true);
      toast.success('Entrance check-in link copied to clipboard.');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Unable to copy link in this browser context.');
    }
  };

  // Renders a crisp, printable clinic entrance QR standee poster to PNG via direct Blob download
  const handleDownloadStandeePoster = async () => {
    if (!kiosk || !qrDataUrl) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 900;
      canvas.height = 1200;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Background
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Top Teal Accent Header Band
      ctx.fillStyle = '#0F766E';
      ctx.fillRect(0, 0, canvas.width, 190);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(kiosk.organizationName, 450, 88);

      ctx.fillStyle = '#CCFBF1';
      ctx.font = '500 24px system-ui, -apple-system, sans-serif';
      ctx.fillText(kiosk.entranceLabel, 450, 138);

      // Headline
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 36px system-ui, -apple-system, sans-serif';
      ctx.fillText('Contactless Patient Self-Check-In', 450, 278);

      ctx.fillStyle = '#475569';
      ctx.font = '400 22px system-ui, -apple-system, sans-serif';
      ctx.fillText('Point your phone camera at the QR code below', 450, 326);

      // QR Frame
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 3;
      ctx.strokeRect(210, 370, 480, 480);

      const img = new Image();
      img.src = qrDataUrl;
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('QR image load failed'));
      });
      ctx.drawImage(img, 240, 400, 420, 420);

      // 3-step instructions
      ctx.fillStyle = '#0F172A';
      ctx.font = '600 22px system-ui, -apple-system, sans-serif';
      ctx.fillText('1. Scan QR   ·   2. Verify Mobile / Token   ·   3. Take a Seat', 450, 920);

      ctx.fillStyle = '#64748B';
      ctx.font = '400 18px system-ui, -apple-system, sans-serif';
      ctx.fillText('Reception is notified automatically when your check-in completes.', 450, 968);

      ctx.fillStyle = '#94A3B8';
      ctx.font = '400 15px monospace';
      ctx.fillText(`Branch: ${kiosk.branchName} · Kiosk ID: ${kiosk.kioskCode.slice(0, 10).toUpperCase()}`, 450, 1130);

      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `clinic-entrance-qr-${kiosk.branchName.toLowerCase().replace(/\s+/g, '-')}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast.success('Entrance QR standee poster downloaded.');
      }, 'image/png');
    } catch {
      toast.error('Unable to generate entrance QR poster.');
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {t('navSelfCheckin')}
            </h1>
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-500 dark:text-slate-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  streamConnected ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
                aria-hidden="true"
              />
              <span>{streamConnected ? 'Reception Alerts Live' : 'Connecting'}</span>
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Clinic entrance QR code standee, privacy-safe appointment verification, and instant reception desk arrival alerts.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isFetching}
            onClick={() => refetch()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {hasDoctors && (
            <button
              type="button"
              onClick={() => setSubTab('kiosk')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ScanLine className="h-3.5 w-3.5" />
              <span>Open Patient QR Kiosk</span>
            </button>
          )}
        </div>
      </div>

      {/* Cross-Industry Helper if non-clinic workspace with no doctors */}
      {!isLoading && !hasDoctors ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <div className="flex items-start gap-3">
            <Stethoscope className="h-6 w-6 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Clinic OPD Required for Patient Self-Check-In
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                This workspace is currently set to a{' '}
                <span className="font-semibold capitalize">{data?.tenantIndustry ?? 'non-clinic'}</span>{' '}
                organization without active clinic doctors or scheduled appointments. Switch to your Clinic workspace or initialize sample OPD doctors here.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {clinicMembership && clinicMembership.tenantId !== activeTenantId && (
              <button
                type="button"
                onClick={() => setActiveTenantId(clinicMembership.tenantId)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Building2 className="h-3.5 w-3.5" />
                <span>Switch to {clinicMembership.organizationName}</span>
              </button>
            )}
            <button
              type="button"
              disabled={bootstrapMutation.isPending}
              onClick={() => bootstrapMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              <span>
                {bootstrapMutation.isPending
                  ? 'Initializing OPD...'
                  : 'Initialize OPD Doctors & Appointments Here'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 4-Card KPI Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                QR Self-Check-Ins (24h)
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                {metrics?.totalCheckinsToday ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {metrics?.acknowledgedCount ?? 0} acknowledged by reception
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Pending Reception Alerts
              </div>
              <div
                className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
                  (metrics?.pendingAckCount ?? 0) > 0
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {metrics?.pendingAckCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Awaiting front-desk acknowledgement
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Self-Check-In Adoption
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {metrics?.qrAdoptionPct ?? 0}%
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Share of active clinic visits via QR
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Front-Desk Time Saved
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {metrics?.estimatedDeskMinutesSaved ?? 0} min
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                ~3.5 min manual intake saved per arrival
              </div>
            </div>
          </section>

          {/* Sub-Navigation Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSubTab('standee')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === 'standee'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                <span>Entrance QR &amp; Reception Alerts</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('kiosk')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === 'kiosk'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ScanLine className="h-3.5 w-3.5" />
                <span>QR Scanner &amp; Patient Kiosk</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('settings')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === 'settings'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>Kiosk Settings &amp; Log</span>
              </button>
            </div>

            {kiosk && (
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {kiosk.entranceLabel} ·{' '}
                <span
                  className={
                    kiosk.isActive
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-amber-700 dark:text-amber-400 font-semibold'
                  }
                >
                  {kiosk.isActive ? 'Kiosk Active' : 'Kiosk Paused'}
                </span>
              </div>
            )}
          </div>

          {error ? (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-6 text-xs text-red-700 dark:text-red-400">
              Unable to load Patient Self-Check-in module. Please refresh.
            </div>
          ) : subTab === 'standee' ? (
            /* TAB 1: ENTRANCE QR STANDEE + LIVE RECEPTION ARRIVAL FEED */
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Left 5 cols: Scannable Clinic Entrance QR Poster */}
              <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-5">
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                        Clinic Entrance QR Standee
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Print and display at clinic reception entrance for instant mobile check-in.
                      </p>
                    </div>
                    {kiosk && (
                      <button
                        type="button"
                        disabled={updateKioskMutation.isPending}
                        onClick={() => updateKioskMutation.mutate({ isActive: !kiosk.isActive })}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {kiosk.isActive ? (
                          <>
                            <PauseCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <PlayCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>Activate</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {/* Real ISO QR Code Canvas/Image */}
                  <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-6">
                    {qrDataUrl ? (
                      <div className="rounded-lg bg-white p-3 border border-slate-200">
                        <img
                          src={qrDataUrl}
                          alt={`Clinic entrance self check-in QR code for ${kiosk?.organizationName ?? 'clinic'}`}
                          className="w-48 h-48 block"
                        />
                      </div>
                    ) : (
                      <div className="w-52 h-52 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
                    )}

                    <div className="mt-3 text-center space-y-0.5">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        {kiosk?.organizationName}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {kiosk?.entranceLabel}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Standee Controls */}
                <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!qrDataUrl}
                      onClick={handleDownloadStandeePoster}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-40 px-3 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download Poster</span>
                    </button>

                    <button
                      type="button"
                      disabled={!checkinUrl}
                      onClick={handleCopyLink}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>Copied Link</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy QR URL</span>
                        </>
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={rotateQrMutation.isPending}
                    onClick={() => rotateQrMutation.mutate()}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    <RotateCw className={`h-3 w-3 ${rotateQrMutation.isPending ? 'animate-spin' : ''}`} />
                    <span>
                      {rotateQrMutation.isPending
                        ? 'Rotating QR Token...'
                        : 'Rotate Entrance QR Security Code'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Right 7 cols: Real-Time Reception Desk Arrival Feed */}
              <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BellRing className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                    <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                      Live Reception Arrival Notifications ({recentCheckins.length})
                    </h2>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Patients verified via entrance QR
                  </span>
                </div>

                {recentCheckins.length === 0 ? (
                  <div className="p-10 flex-1 flex flex-col items-center justify-center text-center space-y-3">
                    <QrCode className="h-7 w-7 text-slate-400" />
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      No QR self-check-ins yet
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                      When patients scan the entrance QR code and verify their appointment, real-time arrival alerts appear here and auto-enqueue in the Clinic Queue.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSubTab('kiosk')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      <ScanLine className="h-3.5 w-3.5" />
                      <span>Test Patient Self-Check-In Now</span>
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 flex-1 overflow-y-auto max-h-[500px]">
                    {recentCheckins.map((item) => {
                      const isPending = item.receptionStatus === 'pending_ack';
                      return (
                        <div
                          key={item.id}
                          className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                            isPending ? 'bg-amber-50/40 dark:bg-amber-950/20' : ''
                          }`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-bold text-teal-700 dark:text-teal-400">
                                #{item.tokenNo}
                              </span>
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {item.patientName}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                · {item.patientUhid}
                              </span>
                            </div>

                            <div className="text-xs text-slate-600 dark:text-slate-300">
                              {item.doctorName} ({item.doctorSpecialization})
                            </div>

                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              Arrived {formatClock(item.checkedInAt)} ({formatRelativeMin(item.checkedInAt)}) ·{' '}
                              {item.verificationMethod.replace('_qr', '').toUpperCase()} QR Verified
                            </div>

                            {item.arrivalNote && (
                              <div className="text-xs text-amber-800 dark:text-amber-300 font-medium">
                                Patient Note: {item.arrivalNote}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {isPending ? (
                              <button
                                type="button"
                                disabled={acknowledgeMutation.isPending}
                                onClick={() =>
                                  acknowledgeMutation.mutate({
                                    id: item.id,
                                    receptionStatus: 'acknowledged',
                                  })
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Acknowledge</span>
                              </button>
                            ) : (
                              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                Acknowledged · {item.acknowledgedAt ? formatClock(item.acknowledgedAt) : ''}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          ) : subTab === 'kiosk' ? (
            /* TAB 2: INTERACTIVE PATIENT QR SCANNER & KIOSK PORTAL */
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7">
                <PatientCheckinPortal
                  initialKioskCode={kiosk?.kioskCode ?? ''}
                  prefillLookup={prefillLookup}
                  onCheckinCompleted={() => {
                    invalidateAll();
                  }}
                />
              </div>

              {/* Right 5 cols: Scheduled Patients Quick-Fill Helper for Reception / Testing */}
              <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Scheduled Appointments Ready for Check-In ({scheduledReady.length})
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Click any upcoming booking below to prefill the patient kiosk verification form and test the live reception alert.
                  </p>
                </div>

                {scheduledReady.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
                    No un-checked-in scheduled appointments found in the current window. Book a slot in the Appointment Calendar or issue a scheduled token in Clinic Queue to test.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[460px] overflow-y-auto">
                    {scheduledReady.map((appt) => {
                      const digits = appt.patientPhone.replace(/\D/g, '');
                      const last4 = digits.slice(-4);
                      return (
                        <div
                          key={appt.id}
                          className="p-4 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {appt.patientName}{' '}
                              <span className="font-mono text-teal-700 dark:text-teal-400">
                                · #{appt.tokenNo}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                              {appt.patientPhone} · {appt.patientUhid}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {appt.doctorName} · {formatClock(appt.scheduledAt)}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setPrefillLookup({
                                lookupType: 'phone',
                                lookupValue: appt.patientPhone,
                                phoneLast4: last4,
                              })
                            }
                            className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Load in Kiosk
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          ) : (
            /* TAB 3: KIOSK SETTINGS & CHECK-IN AUDIT LOG */
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  updateKioskMutation.mutate({
                    entranceLabel,
                    welcomeMessage,
                    requirePhoneLast4,
                    autoAddToQueue,
                  });
                }}
                className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
              >
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Entrance Kiosk Configuration
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Customize patient entrance instructions and verification security guards.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Entrance / Standee Label
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={entranceLabel}
                    onChange={(e) => setEntranceLabel(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Patient Welcome Message
                  </label>
                  <textarea
                    rows={3}
                    required
                    minLength={4}
                    value={welcomeMessage}
                    onChange={(e) => setWelcomeMessage(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requirePhoneLast4}
                    onChange={(e) => setRequirePhoneLast4(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>
                    <strong className="font-semibold text-slate-900 dark:text-white block">
                      Require Phone Last 4 Digits for Token / UHID Lookups
                    </strong>
                    Prevents unauthorized viewing of another patient’s masked booking by guessing sequential token numbers.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAddToQueue}
                    onChange={(e) => setAutoAddToQueue(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>
                    <strong className="font-semibold text-slate-900 dark:text-white block">
                      Auto-Transition Verified Patients into Live OPD Queue
                    </strong>
                    Automatically updates appointment status from Scheduled to Checked In upon QR confirmation.
                  </span>
                </label>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={updateKioskMutation.isPending}
                    className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    {updateKioskMutation.isPending ? 'Saving Settings...' : 'Save Kiosk Configuration'}
                  </button>
                </div>
              </form>

              <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Self-Check-In Arrival Ledger ({recentCheckins.length})
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-4">Token</th>
                        <th className="py-2.5 px-3">Patient</th>
                        <th className="py-2.5 px-3">Doctor</th>
                        <th className="py-2.5 px-3">Checked In</th>
                        <th className="py-2.5 px-4 text-right">Reception Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {recentCheckins.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 px-4 text-center text-slate-500 dark:text-slate-400">
                            No self-check-in records logged yet.
                          </td>
                        </tr>
                      ) : (
                        recentCheckins.map((row) => (
                          <tr key={row.id}>
                            <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-white">
                              #{row.tokenNo}
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-medium text-slate-900 dark:text-white">
                                {row.patientName}
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                {row.patientUhid}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-slate-700 dark:text-slate-300">
                              {row.doctorName}
                            </td>
                            <td className="py-3 px-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {formatClock(row.checkedInAt)}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <span
                                className={
                                  row.receptionStatus === 'pending_ack'
                                    ? 'font-semibold text-amber-700 dark:text-amber-400'
                                    : 'font-medium text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {row.receptionStatus === 'pending_ack'
                                  ? 'Pending Ack'
                                  : 'Acknowledged'}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
