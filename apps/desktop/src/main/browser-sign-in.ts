import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  type BrowserSignInIntent,
  type BrowserSignInResult,
  DESKTOP_BROWSER_SIGN_IN,
} from '@flama/shared/desktop';

/**
 * Social sign-in (Google) in the person's own browser.
 *
 * The provider will not sign anyone in inside the app's window, and the
 * window may not leave its own origin anyway, so the round-trip runs in the
 * system browser and the API hands the outcome back on a loopback port:
 *
 * 1. listen on `127.0.0.1`, on a port the system picks, for this attempt only;
 * 2. open the browser at the API's `desktop/sign-in/start` with that port and
 *    a random nonce;
 * 3. the API ends the round-trip by redirecting the browser to
 *    `http://127.0.0.1:<port>/resetowl/sign-in?nonce=…&token=…` (or `error=`);
 *    an answer with another nonce is ignored, so nothing else that finds the
 *    port can sign the app in;
 * 4. the browser is shown a page saying to go back to the app, and the token —
 *    single use, three minutes — goes to the screens, which redeem it for the
 *    session (`POST /api/auth/one-time-token/verify`).
 *
 * The listener closes on the first valid answer, on `cancel()` (another
 * attempt started) or after `timeoutMs`.
 */

export interface BrowserSignInDeps {
  apiUrl: string;
  /** Opens a URL in the system browser. */
  openExternal(url: string): Promise<void>;
  /** The page the browser is left on, in the language the screens show. */
  page(outcome: 'signed-in' | 'failed'): { title: string; body: string };
  timeoutMs?: number;
}

export interface BrowserSignIn {
  result: Promise<BrowserSignInResult>;
  cancel(): void;
}

/** How long the browser has to come back: a person may need to pick an account or type a password. */
export const BROWSER_SIGN_IN_TIMEOUT_MS = 5 * 60_000;

const TOKEN_RE = /^[A-Za-z0-9_-]{1,256}$/;
const ERROR_RE = /^[a-z0-9_]{1,64}$/i;

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

function renderPage({ title, body }: { title: string; body: string }): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>ResetOwl</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    background: #0b0b0c; color: #ededed; }
  main { max-width: 26rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.375rem; font-weight: 600; margin: 0 0 .5rem; }
  p { margin: 0; color: #a1a1a1; }
</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p></main></body></html>`;
}

/** The answer the API sent the browser back with, or null when it is not this attempt's. */
export function readLoopbackAnswer(
  requestUrl: string | undefined,
  nonce: string,
): BrowserSignInResult | null {
  if (!requestUrl) return null;
  const url = new URL(requestUrl, 'http://127.0.0.1');
  if (url.pathname !== DESKTOP_BROWSER_SIGN_IN.loopbackPath) return null;
  if (url.searchParams.get('nonce') !== nonce) return null;
  const token = url.searchParams.get('token');
  if (token !== null) return TOKEN_RE.test(token) ? { token } : { error: 'sign_in_failed' };
  const error = url.searchParams.get('error') ?? '';
  return { error: ERROR_RE.test(error) ? error : 'sign_in_failed' };
}

export function startBrowserSignIn(
  provider: string,
  intent: BrowserSignInIntent,
  deps: BrowserSignInDeps,
): BrowserSignIn {
  const nonce = randomBytes(32).toString('base64url');
  let settle: (result: BrowserSignInResult) => void = () => {};
  const result = new Promise<BrowserSignInResult>((resolve) => {
    settle = resolve;
  });

  let done = false;
  const server = createServer((req, res) => {
    const answer = req.method === 'GET' ? readLoopbackAnswer(req.url, nonce) : null;
    if (!answer || done) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    res
      .writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
        'referrer-policy': 'no-referrer',
      })
      .end(renderPage(deps.page('token' in answer ? 'signed-in' : 'failed')), () => finish(answer));
  });

  const timer = setTimeout(
    () => finish({ error: 'timeout' }),
    deps.timeoutMs ?? BROWSER_SIGN_IN_TIMEOUT_MS,
  );

  function finish(answer: BrowserSignInResult) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    settle(answer);
  }

  server.on('error', () => finish({ error: 'sign_in_failed' }));
  server.listen(0, '127.0.0.1', () => {
    if (done) return;
    const { port } = server.address() as AddressInfo;
    const start = new URL(DESKTOP_BROWSER_SIGN_IN.startPath, deps.apiUrl);
    start.search = new URLSearchParams({
      provider,
      intent,
      port: String(port),
      nonce,
    }).toString();
    deps.openExternal(start.toString()).catch(() => finish({ error: 'browser_unavailable' }));
  });

  return { result, cancel: () => finish({ error: 'cancelled' }) };
}
