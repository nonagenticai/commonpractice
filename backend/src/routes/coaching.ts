// src/routes/coaching.ts — the platform-onboarding coaching session.
//
// POST /api/coaching/session — for any signed-in CP user, mint the short-lived
// HS256 coaching JWT the commonpractice-coaching gateway verifies (same scheme
// as book-fulfillment's mintCoachingJwt) and hand the SPA the gateway URL to
// post it to. Context is `platform-onboarding`; rid is the CP user id; lang is
// the user's CP locale (stored preference, else Accept-Language). The gateway
// resumes the user's live conversation for (ctx, rid), so opening this page
// again continues the same onboarding conversation rather than starting over.
import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, users } from '../db/client';
import { validateAuth } from '../middleware/auth';
import { coachingConfig } from '../config';
import { negotiateLocale } from '../utils/locale';
import { jsonResponse, route, HttpError } from '../utils/http';
import type { Router } from '../utils/router';

export const COACHING_CONTEXT = 'platform-onboarding';
/** The gateway's JWT TTL; it is spent immediately by the SPA (POST /api/sessions). */
const JWT_TTL_SECONDS = 300;

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Mint an HS256 coaching JWT. Mirrors book-fulfillment `src/tokens.ts`
 * (mintCoachingJwt): base64url(header).base64url(payload).base64url(HMAC-SHA256).
 * `tok` is carried for parity with the gateway's claim set.
 */
export function mintCoachingJwt(args: {
  rid: string;
  ctx: string;
  lang: string;
  secret: string;
  nowSec?: number;
  ttlSec?: number;
}): string {
  const now = args.nowSec ?? Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      rid: args.rid,
      tok: `cp:${args.rid}`,
      ctx: args.ctx,
      lang: args.lang,
      iat: now,
      exp: now + (args.ttlSec ?? JWT_TTL_SECONDS),
    }),
  );
  const sig = createHmac('sha256', args.secret)
    .update(`${header}.${claims}`)
    .digest('base64url');
  return `${header}.${claims}.${sig}`;
}

const startCoaching = route(async (req) => {
  const user = await validateAuth(req);
  const cfg = coachingConfig();
  if (!cfg.enabled) {
    throw new HttpError(503, 'coaching_not_configured', 'Coaching is not configured');
  }
  const [row] = await db
    .select({ locale: users.locale })
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);
  const language = negotiateLocale(req, row?.locale);
  const coachingJwt = mintCoachingJwt({
    rid: user.id,
    ctx: COACHING_CONTEXT,
    lang: language,
    secret: cfg.jwtSecret,
  });
  return jsonResponse({
    coaching_jwt: coachingJwt,
    // The SPA posts this URL directly (cross-origin): it is the gateway's
    // POST /api/sessions endpoint. Its CORS allow-list must include this origin.
    coaching_url: cfg.apiUrl,
    language,
  });
});

export function registerCoachingRoutes(router: Router): void {
  router.add('POST', '/api/coaching/session', startCoaching);
}
