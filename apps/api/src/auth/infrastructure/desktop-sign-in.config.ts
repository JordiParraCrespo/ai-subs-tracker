import { DESKTOP_BROWSER_SIGN_IN } from '@flama/shared/desktop';
import type { BetterAuthPlugin } from 'better-auth';
import { createAuthEndpoint } from 'better-auth/api';
import { z } from 'zod';

/**
 * Social sign-in for the desktop app, which cannot do it in its own window.
 *
 * The desktop screens live on `app://resetowl` and sign in with a bearer
 * token, and Google refuses to sign anyone in inside an embedded browser. So
 * the desktop app opens the person's own browser at `/desktop/sign-in/start`,
 * where the whole provider round-trip happens first-party to the API (its
 * state cookie included), and listens on a loopback port for the outcome:
 *
 * 1. `start` begins the round-trip exactly as `POST /sign-in/social` would,
 *    with the same `requestSignUp` rule, and sends the browser to the
 *    provider. Both of its return addresses are `complete`.
 * 2. `complete` turns the session the callback just set into a one-time token
 *    (three minutes, single use: the `oneTimeToken` plugin), takes the session
 *    cookie back out of the browser, and redirects to
 *    `http://127.0.0.1:<port>/resetowl/sign-in` with the token and the nonce
 *    the desktop app chose. A failed round-trip goes there with its error code.
 * 3. The desktop app checks the nonce and exchanges the token at
 *    `POST /one-time-token/verify` for its bearer token.
 *
 * The session token itself never appears in a URL, and the redirect can only
 * ever reach the loopback address of the machine whose browser holds the
 * session.
 */

/** What the plugin calls on the auth instance it is part of. */
export interface DesktopSignInApi {
  signInSocial(args: {
    body: {
      provider: string;
      callbackURL: string;
      errorCallbackURL: string;
      requestSignUp: boolean;
      disableRedirect: boolean;
    };
    headers: Headers;
    returnHeaders: true;
  }): Promise<{ headers: Headers; response: { url?: string } }>;
  generateOneTimeToken(args: { headers: Headers }): Promise<{ token: string }>;
}

/** The loopback page the desktop app listens on; `port` is its own. */
export function desktopLoopbackUrl(port: number): string {
  return `http://127.0.0.1:${port}${DESKTOP_BROWSER_SIGN_IN.loopbackPath}`;
}

const handoff = {
  // An unprivileged port: the desktop app asks the system for a free one.
  port: z.coerce.number().int().min(1024).max(65535),
  // Chosen by the desktop app per attempt, so it can tell its own answer
  // from anything else that reaches the port.
  nonce: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
};

const startQuery = z.object({
  ...handoff,
  provider: z.string().min(1).max(64),
  intent: z.enum(['sign-in', 'sign-up']).default('sign-in'),
});

const completeQuery = z.object({
  ...handoff,
  // Better Auth appends `error` (and sometimes `error_description`) to the
  // error callback; the code is what the screens translate.
  error: z.string().max(200).optional(),
});

function redirect(location: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 302, headers });
}

function toLoopback(port: number, params: Record<string, string>): string {
  const url = new URL(desktopLoopbackUrl(port));
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

/** Better Auth's error code as it came back: letters, digits and underscores, or a generic one. */
function errorCode(raw: string): string {
  return /^[a-z0-9_]{1,64}$/i.test(raw) ? raw : 'sign_in_failed';
}

/**
 * `api` is read on each request, so the plugin can be part of the very
 * instance it calls.
 */
export const desktopSignIn = (api: () => DesktopSignInApi) =>
  ({
    id: 'resetowl-desktop-sign-in',
    endpoints: {
      desktopSignInStart: createAuthEndpoint(
        '/desktop/sign-in/start',
        { method: 'GET', query: startQuery },
        async (ctx) => {
          const { port, nonce, provider, intent } = ctx.query;
          const complete = new URL(`${ctx.context.baseURL}/desktop/sign-in/complete`);
          complete.searchParams.set('port', String(port));
          complete.searchParams.set('nonce', nonce);

          try {
            const { headers, response } = await api().signInSocial({
              body: {
                provider,
                callbackURL: complete.toString(),
                errorCallbackURL: complete.toString(),
                // As on the web: only the register screen may create an
                // account from a provider identity (`signInPolicy`).
                requestSignUp: intent === 'sign-up',
                disableRedirect: true,
              },
              headers: ctx.headers ?? new Headers(),
              returnHeaders: true,
            });
            if (!response.url) throw new Error('No authorization URL');
            // The state cookie has to land in this browser, the one the
            // provider sends back to the callback.
            return redirect(response.url, headers.getSetCookie());
          } catch (error) {
            ctx.context.logger.error('Desktop sign-in could not start', error);
            return redirect(
              toLoopback(port, {
                nonce,
                error:
                  provider in ctx.context.socialProviders ? 'sign_in_failed' : 'provider_not_found',
              }),
            );
          }
        },
      ),
      desktopSignInComplete: createAuthEndpoint(
        '/desktop/sign-in/complete',
        { method: 'GET', query: completeQuery },
        async (ctx) => {
          const { port, nonce, error } = ctx.query;
          if (error) return redirect(toLoopback(port, { nonce, error: errorCode(error) }));

          let token: string;
          try {
            ({ token } = await api().generateOneTimeToken({
              headers: ctx.headers ?? new Headers(),
            }));
          } catch {
            // No session: the callback did not sign anyone in.
            return redirect(toLoopback(port, { nonce, error: 'sign_in_failed' }));
          }

          // The session now belongs to the desktop app; the browser that
          // carried it there does not keep a copy.
          const { name, attributes } = ctx.context.authCookies.sessionToken;
          const expired = [
            `${name}=`,
            'Max-Age=0',
            `Path=${attributes.path ?? '/'}`,
            'HttpOnly',
            `SameSite=${attributes.sameSite ?? 'Lax'}`,
            ...(attributes.secure ? ['Secure'] : []),
            ...(attributes.domain ? [`Domain=${attributes.domain}`] : []),
          ].join('; ');

          return redirect(toLoopback(port, { nonce, token }), [expired]);
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
