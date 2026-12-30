// tests/byo-posture.test.ts — the LLM posture is a pure function of the workspace's own plan row.
// Real Postgres; no licences client is configured here, so any attempt to ask that service would fail.
import { test, expect, beforeEach, afterEach, afterAll } from 'bun:test';
import { eq } from 'drizzle-orm';
import { config } from '../src/config';
import { db, tenants } from '../src/db/client';
import {
  assertPlatformCredentialAllowed,
  tenantByoMode,
  TenantByoKeyRequiredError,
} from '../src/services/byo-posture';
import { planByoMode, NEW_TENANT_PLAN } from '../src/services/plan-posture';

const TENANT = '0e5d0000-0000-4000-8000-0000000b0001';
const ABSENT = '0e5d0000-0000-4000-8000-0000000b0002';
const cfg = config.license as { issuanceEnabled: boolean; planCode: string };
const WAS = { issuance: cfg.issuanceEnabled, planCode: cfg.planCode };

const drop = () => db.delete(tenants).where(eq(tenants.id, TENANT));
const setPlan = (plan: string | null) => db.update(tenants).set({ plan_code: plan }).where(eq(tenants.id, TENANT));

beforeEach(async () => {
  await drop();
  await db.insert(tenants).values({ id: TENANT, name: 'byo-posture', slug: 'byo-posture-b0001' });
  cfg.issuanceEnabled = true;
}, 30_000);
afterEach(() => {
  cfg.issuanceEnabled = WAS.issuance;
  cfg.planCode = WAS.planCode;
});
afterAll(async () => {
  await drop();
}, 30_000);

test('only the local-llm plan includes the platform models; every other plan, or none, is byo_required', () => {
  expect(planByoMode('local-llm')).toBe('local_allowed');
  for (const plan of ['byo', 'standard', 'tenant-pooled', 'pro', 'LOCAL-LLM', '', null, undefined]) {
    expect(planByoMode(plan), String(plan)).toBe('byo_required');
  }
  expect(planByoMode(NEW_TENANT_PLAN)).toBe('byo_required');
});

test('a keyless local-llm workspace is allowed the platform credential; byo and standard are refused', async () => {
  await setPlan('local-llm');
  expect(await tenantByoMode(TENANT)).toBe('local_allowed');
  await assertPlatformCredentialAllowed(TENANT); // resolves

  // ⛔ Nothing is cached: the plan change governs the very next call, in both directions.
  for (const plan of ['byo', 'standard']) {
    await setPlan(plan);
    expect(await tenantByoMode(TENANT)).toBe('byo_required');
    await expect(assertPlatformCredentialAllowed(TENANT)).rejects.toBeInstanceOf(TenantByoKeyRequiredError);
  }
  await setPlan('local-llm');
  await assertPlatformCredentialAllowed(TENANT);
});

test('a NULL plan_code reads as the deployment default plan', async () => {
  cfg.planCode = 'local-llm';
  expect(await tenantByoMode(TENANT)).toBe('local_allowed');
  cfg.planCode = 'standard';
  expect(await tenantByoMode(TENANT)).toBe('byo_required');
});

test('an unknown workspace is refused, even when the default plan would allow the platform', async () => {
  cfg.planCode = 'local-llm';
  expect(await tenantByoMode(ABSENT)).toBe('byo_required');
  await expect(assertPlatformCredentialAllowed(ABSENT)).rejects.toBeInstanceOf(TenantByoKeyRequiredError);
});

test('issuance OFF → not enforced (null), except that a byo workspace is still refused', async () => {
  cfg.issuanceEnabled = false;
  await setPlan('standard');
  expect(await tenantByoMode(TENANT)).toBeNull();
  await assertPlatformCredentialAllowed(TENANT);
  await setPlan('byo');
  expect(await tenantByoMode(TENANT)).toBeNull();
  await expect(assertPlatformCredentialAllowed(TENANT)).rejects.toBeInstanceOf(TenantByoKeyRequiredError);
});

test('⛔ a plan that cannot be READ fails the call — it is never read as "allowed"', async () => {
  // A malformed id makes Postgres itself refuse the read (22P02): a real database error.
  for (const issuance of [true, false]) {
    cfg.issuanceEnabled = issuance;
    await expect(assertPlatformCredentialAllowed('not-a-uuid')).rejects.toThrow();
  }
  cfg.issuanceEnabled = true;
  await expect(tenantByoMode('not-a-uuid')).rejects.toThrow();
});
