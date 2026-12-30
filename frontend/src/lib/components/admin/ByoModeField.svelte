<script lang="ts">
	// The "LLM access" field, shared by the create form ((platform)/tenants) and the licence editor
	// ((platform)/tenants/[id]). Read-only: the posture is a pure function of the selected plan
	// (`planByoMode`), so the text follows the plan select and nothing is ever sent for it.
	import * as m from '$lib/paraglide/messages';
	import { planByoMode } from '$lib/admin/billing-terms';
	import { BYO_MODE_HELP, BYO_MODE_LABEL } from '$lib/admin/tenant-labels';

	let {
		id,
		testid,
		planCode
	}: {
		/** id of the read-only text; the label and hint ids derive from it. */
		id: string;
		/** data-testid prefix, e.g. `licence` → `licence-byo-value`, `licence-byo-help`, … */
		testid: string;
		/** The plan selected in the form. */
		planCode: string;
	} = $props();

	const mode = $derived(planByoMode(planCode));
</script>

<span class="label" id="{id}-label">{m.admin_tenants_byo_label()}</span>
<p class="readonly-value" {id} aria-labelledby="{id}-label" aria-describedby="{id}-fixed"
	data-testid="{testid}-byo-value">{BYO_MODE_LABEL[mode]()}</p>
<span class="hint" id="{id}-fixed" data-testid="{testid}-byo-fixed">{m.admin_tenants_byo_fixed_by_plan()}</span>
<span class="hint byo-help" data-testid="{testid}-byo-help">{BYO_MODE_HELP[mode]()}</span>

<style>
	/* Mirrors the field styles of both tenant pages (their styles are component-scoped). */
	.label { font-size: 12.5px; font-weight: 600; color: var(--c-ink); margin-bottom: 6px; }
	.readonly-value { font-size: 13.5px; color: var(--c-ink); margin: 0; padding: 9px 0; }
	.hint { font-size: 11px; color: var(--c-muted); margin: 4px 0 0; line-height: 1.45; }
	.byo-help { max-width: 760px; }
</style>
