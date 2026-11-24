import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Stethoscope,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';
import { auth } from '../../lib/firebase';
import { ClinicFlowAnalyticsDashboard } from './ClinicFlowAnalyticsDashboard';

type AppointmentStatus =
  | 'scheduled'
  | 'checked_in'
  | 'in_consultation'
  | 'completed'
  | 'cancelled';

interface QueueItem {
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
  chiefComplaint: string | null;
  queuePosition: number | null;
  liveEstimatedWaitMin: number;
  elapsedWaitMin: number;
  isNextInLineForDoctor: boolean;
  isGlobalNextInLine: boolean;
  isLongWait: boolean;
}

interface DoctorSummary {
  id: string;
  branchId: string;
  fullName: string;
  specialization: string;
  registrationNo: string;
  consultationFee: number;
  avgConsultMin: number;
  isAvailable: boolean;
  nowServing: QueueItem | null;
  nextInLine: QueueItem | null;
  waitingCount: number;
  scheduledCount: number;
  completedCount: number;
  estimatedClearMin: number;
}

interface PatientDirectoryItem {
  id: string;
  uhid: string;
  fullName: string;
  phone: string;
  gender: string;
  bloodGroup: string | null;
  isSynthetic: boolean;
}

interface ClinicQueueResponse {
  serverTime: string;
  tenantIndustry: string;
  branches: Array<{ id: string; name: string; code: string }>;
  doctors: DoctorSummary[];
  patients: PatientDirectoryItem[];
  globalNextInLine: QueueItem | null;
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
  queue: QueueItem[];
}

const STATUS_DISPLAY: Record<AppointmentStatus, { label: string; color: string }> = {
  in_consultation: {
    label: 'In Consultation',
    color: 'text-teal-700 dark:text-teal-400 font-semibold',
  },
  checked_in: {
    label: 'Waiting (Checked In)',
    color: 'text-amber-700 dark:text-amber-400 font-semibold',
  },
  scheduled: {
    label: 'Booked / Scheduled',
    color: 'text-slate-600 dark:text-slate-300 font-medium',
  },
  completed: {
    label: 'Completed',
    color: 'text-emerald-700 dark:text-emerald-400 font-medium',
  },
  cancelled: {
    label: 'Cancelled',
    color: 'text-slate-400 dark:text-slate-500 line-through',
  },
};

function formatWaitMinutes(min: number): string {
  if (min <= 0) return 'Now';
  if (min < 60) return `${min} min`;
  const hrs = Math.floor(min / 60);
  const rem = min % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function formatClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const ClinicQueueModule: React.FC = () => {
  const { activeTenantId, memberships, setActiveTenantId } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();

  const [activeView, setActiveView] = useState<'live' | 'analytics'>('live');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'active' | 'checked_in' | 'in_consultation' | 'scheduled' | 'completed' | 'all'
  >('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [streamConnected, setStreamConnected] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  // Issue Token Modal State
  const [issueOpen, setIssueOpen] = useState(false);
  const [patientMode, setPatientMode] = useState<'existing' | 'new'>('existing');
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [newPatientName, setNewPatientName] = useState('');
  const [newPatientPhone, setNewPatientPhone] = useState('');
  const [newPatientGender, setNewPatientGender] = useState<'male' | 'female' | 'other'>('female');
  const [newPatientBloodGroup, setNewPatientBloodGroup] = useState('');
  const [issueDoctorId, setIssueDoctorId] = useState('');
  const [issueType, setIssueType] = useState<'walk_in' | 'booked'>('walk_in');
  const [issueInitialStatus, setIssueInitialStatus] = useState<'checked_in' | 'scheduled'>('checked_in');
  const [issueComplaint, setIssueComplaint] = useState('');

  const clinicMembership = useMemo(
    () => memberships.find((m) => m.industry === 'clinic'),
    [memberships]
  );

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['clinic-queue', activeTenantId, doctorFilter, statusFilter, searchQuery],
    queryFn: () => {
      const params = new URLSearchParams();
      if (doctorFilter) params.set('doctorId', doctorFilter);
      if (statusFilter) params.set('status', statusFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      return apiRequest<ClinicQueueResponse>(`/api/clinic/queue?${params.toString()}`, {
        tenantId: activeTenantId,
      });
    },
    enabled: Boolean(activeTenantId),
    refetchInterval: 30_000, // Lightweight fallback sync for elapsed wait minutes
  });

  // Real-time authenticated Server-Sent Events (SSE) subscription for multi-receptionist sync
  useEffect(() => {
    if (!activeTenantId) return;

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let abortController: AbortController | null = null;

    const connectStream = async () => {
      if (cancelled) return;
      abortController = new AbortController();
      try {
        const currentUser = auth.currentUser;
        if (!currentUser) return;
        const token = await currentUser.getIdToken();

        const response = await fetch('/api/clinic/queue/stream', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Tenant-Id': activeTenantId,
            Accept: 'text/event-stream',
          },
          signal: abortController.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error(`Stream unavailable (${response.status})`);
        }

        setStreamConnected(true);
        setLastSyncedAt(new Date().toISOString());

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            if (block.includes('event: queue_updated')) {
              setLastSyncedAt(new Date().toISOString());
              queryClient.invalidateQueries({ queryKey: ['clinic-queue', activeTenantId] });
              queryClient.invalidateQueries({ queryKey: ['clinic-queue-analytics', activeTenantId] });
            }
          }
        }
      } catch {
        // Reconnect cleanly unless unmounted
      } finally {
        if (!cancelled) {
          setStreamConnected(false);
          reconnectTimer = setTimeout(connectStream, 4000);
        }
      }
    };

    connectStream();

    return () => {
      cancelled = true;
      setStreamConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      abortController?.abort();
    };
  }, [activeTenantId, queryClient]);

  useEffect(() => {
    if (data?.serverTime) {
      setLastSyncedAt(data.serverTime);
    }
  }, [data?.serverTime]);

  const doctorsList = data?.doctors ?? [];
  const patientsList = data?.patients ?? [];
  const queueItems = data?.queue ?? [];
  const globalNext = data?.globalNextInLine ?? null;
  const kpis = data?.kpis;

  const invalidateQueue = () => {
    queryClient.invalidateQueries({ queryKey: ['clinic-queue', activeTenantId] });
    queryClient.invalidateQueries({ queryKey: ['clinic-queue-analytics', activeTenantId] });
  };

  const issueTokenMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ appointment: { tokenNo: number } }>('/api/clinic/queue/tokens', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          doctorId: issueDoctorId || doctorsList[0]?.id,
          appointmentType: issueType,
          initialStatus: issueInitialStatus,
          chiefComplaint: issueComplaint,
          ...(patientMode === 'existing'
            ? { patientId: selectedPatientId }
            : {
                newPatient: {
                  fullName: newPatientName,
                  phone: newPatientPhone,
                  gender: newPatientGender,
                  bloodGroup: newPatientBloodGroup.trim() || undefined,
                },
              }),
        },
      }),
    onSuccess: (res) => {
      toast.success(`Issued Token #${res.appointment.tokenNo} to clinic queue.`);
      setIssueOpen(false);
      setIssueComplaint('');
      setNewPatientName('');
      setNewPatientPhone('');
      setNewPatientBloodGroup('');
      invalidateQueue();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to issue token.');
    },
  });

  const statusMutation = useMutation({
    mutationFn: (payload: { id: string; status: AppointmentStatus; tokenNo: number }) =>
      apiRequest(`/api/clinic/queue/tokens/${payload.id}/status`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: {
          status: payload.status,
          autoCompleteCurrent: true,
        },
      }),
    onSuccess: (_res, vars) => {
      const label = STATUS_DISPLAY[vars.status]?.label ?? vars.status;
      toast.success(`Token #${vars.tokenNo} updated to ${label}.`);
      invalidateQueue();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to update patient status.');
    },
  });

  const callNextMutation = useMutation({
    mutationFn: (payload: { doctorId: string; doctorName: string }) =>
      apiRequest<{ called: { tokenNo: number } }>(
        `/api/clinic/queue/doctors/${payload.doctorId}/call-next`,
        {
          method: 'POST',
          tenantId: activeTenantId,
        }
      ),
    onSuccess: (res, vars) => {
      toast.success(`Called Token #${res.called.tokenNo} into ${vars.doctorName}'s room.`);
      invalidateQueue();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to call next patient.');
    },
  });

  const toggleDoctorMutation = useMutation({
    mutationFn: (payload: { doctorId: string; isAvailable: boolean; doctorName: string }) =>
      apiRequest(`/api/clinic/queue/doctors/${payload.doctorId}/availability`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: { isAvailable: payload.isAvailable },
      }),
    onSuccess: (_res, vars) => {
      toast.success(
        `${vars.doctorName} marked ${vars.isAvailable ? 'Available for OPD' : 'On Break'}.`
      );
      invalidateQueue();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to update doctor availability.');
    },
  });

  const bootstrapMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/clinic/queue/bootstrap-demo', {
        method: 'POST',
        tenantId: activeTenantId,
      }),
    onSuccess: () => {
      toast.success('Initialized OPD doctors and sample clinic queue.');
      invalidateQueue();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to initialize clinic OPD.');
    },
  });

  const openIssueModal = (preselectDoctorId?: string) => {
    setIssueDoctorId(preselectDoctorId || doctorFilter || doctorsList[0]?.id || '');
    if (patientsList.length > 0 && !selectedPatientId) {
      setSelectedPatientId(patientsList[0].id);
      setPatientMode('existing');
    } else if (patientsList.length === 0) {
      setPatientMode('new');
    }
    setIssueOpen(true);
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {t('navClinicQueue')}
            </h1>
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-500 dark:text-slate-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  streamConnected ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
                aria-hidden="true"
              />
              <span>{streamConnected ? 'Live Stream' : 'Syncing'}</span>
              {lastSyncedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatClockTime(lastSyncedAt)}</span>
                </>
              )}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Real-time OPD token board, dynamic patient wait-time estimates, doctor consultation rooms, and receptionist next-in-line dispatch.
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

          {doctorsList.length > 0 && (
            <button
              type="button"
              onClick={() => openIssueModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Issue Token</span>
            </button>
          )}
        </div>
      </div>

      {/* Helpful Cross-Industry Switcher if opened inside a Grocery Tenant with no OPD doctors */}
      {!isLoading && doctorsList.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <div className="flex items-start gap-3">
            <Stethoscope className="h-6 w-6 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                No OPD Doctors Configured for This Organization
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                This workspace is currently set to a{' '}
                <span className="font-semibold capitalize">{data?.tenantIndustry ?? 'non-clinic'}</span>{' '}
                organization with no active clinic consultation rooms yet. Switch to your Clinic workspace or initialize OPD doctors and a sample queue here.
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
                  : 'Initialize OPD Doctors & Sample Queue Here'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Module View Switcher: Live Reception Queue vs Daily Patient Flow Trends */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setActiveView('live')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'live'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Live Queue Board</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveView('analytics')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeView === 'analytics'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                <span>Patient Flow Trends</span>
              </button>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400">
              {activeView === 'live'
                ? 'Active token dispatch, OPD consultation rooms & lobby wait estimates'
                : 'Peak arrival hours, daily patient flow volume & average wait-time trends'}
            </div>
          </div>

          {activeView === 'analytics' ? (
            <ClinicFlowAnalyticsDashboard onIssueToken={() => openIssueModal()} />
          ) : (
            <>
              {/* Focal Anchor: Next-in-Line Receptionist Indicator + Doctor OPD Rooms */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left 5 cols: Next-in-Line Spotlight */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-5">
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-teal-700 dark:text-teal-400">
                    Next-in-Line Indicator
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Reception Desk Priority
                  </span>
                </div>

                {isLoading ? (
                  <div className="h-28 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
                ) : globalNext ? (
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between gap-4">
                      <div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Next Token to Call
                        </div>
                        <div className="font-mono text-4xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">
                          #{globalNext.tokenNo}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Est. Wait
                        </div>
                        <div
                          className={`font-mono text-xl font-semibold tabular-nums ${
                            globalNext.liveEstimatedWaitMin === 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : globalNext.isLongWait
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {formatWaitMinutes(globalNext.liveEstimatedWaitMin)}
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {globalNext.patientName}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {globalNext.patientUhid} · {globalNext.appointmentType === 'walk_in' ? 'Walk-In' : 'Booked'} · Waiting {globalNext.elapsedWaitMin}m
                      </div>
                      <div className="text-xs text-slate-700 dark:text-slate-300">
                        {globalNext.doctorName} ({globalNext.doctorSpecialization})
                      </div>
                      {globalNext.chiefComplaint && (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Reason: {globalNext.chiefComplaint}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="py-6 text-center space-y-2">
                    <CheckCircle2 className="h-7 w-7 text-emerald-600 dark:text-emerald-400 mx-auto" />
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      Lobby Queue Clear
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No checked-in or scheduled patients are currently waiting. Issue a new token when a patient arrives.
                    </p>
                  </div>
                )}
              </div>

              {globalNext && (
                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                  {globalNext.status === 'scheduled' ? (
                    <button
                      type="button"
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate({
                          id: globalNext.id,
                          status: 'checked_in',
                          tokenNo: globalNext.tokenNo,
                        })
                      }
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Check In Token #{globalNext.tokenNo}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate({
                          id: globalNext.id,
                          status: 'in_consultation',
                          tokenNo: globalNext.tokenNo,
                        })
                      }
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                      <span>Call Token #{globalNext.tokenNo} Into Room</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Right 7 cols: Doctor OPD Consultation Rooms */}
            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Doctor Consultation Rooms ({kpis?.availableDoctorsCount ?? 0}/{kpis?.totalDoctorsCount ?? 0} Available)
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Now Serving & Per-Room Next-in-Line
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 flex-1">
                {doctorsList.map((doc) => (
                  <div
                    key={doc.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {doc.fullName}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          · {doc.specialization}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            doc.isAvailable
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          · {doc.isAvailable ? 'Available' : 'On Break'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        <span>
                          Now Serving:{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {doc.nowServing
                              ? `#${doc.nowServing.tokenNo} (${doc.nowServing.patientName.split(' (')[0]})`
                              : 'Room Open'}
                          </strong>
                        </span>
                        <span>
                          Next:{' '}
                          <strong className="text-teal-700 dark:text-teal-400">
                            {doc.nextInLine ? `#${doc.nextInLine.tokenNo}` : 'None'}
                          </strong>
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {doc.waitingCount} waiting · ~{doc.avgConsultMin}m/consult
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={toggleDoctorMutation.isPending}
                        onClick={() =>
                          toggleDoctorMutation.mutate({
                            doctorId: doc.id,
                            isAvailable: !doc.isAvailable,
                            doctorName: doc.fullName,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                        title={doc.isAvailable ? 'Mark doctor on break' : 'Resume OPD room'}
                      >
                        {doc.isAvailable ? (
                          <>
                            <PauseCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <PlayCircle className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>Resume</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={!doc.nextInLine || doc.nextInLine.status !== 'checked_in' || callNextMutation.isPending}
                        onClick={() =>
                          callNextMutation.mutate({ doctorId: doc.id, doctorName: doc.fullName })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <ArrowRight className="h-3.5 w-3.5" />
                        <span>Call Next</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* 4-Card Queue KPI Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                In Consultation
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                {kpis?.inConsultationCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Across {kpis?.availableDoctorsCount ?? 0} active OPD rooms
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Waiting in Lobby
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {kpis?.waitingCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                +{kpis?.scheduledCount ?? 0} booked awaiting check-in
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Est. Avg Wait Time
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {formatWaitMinutes(kpis?.avgWaitMin ?? 0)}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Longest wait: {formatWaitMinutes(kpis?.longestWaitMin ?? 0)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Completed Consults
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {kpis?.completedCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {kpis?.totalTokens ?? 0} total tokens issued
              </div>
            </div>
          </section>

          {/* Filter Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    { id: 'active', label: 'Active Queue' },
                    { id: 'checked_in', label: 'Waiting' },
                    { id: 'in_consultation', label: 'In Consult' },
                    { id: 'scheduled', label: 'Scheduled' },
                    { id: 'completed', label: 'Completed' },
                    { id: 'all', label: 'All' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFilter === tab.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <select
                value={doctorFilter}
                onChange={(e) => setDoctorFilter(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="">All Doctors</option>
                {doctorsList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.waitingCount} waiting)
                  </option>
                ))}
              </select>
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search token #, patient, UHID..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          {/* Live Patient Queue Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                Patient Token Queue ({queueItems.length})
              </h2>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Ordered by priority status and token sequence
              </span>
            </div>

            {error ? (
              <div className="p-6 text-xs text-red-700 dark:text-red-400">
                Unable to load patient queue. Please refresh.
              </div>
            ) : queueItems.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Clock className="h-6 w-6 text-slate-400 mx-auto" />
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  No tokens in this view
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Switch filters or issue a new walk-in or booked appointment token.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Token</th>
                      <th className="py-2.5 px-3">Patient & Reason</th>
                      <th className="py-2.5 px-3">Doctor & Room</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3">Real-Time Status</th>
                      <th className="py-2.5 px-3 text-right">Est. Wait / Elapsed</th>
                      <th className="py-2.5 px-4 text-right">Receptionist Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {queueItems.map((item) => {
                      const st = STATUS_DISPLAY[item.status] ?? STATUS_DISPLAY.scheduled;
                      return (
                        <tr
                          key={item.id}
                          className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 ${
                            item.isGlobalNextInLine
                              ? 'bg-teal-50/40 dark:bg-teal-950/30'
                              : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                            <div className="text-sm font-bold text-slate-900 dark:text-white">
                              #{item.tokenNo}
                            </div>
                            {item.isGlobalNextInLine ? (
                              <div className="text-[10px] font-sans font-semibold text-teal-700 dark:text-teal-400">
                                Next in Line
                              </div>
                            ) : item.isNextInLineForDoctor ? (
                              <div className="text-[10px] font-sans font-medium text-slate-500 dark:text-slate-400">
                                Next for Doctor
                              </div>
                            ) : item.queuePosition && item.queuePosition > 1 ? (
                              <div className="text-[10px] text-slate-400">
                                Pos #{item.queuePosition}
                              </div>
                            ) : null}
                          </td>

                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {item.patientName}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="font-mono">{item.patientUhid}</span>
                              {item.chiefComplaint ? ` · ${item.chiefComplaint}` : ''}
                            </div>
                          </td>

                          <td className="py-3 px-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {item.doctorName}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {item.doctorSpecialization}
                              {!item.doctorIsAvailable ? ' · On Break' : ''}
                            </div>
                          </td>

                          <td className="py-3 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {item.appointmentType === 'walk_in' ? 'Walk-In' : 'Booked'}
                          </td>

                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className={st.color}>{st.label}</div>
                            <div className="text-[10px] font-mono text-slate-400">
                              {formatClockTime(item.scheduledAt)}
                            </div>
                          </td>

                          <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {item.status === 'checked_in' || item.status === 'scheduled' ? (
                              <>
                                <div
                                  className={`font-semibold ${
                                    item.isLongWait
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-slate-900 dark:text-white'
                                  }`}
                                >
                                  ~{formatWaitMinutes(item.liveEstimatedWaitMin)}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                  Elapsed {item.elapsedWaitMin}m
                                </div>
                              </>
                            ) : item.status === 'in_consultation' ? (
                              <div className="text-teal-700 dark:text-teal-400 font-semibold">
                                In Room
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {item.status === 'scheduled' && (
                                <button
                                  type="button"
                                  disabled={statusMutation.isPending}
                                  onClick={() =>
                                    statusMutation.mutate({
                                      id: item.id,
                                      status: 'checked_in',
                                      tokenNo: item.tokenNo,
                                    })
                                  }
                                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  Check In
                                </button>
                              )}

                              {item.status === 'checked_in' && (
                                <button
                                  type="button"
                                  disabled={statusMutation.isPending}
                                  onClick={() =>
                                    statusMutation.mutate({
                                      id: item.id,
                                      status: 'in_consultation',
                                      tokenNo: item.tokenNo,
                                    })
                                  }
                                  className="rounded-md bg-teal-700 hover:bg-teal-800 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                >
                                  Call In
                                </button>
                              )}

                              {item.status === 'in_consultation' && (
                                <button
                                  type="button"
                                  disabled={statusMutation.isPending}
                                  onClick={() =>
                                    statusMutation.mutate({
                                      id: item.id,
                                      status: 'completed',
                                      tokenNo: item.tokenNo,
                                    })
                                  }
                                  className="rounded-md bg-emerald-700 hover:bg-emerald-800 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                >
                                  Complete
                                </button>
                              )}

                              {(item.status === 'scheduled' || item.status === 'checked_in') && (
                                <button
                                  type="button"
                                  disabled={statusMutation.isPending}
                                  onClick={() =>
                                    statusMutation.mutate({
                                      id: item.id,
                                      status: 'cancelled',
                                      tokenNo: item.tokenNo,
                                    })
                                  }
                                  className="rounded-md border border-slate-200 dark:border-slate-700 p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                  title="Cancel token"
                                  aria-label={`Cancel token ${item.tokenNo}`}
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Operational scheduling board only. Queue sequencing and wait-time projections do not constitute clinical triage; urgent or emergency cases must always be escalated directly to attending clinical staff.
              </p>
            </>
          )}
        </>
      )}

      {/* Issue Walk-In / Booked Token Modal */}
      {issueOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Issue Clinic Queue Token
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Assign a sequential OPD token and broadcast immediately to reception displays.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIssueOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                issueTokenMutation.mutate();
              }}
              className="p-6 space-y-4"
            >
              {/* Patient Mode Segmented Switch */}
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={patientsList.length === 0}
                  onClick={() => setPatientMode('existing')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer disabled:opacity-40 ${
                    patientMode === 'existing'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Existing Patient
                </button>
                <button
                  type="button"
                  onClick={() => setPatientMode('new')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                    patientMode === 'new'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Register New Patient
                </button>
              </div>

              {patientMode === 'existing' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Select Patient
                  </label>
                  <select
                    required
                    value={selectedPatientId}
                    onChange={(e) => setSelectedPatientId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {patientsList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.fullName} · {p.uhid} ({p.phone})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Patient Full Name
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={newPatientName}
                      onChange={(e) => setNewPatientName(e.target.value)}
                      placeholder="e.g., Karthik Venkatesh"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Phone Number
                    </label>
                    <input
                      type="text"
                      required
                      minLength={7}
                      value={newPatientPhone}
                      onChange={(e) => setNewPatientPhone(e.target.value)}
                      placeholder="+91 98400 12345"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Gender
                    </label>
                    <select
                      value={newPatientGender}
                      onChange={(e) => setNewPatientGender(e.target.value as typeof newPatientGender)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                    >
                      <option value="female">Female</option>
                      <option value="male">Male</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Assign Doctor
                  </label>
                  <select
                    required
                    value={issueDoctorId}
                    onChange={(e) => setIssueDoctorId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {doctorsList.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.fullName} — {d.specialization} ({d.waitingCount} waiting · ~{d.estimatedClearMin}m)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Visit Type
                  </label>
                  <select
                    value={issueType}
                    onChange={(e) => setIssueType(e.target.value as typeof issueType)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="walk_in">Walk-In</option>
                    <option value="booked">Booked Appointment</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Initial Queue Status
                  </label>
                  <select
                    value={issueInitialStatus}
                    onChange={(e) => setIssueInitialStatus(e.target.value as typeof issueInitialStatus)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="checked_in">Checked In (In Lobby Now)</option>
                    <option value="scheduled">Scheduled (Arriving Later)</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Visit Reason / Chief Complaint
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={issueComplaint}
                    onChange={(e) => setIssueComplaint(e.target.value)}
                    placeholder="e.g., Follow-up blood pressure review, fever check"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIssueOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={issueTokenMutation.isPending}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {issueTokenMutation.isPending ? 'Issuing Token...' : 'Issue Queue Token'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
