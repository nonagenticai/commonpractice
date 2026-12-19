import adapter from '@sveltejs/adapter-node';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

declare const process: { env: Record<string, string | undefined> };

// Dev-only backend proxy. Production uses frontend/server.js which owns the same
// forwarding rule. Backend runs on 8790 (Session 0 port assignment).
const backend = process.env.CP_BACKEND_URL || 'http://localhost:8790';

export default defineConfig({
	plugins: [
		tailwindcss(),
		paraglideVitePlugin({
			project: './project.inlang',
			outdir: './src/lib/paraglide',
			strategy: ['localStorage', 'cookie', 'preferredLanguage', 'baseLocale'],
			cookieName: 'PARAGLIDE_LOCALE'
		}),
		// SvelteKit configuration lives here since kit 3 — `svelte.config.js` is no
		// longer supported (https://svelte.dev/e/kit/config_file_unsupported).
		sveltekit({
			// Kit 3 removed the built-in `$lib` alias; this is kit's own documented
			// compatibility path (`module_removed_lib`), avoiding a repo-wide rewrite
			// to `#lib` subpath imports.
			alias: { $lib: 'src/lib' },
			preprocess: vitePreprocess(),
			adapter: adapter({ out: 'build' }),
			// Enforcing CSP (owner-approved phase 2; supersedes the old "deliberately
			// absent" rationale in src/hooks.server.ts). `mode: 'auto'` lets kit add a
			// per-response nonce to the scripts it renders on dynamically rendered pages
			// (this app is an SPA, but adapter-node still renders the shell per request);
			// prerendered pages, if any are added later, get hashes instead.
			//
			// Directives are derived from this app's real origins, not copied blind:
			//  • `fonts.googleapis.com` — the only external stylesheet, linked in app.html.
			//  • `fonts.gstatic.com` — where that stylesheet loads the font files from.
			//  • `auth.nonagentic.ai` — VITE_KEYCLOAK_URL; keycloak-js exchanges the auth
			//    code and refreshes tokens there. `/api/*` is same-origin ('self').
			//  • `coaching.nonagentic.ai` — the current commonpractice-coaching gateway;
			//    `/coaching` opens the session and streams turns to it cross-origin. Kept
			//    during the transition to book-fulfillment.
			//  • `books.nonagentic.ai` — book-fulfillment's replacement session endpoints
			//    (`/api/sessions`, same path contract) that `/coaching` is moving to.
			//    The CP backend's `/api/coaching/session` call stays same-origin ('self').
			// No iframes are used (keycloak-js runs with `checkLoginIframe: false`), so no
			// frame-src is needed; frame-ancestors 'self' mirrors the X-Frame-Options floor
			// in hooks.server.ts. No websocket use exists in app code.
			//
			// `style-src 'unsafe-inline'` is load-bearing: app.html has a `style` attribute
			// on the body wrapper, Svelte sets transition styles inline, and CodeMirror /
			// xyflow inject styles at runtime. Because 'unsafe-inline' is present, kit does
			// NOT add a style nonce (which would nullify it) — see kit's csp.js.
			//
			// report-uri/report-to are accepted by kit's CspDirectives type but omitted:
			// the app has no report collector. The gateway's Report-Only header is
			// superseded by this enforcing one.
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self', 'unsafe-inline', 'https://fonts.googleapis.com'],
					'img-src': ['self', 'data:'],
					'font-src': ['self', 'data:', 'https://fonts.gstatic.com'],
					'connect-src': [
						'self',
						'https://auth.nonagentic.ai',
						'https://coaching.nonagentic.ai',
						'https://books.nonagentic.ai'
					],
					'worker-src': ['self', 'blob:'],
					'object-src': ['none'],
					'base-uri': ['self'],
					'frame-ancestors': ['self'],
					'form-action': ['self']
				}
			},
			// Poll /_app/version.json so a tab left open across a deploy learns a new
			// build shipped (drives the `updated` store; see +layout.svelte). The build
			// `version.name` defaults to a per-build timestamp, so it changes every deploy.
			version: { pollInterval: 60_000 }
		})
	],
	server: {
		port: 5174,
		strictPort: true,
		proxy: {
			'^/api/': {
				target: backend,
				changeOrigin: true,
				ws: true
			}
		}
	}
});
