// src/lib/admin/tenant-labels.test.ts — the shared tenant copy: one explanation per BYO posture,
// and the system-tenant decision that must survive a new frontend talking to an old backend.
import { describe, it, expect, vi } from 'vitest';

vi.mock('$lib/paraglide/messages', async () => {
	const { readFileSync } = await import('node:fs');
	const { resolve } = await import('node:path');
	const catalog = JSON.parse(readFileSync(resolve(process.cwd(), 'messages/en.json'), 'utf8')) as Record<string, unknown>;
	const mod: Record<string, unknown> = {};
	for (const key of Object.keys(catalog)) if (key !== '$schema') mod[key] = () => key;
	return mod;
});

import { BYO_MODE_HELP, BYO_MODE_LABEL, isSystemTenantRow, SYSTEM_TENANT_ID } from './tenant-labels';
import { planByoMode } from './billing-terms';

describe('the LLM-access copy', () => {
	it('every posture a plan can give has its OWN label and explanation', () => {
		// The two values of backend services/plan-posture.ts `ByoMode`.
		const modes = [planByoMode('byo'), planByoMode('local-llm')];
		expect(Object.keys(BYO_MODE_LABEL).sort()).toEqual([...modes].sort());
		expect(Object.keys(BYO_MODE_HELP).sort()).toEqual([...modes].sort());
		expect(new Set(modes.map((mode) => BYO_MODE_HELP[mode]())).size, 'two postures share one explanation').toBe(2);
		expect(new Set(modes.map((mode) => BYO_MODE_LABEL[mode]())).size, 'two postures share one label').toBe(2);
	});
});

describe('the expiry help says what the editor SENDS', () => {
	// ⛔ `dateInputToIso` sends LOCAL MIDNIGHT AT THE START of the picked day, and the backend calls a
	// licence expired once `expiresAt <= now` (lib/license-status.ts). So the picked day is already
	// blocked. The help said "After this day everyone … is blocked", i.e. one day too generous —
	// an operator picking a customer's last paid day cut them off a day early.
	it('the instant is the START of the chosen day, and the copy says so', async () => {
		const { dateInputToIso } = await import('./licence-terms');
		expect(dateInputToIso('2026-10-20')).toBe(new Date(2026, 9, 20, 0, 0, 0).toISOString());
		const { readFileSync } = await import('node:fs');
		const { resolve } = await import('node:path');
		const en = JSON.parse(readFileSync(resolve(process.cwd(), 'messages/en.json'), 'utf8')) as Record<string, string>;
		const help = en.admin_tenants_expires_help!;
		expect(help).not.toMatch(/after this day/i);
		expect(help).toMatch(/ends as this day begins/);
	});
});

describe('the retired "platform only" posture', () => {
	// No plan yields it, so no catalog may still offer or explain it.
	it('has no copy left, in any locale', async () => {
		const { readFileSync, readdirSync } = await import('node:fs');
		const { resolve } = await import('node:path');
		const dir = resolve(process.cwd(), 'messages');
		const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
		expect(files.length).toBe(8);
		for (const f of files) {
			const cat = JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as Record<string, string>;
			expect(Object.keys(cat).filter((k) => /byo.*platform_only|byo_locked|byo_disabled/.test(k)), f).toEqual([]);
		}
	});
});

describe('isSystemTenantRow', () => {
	it('the backend flag wins', () => {
		expect(isSystemTenantRow({ id: 't-1', isSystemTenant: true })).toBe(true);
		expect(isSystemTenantRow({ id: SYSTEM_TENANT_ID, isSystemTenant: false })).toBe(false);
	});

	it('⛔ without the flag (an older backend mid-roll) the nil UUID is still recognised', () => {
		expect(isSystemTenantRow({ id: SYSTEM_TENANT_ID })).toBe(true);
		expect(isSystemTenantRow({ id: SYSTEM_TENANT_ID.toUpperCase() })).toBe(true);
		expect(isSystemTenantRow({ id: '00000000-0000-0000-0000-000000000001' })).toBe(false);
	});
});
