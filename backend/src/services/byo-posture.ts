// src/services/byo-posture.ts — "may this tenant's LLM calls run on the PLATFORM's credential?"
//
// ⛔ WHY THIS EXISTS. A tenant whose central posture is `byo_required` pays the provider directly and
// is invoiced only a markup on that spend. Every provider-selection path used to fall back to a
// platform credential when the tenant had no key of its own — the env key (`envKeyFor`), the env
// adapter (`envFallback`), or the runner's mode-driven provider (in prod: the in-cluster
// inference-router). For a `byo_required` tenant each of those is the platform silently paying for
// spend that is then billed as if the customer had paid it. The decision is a HARD REFUSE, never a
// fallback.
//
// The posture is a pure function of the workspace's OWN plan in CP's database (`tenants.plan_code`,
// services/plan-posture.ts): `local-llm` may use the platform's local models, every other plan brings
// its own key. A NULL `plan_code` means the deployment default (`LICENSE_PLAN_CODE`), as everywhere
// else. Nothing is cached, so a plan change governs the very next call.
//
//   • issuance disabled (dev/CI) → the posture is not enforced (`tenantByoMode` answers null), except
//     that a workspace on the `byo` plan is still refused the platform's credential.
//   • no such workspace → `byo_required`.
//   • the plan cannot be read → the database error propagates; the call fails, it is never allowed.
import { eq } from 'drizzle-orm';
import { config } from '../config';
import { db, tenants } from '../db/client';
import { BYO_PLAN, planByoMode, type ByoMode } from './plan-posture';
import { log } from '../host/logger';
import { HttpError } from '../utils/http';
import { isPlatformLocalTarget, type LlmProviderKind } from '../ai/llm/provider-catalog';

/**
 * The wire code for the refusal below.
 *
 * ⛔ IT HAD NONE, AND THAT IS WHY THE READER SAW NOTHING USEFUL. `TenantByoKeyRequiredError` was a
 * plain `Error`, so `utils/http.ts route()` could not recognise it: it fell through to the bare 500
 * arm, which emits no `code` field at all. `frontend/src/lib/api/error-message.ts` keys EVERY
 * localized refusal on that code, and `licenseOrPermissionMessage` returns `null` for a 500 — so a
 * `byo_required` tenant with no key met their own screen's generic fallback ("Kon niet laden") in
 * all eight locales, with no mention of the one gesture that repairs it: add a provider key on the
 * LLM settings screen. The tenant_admin who can do that is very often the person looking at it.
 *
 * ⚠️ 403 AND NOT 402, DELIBERATELY. 402 is Gate 2 — the WORKSPACE's Common Practice entitlement —
 * and `stores/licenseGate.svelte.ts` raises a whole-app renewal wall for the codes in
 * `LICENSE_BLOCK_CODES`. This workspace's licence is fine; it is a per-tenant SPEND POSTURE that is
 * unsatisfied. Routing it to 402 would take a paying workspace offline over a missing API key, the
 * same failure a connector-specific licence refusal is kept out of `LICENSE_BLOCK_CODES` to avoid.
 *
 * ⚠️ `llm_` PREFIXED so it cannot be mistaken for the licence-seat family. `license_seat_required`
 * is about a PERSON's seat; this is about a WORKSPACE's credential.
 */
export const TENANT_BYO_KEY_REQUIRED_CODE = 'llm_byo_key_required';

/**
 * Thrown when a `byo_required` tenant would otherwise run on a platform credential.
 *
 * ⚠️ AN `HttpError` SUBCLASS SINCE THE CODE EXISTED — the class identity is unchanged, so the
 * `rejects.toBeInstanceOf(TenantByoKeyRequiredError)` assertions in `llm-select.test.ts` and
 * `llm-broker.test.ts` still say exactly what they said. What changes is what escapes to a client:
 * a 403 carrying `llm_byo_key_required` instead of an unlabelled 500. `host/run-controller.ts:1285`
 * also starts counting and AUDITING it as a run rejection (`run.rejected`) rather than logging a
 * server fault, which is what it always was.
 *
 * ⚠️ THE TENANT ID IS IN `details`, NOT INTERPOLATED INTO THE LOCALIZED SENTENCE. The SPA copy is
 * keyed on the code alone (`FORBIDDEN_MESSAGES`); the id is for the operator reading the audit row.
 */
export class TenantByoKeyRequiredError extends HttpError {
  constructor(readonly tenantId: string) {
    // ⛔ THE CODE IS SPELLED OUT AS A LITERAL HERE AND **NOT** PASSED AS
    // `TENANT_BYO_KEY_REQUIRED_CODE`, WHICH IS THE OPPOSITE OF THE USUAL ADVICE — AND THAT IS
    // DELIBERATE. `frontend/src/lib/api/error-message.backend-contract.test.ts` derives the set of
    // 403 codes the backend can emit by reading BACKEND SOURCE TEXT (the two projects share no
    // types; see that file's header for why). It resolves a QUOTED LITERAL in the code slot and
    // records anything else as unresolved — its `literalOrUnresolved` note records measuring
    // exactly this: extracting a code to a `const` silently switched the guard off and three
    // uncatalogued author-facing codes shipped with every assertion green. A bare identifier here
    // would leave `llm_byo_key_required` invisible to the scrape, so the SPA could lose its copy in
    // all eight locales with nothing going red.
    //
    // ⚠️ THE CONSTANT ABOVE IS STILL THE THING CALLERS COMPARE AGAINST, and the two are pinned
    // equal by `tests/llm-select.test.ts` ("the wire code is a LITERAL the SPA scrape can read"),
    // so this duplication cannot rot into two different strings in silence.
    super(
      403,
      'llm_byo_key_required',
      `tenant ${tenantId} is byo_required but has no LLM provider key of its own; refusing to fall ` +
        `back to the platform credential — configure a provider key in LLM settings`,
      { tenantId },
    );
    this.name = 'TenantByoKeyRequiredError';
  }
}

/**
 * Thrown when a call that is NOT paid with the tenant's own key would reach anything other than the
 * in-cluster router serving a local model.
 *
 * ⛔ OWNER RULE (2026-10-13): commercial models are only ever called with the TENANT'S OWN key
 * (`credential_source = 'tenant_byo'` + a stored key that decrypts). The platform never pays for, and
 * never serves, a commercial model. Every other credential — the env keys (`ANTHROPIC_API_KEY`,
 * `OPENAI_API_KEY`), `LLM_MODE=anthropic`, the platform's or the tenant's inference-router token, and
 * a platform-held grant key stored in a `trial_managed` / `platform_managed` row — is confined to
 * `ai/llm/provider-catalog.ts isPlatformLocalTarget` (the router + `LOCAL_LLM_MODELS`).
 *
 * ⚠️ WHY THIS IS NOT LEFT TO THE ROUTER. inference-router's `default_chain` still lists a paid
 * provider; it is safe today only because those providers are disabled in the ROUTER's config. One
 * config change there would put platform money behind every keyless tenant row naming a commercial
 * model. CP refuses before the request is built.
 *
 * 403 for the same reason as `llm_byo_key_required` (a spend posture, not the workspace licence).
 * A QUOTED LITERAL in the code slot so the SPA's backend-contract scrape can see it.
 */
export class PlatformLocalOnlyError extends HttpError {
  constructor(
    readonly tenantId: string | null,
    readonly model: string,
  ) {
    super(
      403,
      'llm_platform_local_only',
      'Commercial models need your own API key. Add it in LLM settings.',
      { tenantId, model },
    );
    this.name = 'PlatformLocalOnlyError';
  }
}
export const PLATFORM_LOCAL_ONLY_CODE = 'llm_platform_local_only';

/**
 * The ONE enforcement point for the owner rule above. Callers invoke it whenever the credential is
 * not the tenant's own key; it throws `PlatformLocalOnlyError` unless the call targets the in-cluster
 * router with a local model.
 */
export function assertPlatformLocalOnly(target: {
  tenantId: string | null | undefined;
  kind: LlmProviderKind;
  baseUrl: string | null | undefined;
  model: string;
}): void {
  if (isPlatformLocalTarget(target.kind, target.baseUrl ?? null, target.model)) return;
  log.warn('llm_platform_local_only_refused', {
    tenantId: target.tenantId ?? null,
    kind: target.kind,
    model: target.model,
  });
  throw new PlatformLocalOnlyError(target.tenantId ?? null, target.model);
}

/** The workspace's plan code (NULL → the deployment default), or null when there is no such workspace. */
async function workspacePlan(tenantId: string): Promise<string | null> {
  const [row] = await db.select({ plan: tenants.plan_code }).from(tenants).where(eq(tenants.id, tenantId));
  return row ? (row.plan ?? config.license.planCode) : null;
}

/** The workspace's posture, or null when it is not enforced (issuance off). Throws if unreadable. */
export async function tenantByoMode(tenantId: string): Promise<ByoMode | null> {
  if (!config.license.issuanceEnabled) return null;
  return planByoMode(await workspacePlan(tenantId));
}

/** Throws `TenantByoKeyRequiredError` when the tenant may not use a platform credential. */
export async function assertPlatformCredentialAllowed(tenantId: string | null | undefined): Promise<void> {
  if (!tenantId) return;
  const plan = await workspacePlan(tenantId);
  // ⛔ A `byo` workspace has NO platform path, with issuance on or off.
  if (plan === BYO_PLAN || (config.license.issuanceEnabled && planByoMode(plan) === 'byo_required')) {
    throw new TenantByoKeyRequiredError(tenantId);
  }
}
