import { AccountEntity, type UsageReading } from '@flama/frontend-consumer';
import type { LimitWindow, SnapshotStatus } from '@flama/shared/schemas/accounts';
import { describe, expect, it } from 'vitest';
import { tokenmaxxRows, tokenmaxxSkipped } from '../lib/tokenmaxx-model';

const NOW = new Date('2026-11-07T12:00:00Z');

function reading(status: SnapshotStatus, windows: LimitWindow[]): UsageReading {
  return { capturedAt: NOW, source: 'poll', status, message: null, windows, extraUsage: null };
}

function account(id: string, latest: UsageReading | null): AccountEntity {
  return new AccountEntity(
    id,
    'claude-code',
    `ext-${id}`,
    `${id}@work.dev`,
    null,
    null,
    `${id}@work.dev`,
    null,
    null,
    null,
    null,
    null,
    false,
    20_000,
    false,
    null,
    false,
    null,
    false,
    null,
    new Date('2026-11-01T00:00:00Z'),
    latest,
    [],
  );
}

const weekly: LimitWindow = {
  key: 'seven_day',
  kind: 'weekly',
  label: 'Weekly',
  utilization: 40,
  resetsAt: '2026-11-10T00:00:00Z',
  windowMinutes: 10_080,
};
const session: LimitWindow = {
  key: 'five_hour',
  kind: 'session',
  label: 'Session (5h)',
  utilization: 12,
  resetsAt: '2026-11-07T14:00:00Z',
  windowMinutes: 300,
};

/**
 * Tokenmaxx ranks only accounts with a current weekly reading. A report
 * showed "1 of 1 matching" for someone tracking more: the rest had been
 * dropped without a word. Every tracked account is now either ranked or
 * listed as skipped with its reason, and a ranked row carries its session.
 */
describe('tokenmaxx model', () => {
  it('ranks an account with a weekly reading and carries its session use', () => {
    const [row] = tokenmaxxRows([account('a', reading('ok', [weekly, session]))], NOW);
    expect(row?.used).toBe(40);
    expect(row?.session).toBe(12);
    expect(row?.sessionHours).toBe(2);
  });

  it('reads a plan with no session window as weekly only', () => {
    const [row] = tokenmaxxRows([account('a', reading('ok', [weekly]))], NOW);
    expect(row?.session).toBeNull();
  });

  it('accounts for every tracked account: ranked or skipped with a reason', () => {
    const accounts = [
      account('ranked', reading('ok', [weekly, session])),
      account('sessionOnly', reading('ok', [session])),
      account('signedOut', reading('auth_expired', [weekly])),
      account('stale', reading('auth_stale', [weekly])),
      account('failed', reading('error', [])),
      account('neverRead', null),
    ];
    const ranked = tokenmaxxRows(accounts, NOW).map((row) => row.account.id);
    const skipped = tokenmaxxSkipped(accounts, NOW).map((row) => [row.account.id, row.reason]);
    expect(ranked).toEqual(['ranked']);
    expect(skipped).toEqual([
      ['sessionOnly', 'noWeekly'],
      ['signedOut', 'signin'],
      ['stale', 'stale'],
      ['failed', 'unreadable'],
      ['neverRead', 'noWeekly'],
    ]);
    expect(ranked.length + skipped.length).toBe(accounts.length);
  });

  it('keeps the session use of a skipped account so its row is not blank', () => {
    const [row] = tokenmaxxSkipped([account('s', reading('ok', [session]))], NOW);
    expect(row?.session).toBe(12);
  });
});
