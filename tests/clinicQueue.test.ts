import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClinicQueueState,
  getNextTokenNumber,
  validateQueueTransition,
  type RawDoctor,
  type RawQueueAppointment,
} from '../src/server/lib/clinicQueueMath.ts';

test('getNextTokenNumber increments sequentially starting at 101', () => {
  assert.equal(getNextTokenNumber([]), 101);
  assert.equal(getNextTokenNumber([101, 102, 105]), 106);
});

test('validateQueueTransition allows valid receptionist workflows and blocks invalid jumps', () => {
  assert.equal(validateQueueTransition('scheduled', 'checked_in').valid, true);
  assert.equal(validateQueueTransition('checked_in', 'in_consultation').valid, true);
  assert.equal(validateQueueTransition('in_consultation', 'completed').valid, true);
  assert.equal(validateQueueTransition('scheduled', 'completed').valid, false);
  assert.equal(validateQueueTransition('cancelled', 'completed').valid, false);
});

test('computeClinicQueueState calculates live wait times, per-doctor and global next-in-line accurately', () => {
  const nowMs = Date.parse('2026-11-19T10:30:00.000Z');
  const doctors: RawDoctor[] = [
    {
      id: 'doc-1',
      branchId: 'br-1',
      fullName: 'Dr. Kavitha',
      specialization: 'Internal Medicine',
      registrationNo: 'TNMC-1',
      consultationFee: 600,
      avgConsultMin: 16,
      isAvailable: true,
    },
    {
      id: 'doc-2',
      branchId: 'br-1',
      fullName: 'Dr. Senthil',
      specialization: 'Pediatrics',
      registrationNo: 'TNMC-2',
      consultationFee: 500,
      avgConsultMin: 12,
      isAvailable: true,
    },
  ];

  const appointments: RawQueueAppointment[] = [
    {
      id: 'a1',
      branchId: 'br-1',
      branchName: 'Anna Nagar',
      patientId: 'p1',
      patientName: 'Patient One',
      patientUhid: 'UHID-1',
      patientPhone: '900001',
      patientGender: 'male',
      patientIsSynthetic: true,
      doctorId: 'doc-1',
      doctorName: 'Dr. Kavitha',
      doctorSpecialization: 'Internal Medicine',
      doctorAvgConsultMin: 16,
      doctorIsAvailable: true,
      tokenNo: 101,
      appointmentType: 'booked',
      scheduledAt: '2026-11-19T10:15:00.000Z',
      createdAt: '2026-11-19T10:10:00.000Z',
      status: 'in_consultation',
      storedEstimatedWaitMin: 0,
      chiefComplaint: 'BP Review',
    },
    {
      id: 'a2',
      branchId: 'br-1',
      branchName: 'Anna Nagar',
      patientId: 'p2',
      patientName: 'Patient Two',
      patientUhid: 'UHID-2',
      patientPhone: '900002',
      patientGender: 'female',
      patientIsSynthetic: true,
      doctorId: 'doc-1',
      doctorName: 'Dr. Kavitha',
      doctorSpecialization: 'Internal Medicine',
      doctorAvgConsultMin: 16,
      doctorIsAvailable: true,
      tokenNo: 102,
      appointmentType: 'walk_in',
      scheduledAt: '2026-11-19T10:20:00.000Z',
      createdAt: '2026-11-19T10:15:00.000Z',
      status: 'checked_in',
      storedEstimatedWaitMin: 10,
      chiefComplaint: 'Fever',
    },
    {
      id: 'a3',
      branchId: 'br-1',
      branchName: 'Anna Nagar',
      patientId: 'p3',
      patientName: 'Patient Three',
      patientUhid: 'UHID-3',
      patientPhone: '900003',
      patientGender: 'male',
      patientIsSynthetic: true,
      doctorId: 'doc-1',
      doctorName: 'Dr. Kavitha',
      doctorSpecialization: 'Internal Medicine',
      doctorAvgConsultMin: 16,
      doctorIsAvailable: true,
      tokenNo: 103,
      appointmentType: 'walk_in',
      scheduledAt: '2026-11-19T10:25:00.000Z',
      createdAt: '2026-11-19T10:20:00.000Z',
      status: 'checked_in',
      storedEstimatedWaitMin: 24,
      chiefComplaint: 'Cough',
    },
    {
      id: 'a4',
      branchId: 'br-1',
      branchName: 'Anna Nagar',
      patientId: 'p4',
      patientName: 'Patient Four',
      patientUhid: 'UHID-4',
      patientPhone: '900004',
      patientGender: 'female',
      patientIsSynthetic: true,
      doctorId: 'doc-2',
      doctorName: 'Dr. Senthil',
      doctorSpecialization: 'Pediatrics',
      doctorAvgConsultMin: 12,
      doctorIsAvailable: true,
      tokenNo: 104,
      appointmentType: 'booked',
      scheduledAt: '2026-11-19T10:22:00.000Z',
      createdAt: '2026-11-19T10:22:00.000Z',
      status: 'checked_in',
      storedEstimatedWaitMin: 5,
      chiefComplaint: 'Vaccination',
    },
  ];

  const result = computeClinicQueueState(doctors, appointments, nowMs);

  // Dr. Senthil has no active consult, so Token #104 has 0 min est wait and is global next-in-line
  assert.equal(result.globalNextInLine?.id, 'a4');
  assert.equal(result.globalNextInLine?.liveEstimatedWaitMin, 0);
  assert.equal(result.globalNextInLine?.isGlobalNextInLine, true);

  // For Dr. Kavitha: activeRemaining = ceil(16*0.5) = 8m; a2 = 8m (nextInLine), a3 = 8 + 16 = 24m
  const a2 = result.items.find((i) => i.id === 'a2')!;
  const a3 = result.items.find((i) => i.id === 'a3')!;
  assert.equal(a2.isNextInLineForDoctor, true);
  assert.equal(a2.liveEstimatedWaitMin, 8);
  assert.equal(a2.elapsedWaitMin, 15);
  assert.equal(a3.liveEstimatedWaitMin, 24);
  assert.equal(a3.queuePosition, 2);

  assert.equal(result.kpis.inConsultationCount, 1);
  assert.equal(result.kpis.waitingCount, 3);
  assert.equal(result.kpis.avgWaitMin, Math.round((8 + 24 + 0) / 3));
  assert.equal(result.kpis.longestWaitMin, 24);
});

test('computeDailyPatientFlowAnalytics identifies peak hours, average waiting times, and daily trends accurately', async () => {
  const { computeDailyPatientFlowAnalytics, formatHourLabel } = await import(
    '../src/server/lib/clinicQueueMath.ts'
  );

  assert.equal(formatHourLabel(10).displayLabel, '10 AM');
  assert.equal(formatHourLabel(10).windowLabel, '10:00 – 11:00');
  assert.equal(formatHourLabel(17).displayLabel, '5 PM');

  // Fixed UTC reference: 2026-11-23 15:00 UTC with tzOffsetMin = 0 (UTC)
  const nowMs = Date.parse('2026-11-23T15:00:00.000Z');

  const doctors: RawDoctor[] = [
    {
      id: 'doc-1',
      branchId: 'br-1',
      fullName: 'Dr. Kavitha',
      specialization: 'Internal Medicine',
      registrationNo: 'TNMC-1',
      consultationFee: 600,
      avgConsultMin: 15,
      isAvailable: true,
    },
    {
      id: 'doc-2',
      branchId: 'br-1',
      fullName: 'Dr. Senthil',
      specialization: 'Pediatrics',
      registrationNo: 'TNMC-2',
      consultationFee: 500,
      avgConsultMin: 12,
      isAvailable: true,
    },
  ];

  const baseAppt = (
    id: string,
    tokenNo: number,
    doctorId: string,
    scheduledAt: string,
    type: 'walk_in' | 'booked',
    waitMin: number,
    status: RawQueueAppointment['status'] = 'completed'
  ): RawQueueAppointment => ({
    id,
    branchId: 'br-1',
    branchName: 'Anna Nagar',
    patientId: `p-${id}`,
    patientName: `Patient ${id}`,
    patientUhid: `UHID-${id}`,
    patientPhone: '9000000000',
    patientGender: 'female',
    patientIsSynthetic: true,
    doctorId,
    doctorName: doctorId === 'doc-1' ? 'Dr. Kavitha' : 'Dr. Senthil',
    doctorSpecialization: doctorId === 'doc-1' ? 'Internal Medicine' : 'Pediatrics',
    doctorAvgConsultMin: doctorId === 'doc-1' ? 15 : 12,
    doctorIsAvailable: true,
    tokenNo,
    appointmentType: type,
    scheduledAt,
    createdAt: scheduledAt,
    status,
    storedEstimatedWaitMin: waitMin,
    chiefComplaint: 'OPD Visit',
  });

  const sampleAppointments: RawQueueAppointment[] = [
    // Today (Nov 23): 3 visits at 10:00 (Peak hour), 1 at 09:00, 1 cancelled at 10:00 (excluded from flow)
    baseAppt('1', 101, 'doc-1', '2026-11-23T09:15:00.000Z', 'booked', 10),
    baseAppt('2', 102, 'doc-1', '2026-11-23T10:05:00.000Z', 'walk_in', 20),
    baseAppt('3', 103, 'doc-2', '2026-11-23T10:25:00.000Z', 'walk_in', 26),
    baseAppt('4', 104, 'doc-1', '2026-11-23T10:45:00.000Z', 'booked', 14),
    baseAppt('5', 105, 'doc-2', '2026-11-23T10:50:00.000Z', 'walk_in', 5, 'cancelled'),
    // Yesterday (Nov 22): 1 visit at 10:00, 1 at 17:00
    baseAppt('6', 91, 'doc-1', '2026-11-22T10:15:00.000Z', 'walk_in', 24),
    baseAppt('7', 92, 'doc-2', '2026-11-22T17:30:00.000Z', 'booked', 12),
    // Outside 7-day range (Nov 10)
    baseAppt('8', 11, 'doc-1', '2026-11-10T11:00:00.000Z', 'booked', 40),
  ];

  const weekly = computeDailyPatientFlowAnalytics(doctors, sampleAppointments, {
    range: '7d',
    tzOffsetMin: 0,
    nowMs,
  });

  // Nov 10 is outside 7d window and id='5' is cancelled => 6 active/completed visits
  assert.equal(weekly.summary.totalVisits, 6);
  assert.equal(weekly.summary.cancelledVisits, 1);
  assert.equal(weekly.summary.walkInCount, 3);
  assert.equal(weekly.summary.bookedCount, 3);
  assert.equal(weekly.summary.walkInSharePct, 50);
  assert.equal(weekly.summary.peakHour, 10);
  assert.equal(weekly.summary.peakHourVolume, 4);
  // Hour 10 waits: 20, 26, 14, 24 => avg = 84/4 = 21
  assert.equal(weekly.summary.peakHourAvgWaitMin, 21);
  // Overall waits: 10, 20, 26, 14, 24, 12 => sum 106 / 6 = 17.67 => 18
  assert.equal(weekly.summary.overallAvgWaitMin, 18);
  assert.equal(weekly.summary.busiestDoctorName, 'Dr. Kavitha');
  assert.equal(weekly.summary.busiestDoctorVisits, 4);
  assert.equal(weekly.dailyTrends.length, 7);

  // Doctor filter scopes visits strictly to Dr. Senthil
  const doc2Only = computeDailyPatientFlowAnalytics(doctors, sampleAppointments, {
    range: '7d',
    doctorId: 'doc-2',
    tzOffsetMin: 0,
    nowMs,
  });
  assert.equal(doc2Only.summary.totalVisits, 2);
  assert.equal(doc2Only.summary.overallAvgWaitMin, 19); // (26 + 12) / 2
});

