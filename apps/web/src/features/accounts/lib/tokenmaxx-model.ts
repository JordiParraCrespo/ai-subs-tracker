import type { AccountEntity } from '@flama/frontend-consumer';
import type { ProviderId } from '@flama/shared/subscriptions';
import { accountMark, accountTitle } from './marks';

/**
 * The design's Tokenmaxx model, over each account's weekly window: where use
 * would be on an even pace (`expected`), the pace needed to use what is left
 * before the reset (`need`, %/h), and what the current pace would leave
 * unused at the reset (`waste`, and its share of the price).
 */
export type TokenmaxxStatus = 'limit' | 'expiring' | 'under' | 'hot' | 'track';
export type TokenmaxxGoal = 'expiring' | 'headroom' | 'value' | 'pace';

export interface TokenmaxxRow {
  account: AccountEntity;
  name: string;
  initials: string;
  color: string;
  used: number;
  left: number;
  hours: number;
  windowHours: number;
  expected: number;
  need: number;
  waste: number;
  wasteCents: number;
  status: TokenmaxxStatus;
  score: number;
  /** The current 5-hour session window's use, or null when the plan has none (weekly only). */
  session: number | null;
  /** Hours until that session window resets, when it reports one. */
  sessionHours: number | null;
}

/**
 * Why an account the person tracks is not in the ranking: its login wants a
 * sign-in, its reading is out of date or failed, or it has no weekly window
 * to rank it by (a plan that reports only a session window, or a hand-typed
 * reading whose week has lapsed).
 */
export type TokenmaxxSkipReason = 'signin' | 'stale' | 'unreadable' | 'noWeekly';

export interface TokenmaxxSkipped {
  account: AccountEntity;
  name: string;
  initials: string;
  color: string;
  reason: TokenmaxxSkipReason;
  /** The session window's use, when one is still current, so the row is not blank. */
  session: number | null;
}

function hoursTo(resetsAt: Date | string, now: Date): number {
  return Math.max(0, (new Date(resetsAt).getTime() - now.getTime()) / 3_600_000);
}

function sessionOf(
  account: AccountEntity,
  now: Date,
): { used: number; hours: number | null } | null {
  const session = account.currentWindow('session', now);
  if (!session || session.utilization === null) return null;
  return {
    used: Math.min(100, session.utilization),
    hours: session.resetsAt ? hoursTo(session.resetsAt, now) : null,
  };
}

/** Why `tokenmaxxRows` leaves this account out, or undefined when it ranks it. */
export function skipReason(account: AccountEntity, now: Date): TokenmaxxSkipReason | undefined {
  if (account.status === 'auth_expired' || account.status === 'no_credentials') return 'signin';
  if (account.status === 'auth_stale') return 'stale';
  if (account.status === 'error') return 'unreadable';
  const weekly = account.currentWindow('weekly', now);
  if (!weekly || weekly.utilization === null || !weekly.resetsAt) return 'noWeekly';
  if (account.status !== 'ok' && account.status !== 'rate_limited') return 'noWeekly';
  return undefined;
}

/** Every tracked account the ranking leaves out, and why, so none disappears unexplained. */
export function tokenmaxxSkipped(
  accounts: readonly AccountEntity[],
  now: Date,
): TokenmaxxSkipped[] {
  const skipped: TokenmaxxSkipped[] = [];
  for (const account of accounts) {
    const reason = skipReason(account, now);
    if (!reason) continue;
    const mark = accountMark(account);
    skipped.push({
      account,
      name: accountTitle(account),
      initials: mark.initials,
      color: mark.color,
      reason,
      session: sessionOf(account, now)?.used ?? null,
    });
  }
  return skipped;
}

export function tokenmaxxRows(accounts: readonly AccountEntity[], now: Date): TokenmaxxRow[] {
  const rows: TokenmaxxRow[] = [];
  for (const account of accounts) {
    // An expired hand-recorded reading says nothing about this week; what
    // is left out is listed by `tokenmaxxSkipped` instead.
    if (skipReason(account, now)) continue;
    const weekly = account.currentWindow('weekly', now);
    if (!weekly || weekly.utilization === null || !weekly.resetsAt) continue;
    const windowHours = (weekly.windowMinutes ?? 10_080) / 60;
    const hours = hoursTo(weekly.resetsAt, now);
    const used = Math.min(100, weekly.utilization);
    const elapsed = Math.max(1, windowHours - hours);
    const projected = Math.min(100, used + (used / elapsed) * hours);
    const left = Math.max(0, 100 - used);
    const need = left / Math.max(hours, 1);
    const expected = (elapsed / windowHours) * 100;
    const waste = Math.max(0, 100 - projected);
    const wasteCents = (account.monthlyPriceCents * (windowHours / 720) * waste) / 100;
    const status: TokenmaxxStatus =
      used >= 95
        ? 'limit'
        : hours <= 6 && left > 15
          ? 'expiring'
          : used < expected - 12
            ? 'under'
            : used > expected + 12
              ? 'hot'
              : 'track';
    const score =
      status === 'limit' ? -1 : left / Math.max(hours, 1) + (status === 'expiring' ? 100 : 0);
    const mark = accountMark(account);
    const session = sessionOf(account, now);
    rows.push({
      account,
      name: accountTitle(account),
      initials: mark.initials,
      color: mark.color,
      used,
      left,
      hours,
      windowHours,
      expected,
      need,
      waste,
      wasteCents,
      status,
      score,
      session: session?.used ?? null,
      sessionHours: session?.hours ?? null,
    });
  }
  return rows.sort((a, b) => b.score - a.score);
}

const GOAL_SCORE: Record<TokenmaxxGoal, (row: TokenmaxxRow) => number> = {
  expiring: (row) => row.score,
  headroom: (row) => row.left,
  value: (row) => (row.left * row.account.monthlyPriceCents) / (row.windowHours / 168),
  pace: (row) => -row.need,
};

/** The accounts the "Pick next for" filters allow, best first by the chosen goal. */
export function pickCandidates(
  rows: readonly TokenmaxxRow[],
  filters: { provider?: ProviderId; goal: TokenmaxxGoal; minLeft: number },
): TokenmaxxRow[] {
  return rows
    .filter(
      (row) =>
        row.status !== 'limit' &&
        (!filters.provider || row.account.provider === filters.provider) &&
        row.left >= filters.minLeft,
    )
    .sort((a, b) => GOAL_SCORE[filters.goal](b) - GOAL_SCORE[filters.goal](a));
}
