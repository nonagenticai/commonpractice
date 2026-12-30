// src/services/plan-posture.ts — the two commercial plans Common Practice sells, and the LLM posture
// each plan gives. The posture is a pure function of the plan: nothing stores it and nobody sets it.
//
//   local-llm — the platform's in-cluster inference-router, paid by the platform and metered per
//               tenant on the tenant's own `inference-router` licence (services/tenant-inference.ts).
//               Posture `local_allowed`: the platform LLM is used; an own key stays optional.
//   byo       — the tenant brings its own provider key and pays the provider; the platform invoices
//               the markup. Posture `byo_required`: there is NO platform path, a keyless call fails
//               closed (services/byo-posture.ts).
//
// Any other plan code (the retired `standard` / `tenant-pooled`, or one created later on the Plans
// page) is `byo_required` too: the platform's models are only for the plan that includes them.

/** May this workspace's LLM calls run on the platform's own (local) models? */
export type ByoMode = 'local_allowed' | 'byo_required';

export const LOCAL_LLM_PLAN = 'local-llm';
export const BYO_PLAN = 'byo';

/**
 * The plan every NEW workspace gets: its admin registers its own provider URL and key, and no call
 * reaches the platform's own models (George 2026-12-30: signups and early access are BYO only).
 * A signup approval cannot choose another plan; Platform → Tenants can, by naming one.
 *
 * ⛔ DELIBERATELY NOT `LICENSE_PLAN_CODE`. That env is also the fallback for every EXISTING row
 * whose `plan_code` is NULL (`coalesce(plan_code, LICENSE_PLAN_CODE)` in routes/admin.ts,
 * platform-plans.ts, license-provisioning.ts). This constant only applies at create, and the create
 * writes it to `plan_code`.
 */
export const NEW_TENANT_PLAN = BYO_PLAN;

/** The posture a plan gives. Only `local-llm` includes the platform's models; no plan = no platform. */
export function planByoMode(planCode: string | null | undefined): ByoMode {
  return planCode === LOCAL_LLM_PLAN ? 'local_allowed' : 'byo_required';
}
