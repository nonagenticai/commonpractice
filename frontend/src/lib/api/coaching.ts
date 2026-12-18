// src/lib/api/coaching.ts — the platform-onboarding coaching conversation API.
//
// CP's backend mints the short-lived coaching JWT (POST /api/coaching/session);
// the SPA then talks straight to the commonpractice-coaching gateway (cross-
// origin): open/resume the session with the JWT, stream turns with the session
// token the gateway returns. The gateway's reader contract is the same one the
// book-interview page uses.
import { authFetch } from './auth-fetch';
import { parseBody, nonJsonErrorMessage, detailsFrom } from './parse';
import { ApiError } from './blocks';

export { ApiError };

export interface CoachingStart {
	coaching_jwt: string;
	coaching_url: string;
	language: string;
}

export interface CoachingSession {
	session_id: string;
	session_token: string | null;
	opening_message?: string;
	messages?: { role: 'user' | 'assistant'; content: string }[];
	resumed?: boolean;
}

/** Ask CP's backend for a fresh coaching JWT + the gateway URL. */
export async function startCoachingSession(): Promise<CoachingStart> {
	const res = await authFetch('/api/coaching/session', { method: 'POST' });
	const text = await res.text();
	const body = parseBody(text);
	if (!res.ok) {
		throw new ApiError(
			res.status,
			body?.error ?? 'error',
			body?.message ?? body?.error ?? nonJsonErrorMessage(res, text),
			detailsFrom(body)
		);
	}
	return body as CoachingStart;
}

/** The gateway base URL from its session URL (`…/api/sessions` → `…`). */
export function coachingBaseUrl(sessionUrl: string): string {
	return sessionUrl.replace(/\/api\/sessions\/?$/, '');
}

/** Open (or resume) the coaching session with the minted JWT. */
export async function openCoachingSession(start: CoachingStart): Promise<CoachingSession> {
	const res = await fetch(start.coaching_url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ coaching_jwt: start.coaching_jwt })
	});
	if (!res.ok) throw new Error(`coaching ${res.status}`);
	return (await res.json()) as CoachingSession;
}
