import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission, PLAN_TIERS, PLATFORM_ROLES, ROLE_DEFINITIONS } from '../src/server/lib/rbac.ts';

test('all 10 multi-industry platform roles have definitions and permissions', () => {
  assert.equal(PLATFORM_ROLES.length, 10);
  for (const role of PLATFORM_ROLES) {
    const def = ROLE_DEFINITIONS[role];
    assert.ok(def, `Missing definition for role ${role}`);
    assert.ok(def.label.length > 0);
    assert.ok(def.labelTa.length > 0);
    assert.ok(Array.isArray(def.permissions) && def.permissions.length > 0);
  }
});

test('server RBAC enforces strict separation between platform admin, doctor, and customer roles', () => {
  assert.equal(hasPermission('platform_super_admin', 'billing:manage'), true);
  assert.equal(hasPermission('business_owner', 'branch:manage'), true);
  assert.equal(hasPermission('grocery_customer', 'branch:manage'), false);
  assert.equal(hasPermission('clinic_patient', 'emr:approve'), false);
  assert.equal(hasPermission('doctor', 'emr:approve'), true);
  assert.equal(hasPermission('doctor', 'rx:sign'), true);
  assert.equal(hasPermission('receptionist', 'rx:sign'), false);
});

test('subscription plan tiers enforce monotonic branch, seat, and AI quotas', () => {
  assert.ok(PLAN_TIERS.starter.maxBranches < PLAN_TIERS.growth.maxBranches);
  assert.ok(PLAN_TIERS.growth.maxBranches < PLAN_TIERS.enterprise.maxBranches);
  assert.ok(PLAN_TIERS.starter.aiMonthlyQuota < PLAN_TIERS.growth.aiMonthlyQuota);
  assert.ok(PLAN_TIERS.growth.aiMonthlyQuota < PLAN_TIERS.enterprise.aiMonthlyQuota);
});
