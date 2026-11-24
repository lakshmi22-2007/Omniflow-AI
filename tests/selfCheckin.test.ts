import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSelfCheckinMetrics,
  doesPhoneMatch,
  evaluateCheckinEligibility,
  extractKioskCodeFromQrPayload,
  generateKioskCode,
  maskPatientName,
  maskPhoneNumber,
  normalizePhoneDigits,
} from '../src/server/lib/selfCheckinMath.ts';

test('generateKioskCode and extractKioskCodeFromQrPayload parse valid QR formats and reject unsafe payloads', () => {
  const code = generateKioskCode();
  assert.equal(code.length, 32);

  assert.equal(
    extractKioskCodeFromQrPayload(`https://clinic.omniflow.app/?checkin=${code}`),
    code
  );
  assert.equal(
    extractKioskCodeFromQrPayload(`OMNIFLOW-CHECKIN:${code}`),
    code
  );
  assert.equal(extractKioskCodeFromQrPayload(code), code);

  // Reject unsafe schemes or malformed tokens
  assert.equal(extractKioskCodeFromQrPayload('javascript:alert(1)'), null);
  assert.equal(extractKioskCodeFromQrPayload('data:text/html,<h1>x</h1>'), null);
  assert.equal(extractKioskCodeFromQrPayload('short'), null);
});

test('phone normalization, matching, and PII masking protect unauthenticated check-in lookups', () => {
  assert.equal(normalizePhoneDigits('+91 90000 10003'), '9000010003');
  assert.equal(doesPhoneMatch('+91 90000 10003', '9000010003', 'full'), true);
  assert.equal(doesPhoneMatch('+91 90000 10003', '10003', 'last4'), true);
  assert.equal(doesPhoneMatch('+91 90000 10003', '0003', 'last4'), true);
  assert.equal(doesPhoneMatch('+91 90000 10003', '9999', 'last4'), false);

  assert.equal(maskPatientName('Meenakshi Sundaram (Synthetic)'), 'Meenakshi S.');
  assert.equal(maskPatientName('Karthik'), 'Ka••••');
  assert.equal(maskPhoneNumber('+91 90000 10003'), '•••• ••0003');
});

test('evaluateCheckinEligibility allows scheduled appointments in window and blocks completed/cancelled/already checked-in', () => {
  const nowMs = Date.parse('2026-11-23T10:00:00.000Z');

  const ready = evaluateCheckinEligibility('2026-11-23T10:30:00.000Z', 'scheduled', nowMs);
  assert.equal(ready.eligible, true);
  assert.equal(ready.code, 'ready_to_check_in');

  const already = evaluateCheckinEligibility('2026-11-23T10:30:00.000Z', 'checked_in', nowMs);
  assert.equal(already.eligible, false);
  assert.equal(already.code, 'already_checked_in');

  const cancelled = evaluateCheckinEligibility('2026-11-23T10:30:00.000Z', 'cancelled', nowMs);
  assert.equal(cancelled.eligible, false);
  assert.equal(cancelled.code, 'cancelled');

  const distant = evaluateCheckinEligibility('2026-12-10T10:00:00.000Z', 'scheduled', nowMs);
  assert.equal(distant.eligible, false);
  assert.equal(distant.code, 'outside_window');
});

test('computeSelfCheckinMetrics calculates QR adoption rate, pending acknowledgements, and saved front-desk time', () => {
  const metrics = computeSelfCheckinMetrics(
    [
      { receptionStatus: 'pending_ack' },
      { receptionStatus: 'pending_ack' },
      { receptionStatus: 'acknowledged' },
      { receptionStatus: 'called_in' },
    ],
    10
  );

  assert.equal(metrics.totalCheckinsToday, 4);
  assert.equal(metrics.pendingAckCount, 2);
  assert.equal(metrics.acknowledgedCount, 2);
  assert.equal(metrics.qrAdoptionPct, 40);
  assert.equal(metrics.estimatedDeskMinutesSaved, 14); // round(4 * 3.5)
});
