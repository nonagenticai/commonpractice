// csp.config.test.ts — pins the origins the ENFORCED Content-Security-Policy allows the browser to call.
//
// ⛔ THE DEFECT THIS PINS. The CSP is emitted by SvelteKit from `vite.config.ts` (`sveltekit({ csp })`)
// on every shell response, not by `hooks.server.ts`. A missing origin does not fail the build or any
// DOM test: the browser alone refuses the cross-origin request, so the page renders and simply cannot
// connect. That happened to `/coaching`: it POSTs to the coaching gateway's `/api/sessions`
// (`https://coaching.nonagentic.ai` during the transition, moving to `https://books.nonagentic.ai`)
// and streams SSE from there, while `connect-src` listed only `'self'` and Keycloak.
//
// The config is read as TEXT rather than imported, for the same reason as
// `lib/i18n/paraglide-strategy-parity.test.ts`: importing `vite.config.ts` in vitest drags in the
// SvelteKit and Tailwind plugins to compare a literal. Expected values are restated here
// independently, so editing the config shows up as a RED test that a human must agree with.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Extract the quoted entries of one CSP directive from vite.config.ts. */
function directiveFromViteConfig(name: string): string[] {
	const src = readFileSync(`${root}/vite.config.ts`, 'utf8');
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const m = new RegExp(`['"]${escaped}['"]\\s*:\\s*\\[([^\\]]*)\\]`).exec(src);
	// NON-VACUITY: a reshaped config (a variable, a spread, a different key) would otherwise parse
	// as [] and every assertion below would compare [] to [] and pass.
	expect(m, `could not find a literal \`'${name}': [...]\` in vite.config.ts — this guard is blind`).not.toBeNull();
	const parsed = [...m![1]!.matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]!);
	expect(parsed.length, `vite.config.ts declares an EMPTY ${name} list — parse failed`).toBeGreaterThan(0);
	return parsed;
}

describe('the enforced CSP connect-src allows every cross-origin the app calls', () => {
	it('⛔ contains exactly self, Keycloak, and both coaching session origins', () => {
		// Exact set equality (not presence): an origin removed is the regression, and an unexpected
		// extra origin is a deliberate widening that must be reviewed here too. Order is immaterial
		// in a CSP source list, so compare as sets. `'self'` covers `/api/*` (including
		// `/api/coaching/session`) and `https://commonpractice-app.nonagentic.ai` is the app itself.
		// Both `coaching.nonagentic.ai` (current/transition) and `books.nonagentic.ai` (full-move
		// target) must stay allowed.
		const actual = directiveFromViteConfig('connect-src');
		const expected = [
			'self',
			'https://auth.nonagentic.ai',
			'https://coaching.nonagentic.ai',
			'https://books.nonagentic.ai'
		];
		expect(new Set(actual), 'connect-src drifted from the app real-origin list').toEqual(new Set(expected));
		expect(actual).toHaveLength(expected.length);
	});

	it('⛔ both coaching session origins are exact https origins, not wildcards or bare tokens', () => {
		// A wildcard like `https://*.nonagentic.ai` would silently permit every future subdomain and
		// is not what was approved; pin the exact origins.
		const connectSrc = directiveFromViteConfig('connect-src');
		expect(connectSrc).toContain('https://coaching.nonagentic.ai');
		expect(connectSrc).toContain('https://books.nonagentic.ai');
		expect(connectSrc.some((v) => v.includes('*'))).toBe(false);
	});
});
