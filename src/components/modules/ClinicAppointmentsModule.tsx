import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  RefreshCw,
  ShieldBan,
  Stethoscope,
  Trash2,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { apiRequest } from '../../lib/api';

type AvailabilityBlockType = 'available' | 'break' | 'leave' | 'procedure';
type AppointmentStatus =
  | 'scheduled'
  | 'checked_in'
  | 'in_consultation'
  | 'completed'
  | 'cancelled';

interface ScheduleDoctor {
  id: string;
  branchId: string;
  fullName: string;
  specialization: string;
  registrationNo: string;
  consultationFee: number;
  avgConsultMin: number;
  isAvailable: boolean;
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

interface ScheduleAppointment {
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
  scheduledAt: string;
  durationMin: number;
  status: AppointmentStatus;
  chiefComplaint: string | null;
}

interface AvailabilityBlock {
  id: string;
  branchId: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialization: string;
  blockType: AvailabilityBlockType;
  title: string;
  startTime: string;
  endTime: string;
  slotDurationMin: number;
  notes: string | null;
}

interface ComputedTimeSlot {
  slotKey: string;
  startIso: string;
  endIso: string;
  startLabel: string;
  endLabel: string;
  displayTime: string;
  durationMin: number;
  state: 'available' | 'booked' | 'blocked' | 'off_shift';
  appointment: ScheduleAppointment | null;
  block: AvailabilityBlock | null;
}

interface DoctorDaySchedule {
  doctor: ScheduleDoctor;
  slotDurationMin: number;
  slots: ComputedTimeSlot[];
  openSlotCount: number;
  bookedSlotCount: number;
  blockedSlotCount: number;
  utilizationPct: number;
}

interface CalendarWeekDaySummary {
  dateKey: string;
  label: string;
  dayOfWeek: string;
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

interface ClinicCalendarResponse {
  serverTime: string;
  tenantIndustry: string;
  selectedDateKey: string;
  todayDateKey: string;
  tzOffsetMin: number;
  weekRange: {
    startDateKey: string;
    endDateKey: string;
  };
  branches: Array<{ id: string; name: string; code: string }>;
  doctors: ScheduleDoctor[];
  patients: PatientDirectoryItem[];
  daySchedules: DoctorDaySchedule[];
  weekDays: CalendarWeekDaySummary[];
  availabilityBlocks: AvailabilityBlock[];
  summary: {
    weekScheduledCount: number;
    weekCheckedInCount: number;
    selectedDayBookedCount: number;
    selectedDayOpenSlots: number;
    selectedDayUtilizationPct: number;
    shiftBlocksCount: number;
    unavailableBlocksCount: number;
    activeDoctorsCount: number;
    totalDoctorsCount: number;
  };
}

const STATUS_META: Record<AppointmentStatus, { label: string; textClass: string }> = {
  scheduled: { label: 'Scheduled', textClass: 'text-blue-700 dark:text-blue-400' },
  checked_in: { label: 'Checked In', textClass: 'text-amber-700 dark:text-amber-400' },
  in_consultation: { label: 'In Consult', textClass: 'text-teal-700 dark:text-teal-400' },
  completed: { label: 'Completed', textClass: 'text-emerald-700 dark:text-emerald-400' },
  cancelled: { label: 'Cancelled', textClass: 'text-slate-400 dark:text-slate-500 line-through' },
};

const BLOCK_TYPE_META: Record<
  AvailabilityBlockType,
  { label: string; defaultTitle: string; textClass: string }
> = {
  available: {
    label: 'OPD Shift (Available)',
    defaultTitle: 'OPD Consultation Shift',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
  break: {
    label: 'Break (Blocked)',
    defaultTitle: 'Lunch & Charting Break',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  leave: {
    label: 'Leave (Blocked)',
    defaultTitle: 'Doctor Out of Office / Leave',
    textClass: 'text-red-700 dark:text-red-400',
  },
  procedure: {
    label: 'Procedure / Rounds (Blocked)',
    defaultTitle: 'Diagnostic Procedure & Rounds',
    textClass: 'text-slate-700 dark:text-slate-300',
  },
};

function getTodayLocalDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

function formatReadableDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatTimeLocal(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function isoToLocalDateAndTime(iso: string): { dateKey: string; timeStr: string } {
  const dt = new Date(iso);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return { dateKey: `${y}-${m}-${d}`, timeStr: `${hh}:${mm}` };
}

function localDateTimeStringToIso(dateKey: string, timeStr: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const localDate = new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0);
  return localDate.toISOString();
}

export const ClinicAppointmentsModule: React.FC = () => {
  const { activeTenantId, memberships, setActiveTenantId } = useAuth();
  const { t } = useTheme();
  const queryClient = useQueryClient();

  const tzOffsetMin = useMemo(() => new Date().getTimezoneOffset(), []);

  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => getTodayLocalDateKey());
  const [activeView, setActiveView] = useState<'day' | 'week' | 'blocks'>('day');
  const [doctorFilter, setDoctorFilter] = useState<string>('');

  // Book Appointment Modal State
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [patientMode, setPatientMode] = useState<'existing' | 'new'>('existing');
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [newPatientName, setNewPatientName] = useState('');
  const [newPatientPhone, setNewPatientPhone] = useState('');
  const [newPatientGender, setNewPatientGender] = useState<'female' | 'male' | 'other'>('female');
  const [bookDoctorId, setBookDoctorId] = useState('');
  const [bookDateKey, setBookDateKey] = useState(() => getTodayLocalDateKey());
  const [bookTimeStr, setBookTimeStr] = useState('10:00');
  const [bookDurationMin, setBookDurationMin] = useState(15);
  const [bookType, setBookType] = useState<'booked' | 'walk_in'>('booked');
  const [bookStatus, setBookStatus] = useState<'scheduled' | 'checked_in'>('scheduled');
  const [bookComplaint, setBookComplaint] = useState('');

  // Inspect / Reschedule Appointment Modal State
  const [inspectedAppt, setInspectedAppt] = useState<ScheduleAppointment | null>(null);
  const [rescheduleDateKey, setRescheduleDateKey] = useState('');
  const [rescheduleTimeStr, setRescheduleTimeStr] = useState('');
  const [rescheduleDoctorId, setRescheduleDoctorId] = useState('');
  const [rescheduleDurationMin, setRescheduleDurationMin] = useState(15);

  // Add Availability Block Modal State
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [blockDoctorId, setBlockDoctorId] = useState('');
  const [blockType, setBlockType] = useState<AvailabilityBlockType>('break');
  const [blockTitle, setBlockTitle] = useState('Lunch & Charting Break');
  const [blockDateKey, setBlockDateKey] = useState(() => getTodayLocalDateKey());
  const [blockStartTime, setBlockStartTime] = useState('13:00');
  const [blockEndTime, setBlockEndTime] = useState('14:00');
  const [blockSlotMin, setBlockSlotMin] = useState(15);
  const [blockRepeatDays, setBlockRepeatDays] = useState(1);
  const [blockNotes, setBlockNotes] = useState('');

  const clinicMembership = useMemo(
    () => memberships.find((m) => m.industry === 'clinic'),
    [memberships]
  );

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['clinic-appointments-calendar', activeTenantId, selectedDateKey, doctorFilter, tzOffsetMin],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('date', selectedDateKey);
      params.set('tzOffsetMin', String(tzOffsetMin));
      if (doctorFilter) params.set('doctorId', doctorFilter);
      return apiRequest<ClinicCalendarResponse>(
        `/api/clinic/appointments/calendar?${params.toString()}`,
        { tenantId: activeTenantId }
      );
    },
    enabled: Boolean(activeTenantId),
  });

  const doctorsList = data?.doctors ?? [];
  const patientsList = data?.patients ?? [];
  const daySchedules = data?.daySchedules ?? [];
  const weekDays = data?.weekDays ?? [];
  const availabilityBlocks = data?.availabilityBlocks ?? [];
  const summary = data?.summary;

  const invalidateCalendar = () => {
    queryClient.invalidateQueries({ queryKey: ['clinic-appointments-calendar', activeTenantId] });
    queryClient.invalidateQueries({ queryKey: ['clinic-queue', activeTenantId] });
    queryClient.invalidateQueries({ queryKey: ['clinic-queue-analytics', activeTenantId] });
  };

  const bootstrapMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/clinic/queue/bootstrap-demo', {
        method: 'POST',
        tenantId: activeTenantId,
      }),
    onSuccess: () => {
      toast.success('Initialized OPD doctors and sample clinic schedule.');
      invalidateCalendar();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to initialize clinic OPD.');
    },
  });

  const bookAppointmentMutation = useMutation({
    mutationFn: () => {
      const scheduledAt = localDateTimeStringToIso(bookDateKey, bookTimeStr);
      return apiRequest<{ appointment: { tokenNo: number } }>('/api/clinic/appointments', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          doctorId: bookDoctorId || doctorsList[0]?.id,
          scheduledAt,
          durationMin: bookDurationMin,
          appointmentType: bookType,
          status: bookStatus,
          chiefComplaint: bookComplaint,
          ...(patientMode === 'existing'
            ? { patientId: selectedPatientId }
            : {
                newPatient: {
                  fullName: newPatientName,
                  phone: newPatientPhone,
                  gender: newPatientGender,
                },
              }),
        },
      });
    },
    onSuccess: (res) => {
      toast.success(`Appointment confirmed · Token #${res.appointment.tokenNo}.`);
      setBookModalOpen(false);
      setBookComplaint('');
      setNewPatientName('');
      setNewPatientPhone('');
      setSelectedDateKey(bookDateKey);
      invalidateCalendar();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to schedule appointment.');
    },
  });

  const updateAppointmentMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      doctorId?: string;
      scheduledAt?: string;
      durationMin?: number;
      status?: AppointmentStatus;
    }) =>
      apiRequest(`/api/clinic/appointments/${payload.id}`, {
        method: 'PATCH',
        tenantId: activeTenantId,
        body: {
          doctorId: payload.doctorId,
          scheduledAt: payload.scheduledAt,
          durationMin: payload.durationMin,
          status: payload.status,
        },
      }),
    onSuccess: () => {
      toast.success('Appointment updated.');
      setInspectedAppt(null);
      invalidateCalendar();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to update appointment.');
    },
  });

  const cancelAppointmentMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/clinic/appointments/${id}`, {
        method: 'DELETE',
        tenantId: activeTenantId,
      }),
    onSuccess: () => {
      toast.success('Appointment cancelled and slot released.');
      setInspectedAppt(null);
      invalidateCalendar();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to cancel appointment.');
    },
  });

  const createBlockMutation = useMutation({
    mutationFn: () => {
      const [startHour, startMinute] = blockStartTime.split(':').map(Number);
      const [endHour, endMinute] = blockEndTime.split(':').map(Number);
      return apiRequest<{ blocks: AvailabilityBlock[] }>('/api/clinic/appointments/blocks', {
        method: 'POST',
        tenantId: activeTenantId,
        body: {
          doctorId: blockDoctorId || doctorsList[0]?.id,
          blockType,
          title: blockTitle,
          dateKey: blockDateKey,
          startHour: startHour || 0,
          startMinute: startMinute || 0,
          endHour: endHour || 0,
          endMinute: endMinute || 0,
          tzOffsetMin,
          slotDurationMin: blockSlotMin,
          repeatDays: blockRepeatDays,
          notes: blockNotes.trim() || undefined,
        },
      });
    },
    onSuccess: (res) => {
      const count = res.blocks?.length ?? 1;
      toast.success(
        count > 1
          ? `Added ${count} availability blocks across consecutive days.`
          : 'Availability block saved to clinic calendar.'
      );
      setBlockModalOpen(false);
      setBlockNotes('');
      invalidateCalendar();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to save availability block.');
    },
  });

  const deleteBlockMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/clinic/appointments/blocks/${id}`, {
        method: 'DELETE',
        tenantId: activeTenantId,
      }),
    onSuccess: () => {
      toast.success('Availability block removed.');
      invalidateCalendar();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Unable to delete availability block.');
    },
  });

  const openBookModal = (opts?: {
    doctorId?: string;
    dateKey?: string;
    timeStr?: string;
    durationMin?: number;
  }) => {
    setBookDoctorId(opts?.doctorId || doctorFilter || doctorsList[0]?.id || '');
    setBookDateKey(opts?.dateKey || selectedDateKey);
    setBookTimeStr(opts?.timeStr || '10:00');
    setBookDurationMin(opts?.durationMin || 15);
    if (patientsList.length > 0) {
      setSelectedPatientId((prev) => prev || patientsList[0].id);
      setPatientMode('existing');
    } else {
      setPatientMode('new');
    }
    setBookModalOpen(true);
  };

  const openBlockModal = (opts?: {
    doctorId?: string;
    dateKey?: string;
    type?: AvailabilityBlockType;
  }) => {
    const resolvedType = opts?.type ?? 'break';
    setBlockDoctorId(opts?.doctorId || doctorFilter || doctorsList[0]?.id || '');
    setBlockDateKey(opts?.dateKey || selectedDateKey);
    setBlockType(resolvedType);
    setBlockTitle(BLOCK_TYPE_META[resolvedType].defaultTitle);
    if (resolvedType === 'available') {
      setBlockStartTime('09:00');
      setBlockEndTime('13:00');
    } else if (resolvedType === 'leave') {
      setBlockStartTime('09:00');
      setBlockEndTime('19:00');
    } else {
      setBlockStartTime('13:00');
      setBlockEndTime('14:00');
    }
    setBlockRepeatDays(1);
    setBlockModalOpen(true);
  };

  const openInspectModal = (appt: ScheduleAppointment) => {
    const { dateKey, timeStr } = isoToLocalDateAndTime(appt.scheduledAt);
    setInspectedAppt(appt);
    setRescheduleDateKey(dateKey);
    setRescheduleTimeStr(timeStr);
    setRescheduleDoctorId(appt.doctorId);
    setRescheduleDurationMin(appt.durationMin || 15);
  };

  const handleNavigateDate = (direction: -1 | 1) => {
    const step = activeView === 'week' ? 7 : 1;
    setSelectedDateKey((prev) => shiftDateKey(prev, direction * step));
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t('navClinicAppointments')}
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Schedule patient slots across OPD doctors, prevent double-bookings, and configure consultation shifts or unavailability blocks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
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
            <>
              <button
                type="button"
                onClick={() => openBlockModal()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CalendarClock className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                <span>Add Availability Block</span>
              </button>

              <button
                type="button"
                onClick={() => openBookModal()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Book Appointment</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Cross-Industry Switcher if opened inside a Grocery Tenant with no OPD doctors */}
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
                organization with no doctor schedules configured. Switch to your Clinic workspace or initialize sample OPD doctors and calendar slots here.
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
                  : 'Initialize OPD Doctors & Schedule Here'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 4-Card Schedule KPI Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Booked This Week
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {summary?.weekScheduledCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary?.weekCheckedInCount ?? 0} currently checked in / in room
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Open Slots ({formatReadableDate(selectedDateKey).split(',')[0]})
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                {summary?.selectedDayOpenSlots ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary?.selectedDayBookedCount ?? 0} booked · {summary?.selectedDayUtilizationPct ?? 0}% utilization
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Availability Blocks (Week)
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {summary?.shiftBlocksCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                OPD shifts · {summary?.unavailableBlocksCount ?? 0} break/leave/procedure blocks
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                OPD Doctors Covered
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                {summary?.activeDoctorsCount ?? 0}/{summary?.totalDoctorsCount ?? 0}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Active clinicians on calendar
              </div>
            </div>
          </section>

          {/* Calendar Navigation & View Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Date Stepper & Date Picker */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
                <button
                  type="button"
                  onClick={() => handleNavigateDate(-1)}
                  className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Previous date"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDateKey(getTodayLocalDateKey())}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 border-x border-slate-200 dark:border-slate-700 whitespace-nowrap cursor-pointer"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => handleNavigateDate(1)}
                  className="p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  aria-label="Next date"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <input
                type="date"
                value={selectedDateKey}
                onChange={(e) => {
                  if (e.target.value) setSelectedDateKey(e.target.value);
                }}
                aria-label="Select calendar date"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-200"
              />

              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                {formatReadableDate(selectedDateKey)}
              </span>
            </div>

            {/* View Switcher & Doctor Filter */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    { id: 'day', label: 'Day Slot Grid' },
                    { id: 'week', label: 'Week Calendar' },
                    { id: 'blocks', label: 'Availability Blocks' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveView(tab.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeView === tab.id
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
                aria-label="Filter calendar by doctor"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="">All OPD Doctors</option>
                {doctorsList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.specialization})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 7-Day Interactive Calendar Date Ribbon */}
          {weekDays.length > 0 && activeView !== 'week' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              {weekDays.map((wd) => (
                <button
                  key={wd.dateKey}
                  type="button"
                  onClick={() => setSelectedDateKey(wd.dateKey)}
                  className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                    wd.isSelected
                      ? 'border-teal-600 dark:border-teal-500 bg-teal-50/70 dark:bg-teal-950/40'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className={`font-semibold ${
                        wd.isSelected
                          ? 'text-teal-800 dark:text-teal-300'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {wd.dayOfWeek}
                    </span>
                    {wd.isToday && (
                      <span className="font-mono text-[10px] font-semibold text-teal-700 dark:text-teal-400">
                        Today
                      </span>
                    )}
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {wd.label}
                  </div>
                  <div className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {wd.appointmentCount} appts · {wd.blockedBlockCount} blocked
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Error / Loading / Main View Content */}
          {error ? (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-6 text-xs text-red-700 dark:text-red-400">
              Unable to load clinic appointment calendar. Please retry.
            </div>
          ) : isLoading ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="h-[440px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
                />
              ))}
            </div>
          ) : activeView === 'day' ? (
            /* VIEW 1: DAY SLOT GRID (Click any open slot to schedule immediately) */
            <section
              className={`grid grid-cols-1 ${
                daySchedules.length > 1 ? 'lg:grid-cols-2' : ''
              } gap-6 items-start`}
            >
              {daySchedules.map((sched) => (
                <div
                  key={sched.doctor.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                >
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        {sched.doctor.fullName}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {sched.doctor.specialization} · {sched.slotDurationMin}m slots · {sched.openSlotCount} open / {sched.bookedSlotCount} booked
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          openBlockModal({
                            doctorId: sched.doctor.id,
                            dateKey: selectedDateKey,
                            type: 'break',
                          })
                        }
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                      >
                        Block Time
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openBookModal({
                            doctorId: sched.doctor.id,
                            dateKey: selectedDateKey,
                            durationMin: sched.slotDurationMin,
                          })
                        }
                        className="rounded-md bg-teal-700 hover:bg-teal-800 px-2.5 py-1 text-[11px] font-semibold text-white whitespace-nowrap cursor-pointer"
                      >
                        + Book
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[540px] overflow-y-auto">
                    {sched.slots.map((slot) => {
                      if (slot.state === 'booked' && slot.appointment) {
                        const appt = slot.appointment;
                        const st = STATUS_META[appt.status] ?? STATUS_META.scheduled;
                        return (
                          <button
                            key={slot.slotKey}
                            type="button"
                            onClick={() => openInspectModal(appt)}
                            className="w-full px-5 py-3 text-left bg-teal-50/50 dark:bg-teal-950/25 hover:bg-teal-50 dark:hover:bg-teal-950/45 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                          >
                            <div className="flex items-center gap-4 min-w-0">
                              <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white w-16 shrink-0">
                                {slot.startLabel}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                  {appt.patientName}{' '}
                                  <span className="font-mono text-slate-500 dark:text-slate-400">
                                    · #{appt.tokenNo}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {appt.chiefComplaint || 'OPD Consultation'} · {appt.durationMin}m
                                </div>
                              </div>
                            </div>
                            <span className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${st.textClass}`}>
                              {st.label}
                            </span>
                          </button>
                        );
                      }

                      if (slot.state === 'blocked' && slot.block) {
                        const blk = slot.block;
                        const meta = BLOCK_TYPE_META[blk.blockType] ?? BLOCK_TYPE_META.break;
                        return (
                          <div
                            key={slot.slotKey}
                            className="px-5 py-2.5 bg-slate-50/90 dark:bg-slate-950/60 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-4 min-w-0">
                              <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500 w-16 shrink-0">
                                {slot.startLabel}
                              </span>
                              <div className="flex items-center gap-2 min-w-0">
                                <ShieldBan className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                                  {blk.title}
                                </span>
                                <span className={`text-[11px] font-medium whitespace-nowrap ${meta.textClass}`}>
                                  · {meta.label}
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={deleteBlockMutation.isPending}
                              onClick={() => deleteBlockMutation.mutate(blk.id)}
                              className="text-[11px] text-slate-400 hover:text-red-600 dark:hover:text-red-400 whitespace-nowrap shrink-0 cursor-pointer"
                              title="Remove unavailability block"
                            >
                              Unblock
                            </button>
                          </div>
                        );
                      }

                      if (slot.state === 'off_shift') {
                        return (
                          <div
                            key={slot.slotKey}
                            className="px-5 py-2 bg-slate-50/40 dark:bg-slate-950/30 flex items-center justify-between gap-3 text-slate-400 dark:text-slate-500"
                          >
                            <div className="flex items-center gap-4">
                              <span className="font-mono text-xs tabular-nums w-16 shrink-0">
                                {slot.startLabel}
                              </span>
                              <span className="text-[11px]">Off Shift · Outside configured OPD hours</span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                openBlockModal({
                                  doctorId: sched.doctor.id,
                                  dateKey: selectedDateKey,
                                  type: 'available',
                                })
                              }
                              className="text-[11px] text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 whitespace-nowrap cursor-pointer"
                            >
                              Add Shift
                            </button>
                          </div>
                        );
                      }

                      // Open & Bookable Slot
                      return (
                        <div
                          key={slot.slotKey}
                          className="px-5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-4">
                            <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 w-16 shrink-0">
                              {slot.startLabel}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              Open Slot · {slot.durationMin} min
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              openBookModal({
                                doctorId: sched.doctor.id,
                                dateKey: selectedDateKey,
                                timeStr: slot.startLabel,
                                durationMin: slot.durationMin,
                              })
                            }
                            className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Book Slot
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>
          ) : activeView === 'week' ? (
            /* VIEW 2: 7-DAY WEEK CALENDAR BOARD */
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Weekly Appointment Calendar ({data?.weekRange.startDateKey} to {data?.weekRange.endDateKey})
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any booking to check in or reschedule, or + Book on any day
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-7 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
                {weekDays.map((day) => {
                  const blockingList = day.blocks.filter((b) => b.blockType !== 'available');
                  return (
                    <div
                      key={day.dateKey}
                      className={`min-h-[380px] flex flex-col ${
                        day.isSelected ? 'bg-teal-50/20 dark:bg-teal-950/15' : ''
                      }`}
                    >
                      {/* Column Header */}
                      <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDateKey(day.dateKey);
                            setActiveView('day');
                          }}
                          className="text-left cursor-pointer"
                          title="Open day slot grid"
                        >
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {day.dayOfWeek}
                            {day.isToday ? ' · Today' : ''}
                          </div>
                          <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                            {day.label}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => openBookModal({ dateKey: day.dateKey })}
                          className="rounded-md border border-slate-200 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer"
                          title={`Book slot on ${day.label}`}
                          aria-label={`Book appointment on ${day.label}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* Day Appointments & Blocked Blocks */}
                      <div className="p-2.5 space-y-2 flex-1">
                        {day.appointments.map((appt) => {
                          const st = STATUS_META[appt.status] ?? STATUS_META.scheduled;
                          return (
                            <button
                              key={appt.id}
                              type="button"
                              onClick={() => openInspectModal(appt)}
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2 text-left hover:border-teal-500 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-1 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                                <span>{formatTimeLocal(appt.scheduledAt)}</span>
                                <span className={`font-sans font-semibold ${st.textClass}`}>
                                  {st.label}
                                </span>
                              </div>
                              <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-white truncate">
                                {appt.patientName.split(' (')[0]}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                {appt.doctorName} · #{appt.tokenNo}
                              </div>
                            </button>
                          );
                        })}

                        {blockingList.map((blk) => (
                          <div
                            key={blk.id}
                            className="rounded-lg border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/25 p-2 text-[11px]"
                          >
                            <div className="font-mono text-[10px] tabular-nums text-amber-800 dark:text-amber-300">
                              {formatTimeLocal(blk.startTime)} – {formatTimeLocal(blk.endTime)}
                            </div>
                            <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {blk.title}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                              {blk.doctorName}
                            </div>
                          </div>
                        ))}

                        {day.appointments.length === 0 && blockingList.length === 0 && (
                          <div className="py-8 text-center text-[11px] text-slate-400 dark:text-slate-500">
                            {day.shiftBlockCount > 0 ? 'Open shifts' : 'No schedule'}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : (
            /* VIEW 3: AVAILABILITY BLOCKS MANAGER TABLE */
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Doctor OPD Shifts &amp; Unavailability Blocks ({availabilityBlocks.length})
                  </h2>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Manage active consultation windows, breaks, leave days, and reserved procedure slots for the displayed week.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openBlockModal()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Block</span>
                </button>
              </div>

              {availabilityBlocks.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Calendar className="h-6 w-6 text-slate-400 mx-auto" />
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    No availability blocks configured for this week
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Add doctor OPD shifts or block breaks, leaves, and procedures to govern calendar slot availability.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-4">Date &amp; Time Window</th>
                        <th className="py-2.5 px-3">Doctor</th>
                        <th className="py-2.5 px-3">Block Type</th>
                        <th className="py-2.5 px-3">Title &amp; Notes</th>
                        <th className="py-2.5 px-3 text-right">Slot Step</th>
                        <th className="py-2.5 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {availabilityBlocks.map((blk) => {
                        const meta = BLOCK_TYPE_META[blk.blockType] ?? BLOCK_TYPE_META.available;
                        const dt = isoToLocalDateAndTime(blk.startTime);
                        return (
                          <tr
                            key={blk.id}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {formatReadableDate(dt.dateKey)}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {formatTimeLocal(blk.startTime)} – {formatTimeLocal(blk.endTime)}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-medium text-slate-900 dark:text-white">
                                {blk.doctorName}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {blk.doctorSpecialization}
                              </div>
                            </td>
                            <td className={`py-3 px-3 font-semibold whitespace-nowrap ${meta.textClass}`}>
                              {meta.label}
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-medium text-slate-900 dark:text-white">
                                {blk.title}
                              </div>
                              {blk.notes && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {blk.notes}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {blk.slotDurationMin}m
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                type="button"
                                disabled={deleteBlockMutation.isPending}
                                onClick={() => deleteBlockMutation.mutate(blk.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span>Delete</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* MODAL 1: BOOK APPOINTMENT SLOT */}
      {bookModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Book Clinic Appointment Slot
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Conflict-checked against doctor availability blocks and existing bookings.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBookModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close booking modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                bookAppointmentMutation.mutate();
              }}
              className="p-6 space-y-4"
            >
              {/* Patient Mode Switch */}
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
                    Patient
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
                      placeholder="e.g., Priya Ramanathan"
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
                      placeholder="+91 98400 22334"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Gender
                    </label>
                    <select
                      value={newPatientGender}
                      onChange={(e) =>
                        setNewPatientGender(e.target.value as 'female' | 'male' | 'other')
                      }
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
                    Attending Doctor
                  </label>
                  <select
                    required
                    value={bookDoctorId}
                    onChange={(e) => setBookDoctorId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {doctorsList.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.fullName} — {d.specialization}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Appointment Date
                  </label>
                  <input
                    type="date"
                    required
                    value={bookDateKey}
                    onChange={(e) => setBookDateKey(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Start Time
                  </label>
                  <input
                    type="time"
                    required
                    value={bookTimeStr}
                    onChange={(e) => setBookTimeStr(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Slot Duration
                  </label>
                  <select
                    value={bookDurationMin}
                    onChange={(e) => setBookDurationMin(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  >
                    <option value={15}>15 minutes</option>
                    <option value={20}>20 minutes</option>
                    <option value={30}>30 minutes</option>
                    <option value={45}>45 minutes</option>
                    <option value={60}>60 minutes</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Booking Mode
                  </label>
                  <select
                    value={bookType}
                    onChange={(e) => setBookType(e.target.value as 'booked' | 'walk_in')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="booked">Booked Appointment</option>
                    <option value="walk_in">Walk-In Slot</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Initial Status
                  </label>
                  <select
                    value={bookStatus}
                    onChange={(e) => setBookStatus(e.target.value as 'scheduled' | 'checked_in')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="scheduled">Scheduled (Upcoming)</option>
                    <option value="checked_in">Checked In (Add to Live Queue Now)</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Reason for Visit / Chief Complaint
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={bookComplaint}
                    onChange={(e) => setBookComplaint(e.target.value)}
                    placeholder="e.g., Diabetes follow-up, lab report consultation"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBookModalOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bookAppointmentMutation.isPending}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {bookAppointmentMutation.isPending ? 'Booking Slot...' : 'Confirm Booking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: INSPECT, CHECK-IN & RESCHEDULE APPOINTMENT */}
      {inspectedAppt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Appointment Token #{inspectedAppt.tokenNo}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {inspectedAppt.patientName} · {inspectedAppt.patientUhid} · {inspectedAppt.patientPhone}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedAppt(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close appointment details"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Current Summary & Quick Status Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {inspectedAppt.doctorName} ({inspectedAppt.doctorSpecialization})
                  </div>
                  <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatTimeLocal(inspectedAppt.scheduledAt)} · {inspectedAppt.durationMin}m ·{' '}
                    <span className={STATUS_META[inspectedAppt.status]?.textClass}>
                      {STATUS_META[inspectedAppt.status]?.label}
                    </span>
                  </div>
                  {inspectedAppt.chiefComplaint && (
                    <div className="text-slate-600 dark:text-slate-300">
                      Reason: {inspectedAppt.chiefComplaint}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {inspectedAppt.status === 'scheduled' && (
                    <button
                      type="button"
                      disabled={updateAppointmentMutation.isPending}
                      onClick={() =>
                        updateAppointmentMutation.mutate({
                          id: inspectedAppt.id,
                          status: 'checked_in',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Check In to Queue</span>
                    </button>
                  )}
                  {(inspectedAppt.status === 'checked_in' ||
                    inspectedAppt.status === 'in_consultation') && (
                    <button
                      type="button"
                      disabled={updateAppointmentMutation.isPending}
                      onClick={() =>
                        updateAppointmentMutation.mutate({
                          id: inspectedAppt.id,
                          status: 'completed',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Complete</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Reschedule Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  updateAppointmentMutation.mutate({
                    id: inspectedAppt.id,
                    doctorId: rescheduleDoctorId,
                    scheduledAt: localDateTimeStringToIso(rescheduleDateKey, rescheduleTimeStr),
                    durationMin: rescheduleDurationMin,
                  });
                }}
                className="space-y-3"
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
                  <span>Reschedule Slot</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Doctor
                    </label>
                    <select
                      value={rescheduleDoctorId}
                      onChange={(e) => setRescheduleDoctorId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                    >
                      {doctorsList.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.fullName} — {d.specialization}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      New Date
                    </label>
                    <input
                      type="date"
                      required
                      value={rescheduleDateKey}
                      onChange={(e) => setRescheduleDateKey(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      New Time
                    </label>
                    <input
                      type="time"
                      required
                      value={rescheduleTimeStr}
                      onChange={(e) => setRescheduleTimeStr(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Duration
                    </label>
                    <select
                      value={rescheduleDurationMin}
                      onChange={(e) => setRescheduleDurationMin(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    >
                      <option value={15}>15 min</option>
                      <option value={20}>20 min</option>
                      <option value={30}>30 min</option>
                      <option value={45}>45 min</option>
                      <option value={60}>60 min</option>
                    </select>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={cancelAppointmentMutation.isPending}
                    onClick={() => cancelAppointmentMutation.mutate(inspectedAppt.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/60 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Cancel Slot</span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setInspectedAppt(null)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      disabled={updateAppointmentMutation.isPending}
                      className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      {updateAppointmentMutation.isPending ? 'Saving...' : 'Save Reschedule'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: CREATE AVAILABILITY / UNAVAILABILITY BLOCK */}
      {blockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Add Doctor Availability Block
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Configure bookable OPD shift hours or block off breaks, leave, and procedures.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBlockModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close availability block modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createBlockMutation.mutate();
              }}
              className="p-6 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Doctor
                  </label>
                  <select
                    required
                    value={blockDoctorId}
                    onChange={(e) => setBlockDoctorId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {doctorsList.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.fullName} — {d.specialization}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Block Type
                  </label>
                  <select
                    value={blockType}
                    onChange={(e) => {
                      const next = e.target.value as AvailabilityBlockType;
                      setBlockType(next);
                      setBlockTitle(BLOCK_TYPE_META[next].defaultTitle);
                    }}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="available">OPD Shift (Bookable)</option>
                    <option value="break">Break (Blocked)</option>
                    <option value="leave">Leave / Out of Office (Blocked)</option>
                    <option value="procedure">Procedure / Ward Rounds (Blocked)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    required
                    value={blockDateKey}
                    onChange={(e) => setBlockDateKey(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Block Label / Title
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={blockTitle}
                    onChange={(e) => setBlockTitle(e.target.value)}
                    placeholder="e.g., Morning OPD Shift, Surgical Rounds"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Start Time
                  </label>
                  <input
                    type="time"
                    required
                    value={blockStartTime}
                    onChange={(e) => setBlockStartTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    End Time
                  </label>
                  <input
                    type="time"
                    required
                    value={blockEndTime}
                    onChange={(e) => setBlockEndTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Slot Interval
                  </label>
                  <select
                    value={blockSlotMin}
                    onChange={(e) => setBlockSlotMin(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  >
                    <option value={10}>10 min slots</option>
                    <option value={15}>15 min slots</option>
                    <option value={20}>20 min slots</option>
                    <option value={30}>30 min slots</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Repeat Across Days
                  </label>
                  <select
                    value={blockRepeatDays}
                    onChange={(e) => setBlockRepeatDays(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value={1}>Single Day Only</option>
                    <option value={3}>3 Consecutive Days</option>
                    <option value={5}>5 Days (Workweek)</option>
                    <option value={6}>6 Days (Mon–Sat)</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={blockNotes}
                    onChange={(e) => setBlockNotes(e.target.value)}
                    placeholder="e.g., Reserved for follow-up lab consultations"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setBlockModalOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createBlockMutation.isPending}
                  className="rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  {createBlockMutation.isPending ? 'Saving Block...' : 'Save Availability Block'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
