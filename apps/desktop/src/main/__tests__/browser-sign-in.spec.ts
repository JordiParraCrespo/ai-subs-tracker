import { DESKTOP_BROWSER_SIGN_IN } from '@flama/shared/desktop';
import { describe, expect, it, vi } from 'vitest';
import { readLoopbackAnswer, startBrowserSignIn } from '../browser-sign-in';

/**
 * Social sign-in in the system browser: the app listens on a loopback port
 * for one attempt, takes only the answer carrying that attempt's nonce, and
 * always ends (answer, cancel or timeout) with its listener closed.
 */

const page = () => ({ title: 'Done', body: 'Go back' });

/** Starts an attempt and returns the URL it opened in the "browser". */
async function start(timeoutMs?: number) {
  let opened = '';
  const openExternal = vi.fn(async (url: string) => {
    opened = url;
  });
  const attempt = startBrowserSignIn('google', 'sign-up', {
    apiUrl: 'https://api.example.com',
    openExternal,
    page,
    timeoutMs,
  });
  await vi.waitFor(() => expect(openExternal).toHaveBeenCalled());
  const url = new URL(opened);
  const loopback = (params: Record<string, string>) =>
    `http://127.0.0.1:${url.searchParams.get('port')}${DESKTOP_BROWSER_SIGN_IN.loopbackPath}?${new URLSearchParams(params)}`;
  return { attempt, url, nonce: url.searchParams.get('nonce') ?? '', loopback };
}

describe('browser sign-in', () => {
  it('opens the API start page with the provider, the intent, its port and a nonce', async () => {
    const { attempt, url, nonce } = await start();

    expect(url.origin + url.pathname).toBe(
      `https://api.example.com${DESKTOP_BROWSER_SIGN_IN.startPath}`,
    );
    expect(url.searchParams.get('provider')).toBe('google');
    expect(url.searchParams.get('intent')).toBe('sign-up');
    expect(Number(url.searchParams.get('port'))).toBeGreaterThan(1023);
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{32,}$/);
    attempt.cancel();
  });

  it('resolves with the token the browser brings back, and stops listening', async () => {
    const { attempt, nonce, loopback } = await start();

    const answer = await fetch(loopback({ nonce, token: 'one-time' }));
    expect(answer.status).toBe(200);
    expect(await answer.text()).toContain('Go back');
    await expect(attempt.result).resolves.toEqual({ token: 'one-time' });
    await expect(fetch(loopback({ nonce, token: 'again' }))).rejects.toThrow();
  });

  it('ignores an answer with another nonce', async () => {
    const { attempt, nonce, loopback } = await start();

    const forged = await fetch(loopback({ nonce: 'x'.repeat(43), token: 'attacker' }));
    expect(forged.status).toBe(404);
    await fetch(loopback({ nonce, error: 'signup_disabled' }));
    await expect(attempt.result).resolves.toEqual({ error: 'signup_disabled' });
  });

  it('gives up after the timeout, and when another attempt replaces it', async () => {
    const timed = await start(20);
    await expect(timed.attempt.result).resolves.toEqual({ error: 'timeout' });

    const replaced = await start();
    replaced.attempt.cancel();
    await expect(replaced.attempt.result).resolves.toEqual({ error: 'cancelled' });
  });

  it('reads only well-formed answers on its own path', () => {
    const nonce = 'n'.repeat(43);
    const path = DESKTOP_BROWSER_SIGN_IN.loopbackPath;
    expect(readLoopbackAnswer(`/elsewhere?nonce=${nonce}&token=t`, nonce)).toBeNull();
    expect(readLoopbackAnswer(`${path}?nonce=${nonce}&token=a%20b`, nonce)).toEqual({
      error: 'sign_in_failed',
    });
    expect(readLoopbackAnswer(`${path}?nonce=${nonce}&error=%3Cscript%3E`, nonce)).toEqual({
      error: 'sign_in_failed',
    });
  });
});
