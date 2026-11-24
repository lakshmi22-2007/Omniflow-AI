import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWeekCalendarDays,
  checkSlotBookingConflict,
  doIntervalsOverlap,
  generateDoctorDaySchedule,
  getWeekDateKeys,
  validateAvailabilityBlockInput,
  type AvailabilityBlock,
  type ScheduleAppointment,
  type ScheduleDoctor,
} from '../src/server/lib/clinicScheduleMath.ts';

const sampleDoctor: ScheduleDoctor = {
  id: 'doc-1',
  branchId: 'br-1',
  fullName: 'Dr. Kavitha Balasubramanian',
  specialization: 'Internal Medicine',
  registrationNo: 'TNMC-84920',
  consultationFee: 600,
  avgConsultMin: 15,
  isAvailable: true,
};

test('doIntervalsOverlap uses half-open intervals so back-to-back slots do not conflict', () => {
  const t1000 = Date.parse('2026-11-24T10:00:00.000Z');
  const t1015 = Date.parse('2026-11-24T10:15:00.000Z');
  const t1030 = Date.parse('2026-11-24T10:30:00.000Z');
  const t1010 = Date.parse('2026-11-24T10:10:00.000Z');

  assert.equal(doIntervalsOverlap(t1000, t1015, t1015, t1030), false);
  assert.equal(doIntervalsOverlap(t1000, t1015, t1010, t1030), true);
});

test('validateAvailabilityBlockInput enforces valid start/end order, min/max bounds, and slot intervals', () => {
  assert.equal(
    validateAvailabilityBlockInput(
      '2026-11-24T09:00:00.000Z',
      '2026-11-24T13:00:00.000Z',
      15
    ).valid,
    true
  );
  assert.equal(
    validateAvailabilityBlockInput(
      '2026-11-24T13:00:00.000Z',
      '2026-11-24T09:00:00.000Z',
      15
    ).valid,
    false
  );
  assert.equal(
    validateAvailabilityBlockInput(
      '2026-11-24T09:00:00.000Z',
      '2026-11-24T09:10:00.000Z',
      15
    ).valid,
    false
  );
  assert.equal(
    validateAvailabilityBlockInput(
      '2026-11-24T09:00:00.000Z',
      '2026-11-24T11:00:00.000Z',
      17
    ).valid,
    false
  );
});

test('checkSlotBookingConflict blocks double-booking and doctor break/leave blocks while ignoring cancelled slots', () => {
  const existingAppointments: ScheduleAppointment[] = [
    {
      id: 'appt-1',
      branchId: 'br-1',
      branchName: 'Anna Nagar',
      patientId: 'pat-1',
      patientName: 'Raghavan Iyer',
      patientUhid: 'UHID-1',
      patientPhone: '900001',
      doctorId: 'doc-1',
      doctorName: sampleDoctor.fullName,
      doctorSpecialization: sampleDoctor.specialization,
      tokenNo: 101,
      appointmentType: 'booked',
      scheduledAt: '2026-11-24T10:00:00.000Z',
      durationMin: 15,
      status: 'scheduled',
      chiefComplaint: 'BP review',
    },
    {
      id: 'appt-cancelled',
      branchId: 'br-1',
      branchName: 'Anna Nagar',
      patientId: 'pat-2',
      patientName: 'Cancelled Patient',
      patientUhid: 'UHID-2',
      patientPhone: '900002',
      doctorId: 'doc-1',
      doctorName: sampleDoctor.fullName,
      doctorSpecialization: sampleDoctor.specialization,
      tokenNo: 102,
      appointmentType: 'booked',
      scheduledAt: '2026-11-24T10:30:00.000Z',
      durationMin: 15,
      status: 'cancelled',
      chiefComplaint: 'Cancelled',
    },
  ];

  const blocks: AvailabilityBlock[] = [
    {
      id: 'blk-shift',
      branchId: 'br-1',
      doctorId: 'doc-1',
      doctorName: sampleDoctor.fullName,
      doctorSpecialization: sampleDoctor.specialization,
      blockType: 'available',
      title: 'Morning OPD',
      startTime: '2026-11-24T09:00:00.000Z',
      endTime: '2026-11-24T13:00:00.000Z',
      slotDurationMin: 15,
      notes: null,
    },
    {
      id: 'blk-lunch',
      branchId: 'br-1',
      doctorId: 'doc-1',
      doctorName: sampleDoctor.fullName,
      doctorSpecialization: sampleDoctor.specialization,
      blockType: 'break',
      title: 'Lunch Break',
      startTime: '2026-11-24T13:00:00.000Z',
      endTime: '2026-11-24T14:00:00.000Z',
      slotDurationMin: 15,
      notes: null,
    },
  ];

  // Double-booked slot
  const overlapAppt = checkSlotBookingConflict({
    doctorId: 'doc-1',
    candidateStartMs: Date.parse('2026-11-24T10:05:00.000Z'),
    candidateEndMs: Date.parse('2026-11-24T10:20:00.000Z'),
    existingAppointments,
    availabilityBlocks: blocks,
  });
  assert.equal(overlapAppt.hasConflict, true);
  assert.equal(overlapAppt.reason, 'slot_double_booked');

  // Rescheduling same appointment (ignoreAppointmentId) succeeds
  const selfReschedule = checkSlotBookingConflict({
    doctorId: 'doc-1',
    candidateStartMs: Date.parse('2026-11-24T10:00:00.000Z'),
    candidateEndMs: Date.parse('2026-11-24T10:15:00.000Z'),
    existingAppointments,
    availabilityBlocks: blocks,
    ignoreAppointmentId: 'appt-1',
  });
  assert.equal(selfReschedule.hasConflict, false);
  assert.equal(selfReschedule.withinAvailableShift, true);

  // Overlaps break block
  const overlapBreak = checkSlotBookingConflict({
    doctorId: 'doc-1',
    candidateStartMs: Date.parse('2026-11-24T13:15:00.000Z'),
    candidateEndMs: Date.parse('2026-11-24T13:30:00.000Z'),
    existingAppointments,
    availabilityBlocks: blocks,
  });
  assert.equal(overlapBreak.hasConflict, true);
  assert.equal(overlapBreak.reason, 'doctor_blocked');

  // Overlaps cancelled slot -> allowed!
  const cancelledSlot = checkSlotBookingConflict({
    doctorId: 'doc-1',
    candidateStartMs: Date.parse('2026-11-24T10:30:00.000Z'),
    candidateEndMs: Date.parse('2026-11-24T10:45:00.000Z'),
    existingAppointments,
    availabilityBlocks: blocks,
  });
  assert.equal(cancelledSlot.hasConflict, false);
});

test('generateDoctorDaySchedule & buildWeekCalendarDays classify available, booked, blocked, and off-shift slots', () => {
  const dateKey = '2026-11-24'; // Tuesday
  const weekKeys = getWeekDateKeys(dateKey);
  assert.equal(weekKeys.length, 7);
  assert.equal(weekKeys[0], '2026-11-23'); // Monday
  assert.equal(weekKeys[6], '2026-11-29'); // Sunday

  const appts: ScheduleAppointment[] = [
    {
      id: 'a1',
      branchId: 'br-1',
      branchName: 'Anna Nagar',
      patientId: 'p1',
      patientName: 'Divya Krishnan',
      patientUhid: 'UHID-10',
      patientPhone: '900010',
      doctorId: 'doc-1',
      doctorName: sampleDoctor.fullName,
      doctorSpecialization: sampleDoctor.specialization,
      tokenNo: 110,
      appointmentType: 'booked',
      scheduledAt: '2026-11-24T09:30:00.000Z',
      durationMin: 30,
      status: 'scheduled',
      chiefComplaint: 'Follow-up',
    },
  ];

  const blocks: AvailabilityBlock[] = [
    {
      id: 'b1',
      branchId: 'br-1',
      doctorId: 'doc-1',
      doctorName: sampleDoctor.fullName,
      doctorSpecialization: sampleDoctor.specialization,
      blockType: 'available',
      title: 'Morning Shift',
      startTime: '2026-11-24T09:00:00.000Z',
      endTime: '2026-11-24T12:00:00.000Z',
      slotDurationMin: 30,
      notes: null,
    },
    {
      id: 'b2',
      branchId: 'br-1',
      doctorId: 'doc-1',
      doctorName: sampleDoctor.fullName,
      doctorSpecialization: sampleDoctor.specialization,
      blockType: 'procedure',
      title: 'Ward Rounds',
      startTime: '2026-11-24T11:00:00.000Z',
      endTime: '2026-11-24T12:00:00.000Z',
      slotDurationMin: 30,
      notes: null,
    },
  ];

  const dayGrid = generateDoctorDaySchedule({
    dateKey,
    tzOffsetMin: 0,
    doctor: sampleDoctor,
    appointments: appts,
    availabilityBlocks: blocks,
    startHour: 9,
    endHour: 13,
  });

  // 09:00..13:00 in 30m increments => 8 slots
  // 09:00 available, 09:30 booked, 10:00 available, 10:30 available,
  // 11:00 blocked, 11:30 blocked, 12:00 off_shift, 12:30 off_shift
  assert.equal(dayGrid.slots.length, 8);
  assert.equal(dayGrid.bookedSlotCount, 1);
  assert.equal(dayGrid.openSlotCount, 3);
  assert.equal(dayGrid.blockedSlotCount, 2);
  assert.equal(dayGrid.utilizationPct, 25); // 1 / (1+3)

  const week = buildWeekCalendarDays({
    selectedDateKey: dateKey,
    todayDateKey: '2026-11-23',
    tzOffsetMin: 0,
    appointments: appts,
    availabilityBlocks: blocks,
  });
  const tuesday = week.find((d) => d.dateKey === dateKey)!;
  assert.equal(tuesday.isSelected, true);
  assert.equal(tuesday.appointmentCount, 1);
  assert.equal(tuesday.shiftBlockCount, 1);
  assert.equal(tuesday.blockedBlockCount, 1);
});
