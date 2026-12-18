// tests/coaching-session.test.ts — POST /api/coaching/session (platform-onboarding).
//
// CP mints the short-lived HS256 coaching JWT the commonpractice-coaching gateway
// verifies, with its own context (`platform-onboarding`) and the signed-in CP
// user's id as `rid`. These tests pin the claim set, the signature scheme (same
// HMAC construction the gateway's verifyCoachingJwt expects), locale negotiation,
// the fail-closed 503 when unconfigured, and that an unauthenticated caller is
// refused before anything is minted.
import { test, expect, afterEach } from 'bun:test';
import { createHmac } from 'node:crypto';
import { Router } from '../src/utils/router';
import { registerCoachingRoutes, mintCoachingJwt, COACHING_CONTEXT } from '../src/routes/coaching';
import { __setAuthOverridesForTests } from '../src/middleware/auth';
import { UnauthorizedError, type User } from '../src/types';

const SECRET = 'test-coaching-secret-do-not-use-in-prod';
const API_URL = 'https://coaching.nonagentic.ai/api/sessions';
const savedEnv = {
  COACHING_API_URL: process.env.COACHING_API_URL,
  COACHING_JWT_SECRET: process.env.COACHING_JWT_SECRET,
};

afterEach(() => {
  __setAuthOverridesForTests(undefined);
  if (savedEnv.COACHING_API_URL === undefined) delete process.env.COACHING_API_URL;
  else process.env.COACHING_API_URL = savedEnv.COACHING_API_URL;
  if (savedEnv.COACHING_JWT_SECRET === undefined) delete process.env.COACHING_JWT_SECRET;
  else process.env.COACHING_JWT_SECRET = savedEnv.COACHING_JWT_SECRET;
});

const router = new Router();
registerCoachingRoutes(router);

function decodePayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split('.');
  expect(parts).toHaveLength(3);
  const padded = parts[1]!.replace(/-/g, '+').replace(/_/g, '/') + '=='.slice((parts[1]!.length % 4) - 2);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as Record<string, unknown>;
}

function verify(jwt: string, secret: string): boolean {
  const [h, p, s] = jwt.split('.') as [string, string, string];
  const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
  return expected === s;
}

async function post(headers: Record<string, string> = {}): Promise<Response> {
  const matched = router.match('POST', '/api/coaching/session');
  if (!matched) throw new Error('route not registered');
  return matched.handler(
    new Request('http://localhost/api/coaching/session', { method: 'POST', headers }),
  );
}

const USER_ID = '00000000-0000-4000-8000-00000c0a0001';
const user: User = { id: USER_ID, email: 'coach-test@test', name: 'Coach Test', roles: ['member'] };

test('mintCoachingJwt signs the gateway claim set with HS256', () => {
  const now = 1_800_000_000;
  const jwt = mintCoachingJwt({
    rid: USER_ID,
    ctx: COACHING_CONTEXT,
    lang: 'nl',
    secret: SECRET,
    nowSec: now,
    ttlSec: 300,
  });
  expect(verify(jwt, SECRET)).toBe(true);
  expect(verify(jwt, 'another-secret')).toBe(false);
  expect(decodePayload(jwt)).toMatchObject({
    rid: USER_ID,
    ctx: 'platform-onboarding',
    lang: 'nl',
    iat: now,
    exp: now + 300,
  });
});

test('POST /api/coaching/session mints a platform-onboarding JWT for the signed-in user', async () => {
  process.env.COACHING_API_URL = API_URL;
  process.env.COACHING_JWT_SECRET = SECRET;
  __setAuthOverridesForTests({ validateAuth: async () => user });

  const res = await post({ 'accept-language': 'nl-NL,nl;q=0.9,en;q=0.5' });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { coaching_jwt: string; coaching_url: string; language: string };
  expect(body.coaching_url).toBe(API_URL);
  expect(body.language).toBe('nl');
  expect(verify(body.coaching_jwt, SECRET)).toBe(true);
  const claims = decodePayload(body.coaching_jwt);
  expect(claims.rid).toBe(USER_ID);
  expect(claims.ctx).toBe('platform-onboarding');
  expect(claims.lang).toBe('nl');
  expect(Number(claims.exp) - Number(claims.iat)).toBe(300);
});

test('defaults to English when no locale is available', async () => {
  process.env.COACHING_API_URL = API_URL;
  process.env.COACHING_JWT_SECRET = SECRET;
  __setAuthOverridesForTests({ validateAuth: async () => user });
  const res = await post();
  expect(res.status).toBe(200);
  expect(((await res.json()) as { language: string }).language).toBe('en');
});

test('fails closed with 503 when coaching is not configured', async () => {
  delete process.env.COACHING_JWT_SECRET;
  process.env.COACHING_API_URL = API_URL;
  __setAuthOverridesForTests({ validateAuth: async () => user });
  const res = await post();
  expect(res.status).toBe(503);
  expect(((await res.json()) as { error: string }).error).toBe('coaching_not_configured');
});

test('an unauthenticated caller is refused with 401 and no token is minted', async () => {
  process.env.COACHING_API_URL = API_URL;
  process.env.COACHING_JWT_SECRET = SECRET;
  __setAuthOverridesForTests({
    validateAuth: async () => {
      throw new UnauthorizedError('no bearer');
    },
  });
  const res = await post();
  expect(res.status).toBe(401);
  const body = (await res.json()) as Record<string, unknown>;
  expect(body.coaching_jwt).toBeUndefined();
});
