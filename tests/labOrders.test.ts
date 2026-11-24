import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDoctorSignOffOrder,
  evaluateAnalyteFlag,
  evaluateLabMeasurements,
  validateLabAttachment,
  validateLabOrderTransition,
} from '../src/server/lib/labOrderMath.ts';

test('evaluateAnalyteFlag classifies normal, low, high, and critical values against reference bounds', () => {
  // HbA1c normal 4.0 - 5.6 (span = 1.6, 35% = 0.56 -> critical above 6.16)
  assert.equal(evaluateAnalyteFlag(5.2, 4.0, 5.6), 'normal');
  assert.equal(evaluateAnalyteFlag(3.8, 4.0, 5.6), 'low');
  assert.equal(evaluateAnalyteFlag(5.9, 4.0, 5.6), 'high');
  assert.equal(evaluateAnalyteFlag(7.4, 4.0, 5.6), 'critical');
  assert.equal(evaluateAnalyteFlag(null, 4.0, 5.6), 'normal');
});

test('evaluateLabMeasurements summarizes abnormal and critical analyte counts accurately', () => {
  const res = evaluateLabMeasurements([
    {
      key: 'hba1c',
      label: 'HbA1c',
      value: '7.2',
      unit: '%',
      minNormal: 4.0,
      maxNormal: 5.6,
      referenceRangeText: '4.0 - 5.6 %',
    },
    {
      key: 'hb',
      label: 'Hemoglobin',
      value: '13.5',
      unit: 'g/dL',
      minNormal: 12.0,
      maxNormal: 16.0,
      referenceRangeText: '12.0 - 16.0 g/dL',
    },
    {
      key: 'ldl',
      label: 'LDL Cholesterol',
      value: '142',
      unit: 'mg/dL',
      minNormal: null,
      maxNormal: 130,
      referenceRangeText: '< 130 mg/dL',
    },
  ]);

  assert.equal(res.values[0].flag, 'critical');
  assert.equal(res.values[1].flag, 'normal');
  assert.equal(res.values[2].flag, 'high');
  assert.equal(res.abnormalCount, 2);
  assert.equal(res.criticalCount, 1);
});

test('canDoctorSignOffOrder blocks sign-off until lab results are uploaded and reported', () => {
  assert.equal(canDoctorSignOffOrder('processing', false).allowed, false);
  assert.equal(canDoctorSignOffOrder('reported', false).allowed, false);
  assert.equal(canDoctorSignOffOrder('reported', true).allowed, true);
});

test('validateLabAttachment and validateLabOrderTransition enforce format, size, and lifecycle guards', () => {
  assert.equal(validateLabAttachment('report.pdf', 'application/pdf', 250_000).valid, true);
  assert.equal(validateLabAttachment('script.exe', 'application/x-msdownload', 1000).valid, false);
  assert.equal(validateLabAttachment('huge.pdf', 'application/pdf', 2_500_000).valid, false);

  assert.equal(validateLabOrderTransition('ordered', 'sample_collected').valid, true);
  assert.equal(validateLabOrderTransition('reported', 'ordered').valid, false);
});
