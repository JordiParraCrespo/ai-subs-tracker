import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { bearer, oneTimeToken } from 'better-auth/plugins';
import { describe, expect, it } from 'vitest';
import {
  type DesktopSignInApi,
  desktopLoopbackUrl,
  desktopSignIn,
} from '../infrastructure/desktop-sign-in.config';

/**
 * The desktop app's social sign-in, through a real Better Auth instance: the
 * browser leg starts at the provider with its state cookie, and ends on the
 * desktop app's loopback port with a single-use token (or an error) and
 * nothing else — never the session token, never anywhere but 127.0.0.1.
 */

const BASE = 'http://localhost:3001';
const PORT = 49152;
const NONCE = 'n'.repeat(32);

function makeAuth() {
  const db: Record<string, unknown[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const auth = betterAuth({
    baseURL: BASE,
    basePath: '/api/auth',
    secret: 'a-test-secret-that-is-long-enough-1234',
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    socialProviders: { google: { clientId: 'id', clientSecret: 'secret' } },
    plugins: [bearer(), oneTimeToken({ disableClientRequest: true }), desktopSignIn(api)],
  });
  function api(): DesktopSignInApi {
    return auth.api;
  }
  return auth;
}

const get = (auth: ReturnType<typeof makeAuth>, path: string, cookie?: string) =>
  auth.handler(new Request(`${BASE}/api/auth${path}`, { headers: cookie ? { cookie } : {} }));

const query = (params: Record<string, string>) =>
  new URLSearchParams({ port: String(PORT), nonce: NONCE, ...params }).toString();

describe('desktop sign-in', () => {
  it('starts at the provider, with the state cookie set in the browser', async () => {
    const response = await get(
      makeAuth(),
      `/desktop/sign-in/start?${query({ provider: 'google' })}`,
    );

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.host).toBe('accounts.google.com');
    // The provider sends the browser back to the API's own callback…
    expect(location.searchParams.get('redirect_uri')).toBe(`${BASE}/api/auth/callback/google`);
    // …and the state that callback checks travels in this browser's cookies.
    expect(response.headers.getSetCookie().length).toBeGreaterThan(0);
  });

  it('sends an unknown provider back to the desktop app as an error', async () => {
    const response = await get(makeAuth(), `/desktop/sign-in/start?${query({ provider: 'nope' })}`);

    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin + location.pathname).toBe(desktopLoopbackUrl(PORT));
    expect(location.searchParams.get('error')).toBe('provider_not_found');
    expect(location.searchParams.get('nonce')).toBe(NONCE);
  });

  it('refuses a port or nonce it could not hand back safely', async () => {
    const auth = makeAuth();
    const badPort = await get(
      auth,
      `/desktop/sign-in/start?${query({ provider: 'google', port: '80' })}`,
    );
    const badNonce = await get(
      auth,
      `/desktop/sign-in/start?${query({ provider: 'google', nonce: 'x' })}`,
    );

    expect(badPort.status).toBe(400);
    expect(badNonce.status).toBe(400);
  });

  it("forwards the provider round-trip's error code to the desktop app", async () => {
    const response = await get(
      makeAuth(),
      `/desktop/sign-in/complete?${query({ error: 'signup_disabled' })}`,
    );

    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin + location.pathname).toBe(desktopLoopbackUrl(PORT));
    expect(location.searchParams.get('error')).toBe('signup_disabled');
    expect(location.searchParams.has('token')).toBe(false);
  });

  it('reports a failure when the browser holds no session', async () => {
    const response = await get(makeAuth(), `/desktop/sign-in/complete?${query({})}`);

    const location = new URL(response.headers.get('location') ?? '');
    expect(location.searchParams.get('error')).toBe('sign_in_failed');
  });

  it("hands the browser's session over as a one-time token and clears it from the browser", async () => {
    const auth = makeAuth();
    const signUp = await auth.api.signUpEmail({
      body: { email: 'a@example.com', password: 'password-1234', name: 'A' },
      returnHeaders: true,
    });
    const sessionCookie = signUp.headers.getSetCookie()[0].split(';')[0];

    const response = await get(auth, `/desktop/sign-in/complete?${query({})}`, sessionCookie);

    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin + location.pathname).toBe(desktopLoopbackUrl(PORT));
    expect(location.searchParams.get('nonce')).toBe(NONCE);
    const token = location.searchParams.get('token') ?? '';
    // Not the session token itself: that never appears in a URL.
    expect(token).not.toBe(signUp.response.token);
    expect(response.headers.getSetCookie().some((c) => /Max-Age=0/.test(c))).toBe(true);

    // The desktop app redeems it once for its bearer token.
    const verify = await auth.handler(
      new Request(`${BASE}/api/auth/one-time-token/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    );
    expect(verify.status).toBe(200);
    expect(verify.headers.get('set-auth-token')).toBeTruthy();

    const again = await auth.handler(
      new Request(`${BASE}/api/auth/one-time-token/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    );
    expect(again.status).toBe(400);
  });

  it('does not let a client mint a one-time token from its own session', async () => {
    const auth = makeAuth();
    const signUp = await auth.api.signUpEmail({
      body: { email: 'b@example.com', password: 'password-1234', name: 'B' },
      returnHeaders: true,
    });
    const sessionCookie = signUp.headers.getSetCookie()[0].split(';')[0];

    const response = await get(auth, '/one-time-token/generate', sessionCookie);

    expect(response.status).toBe(400);
  });
});
