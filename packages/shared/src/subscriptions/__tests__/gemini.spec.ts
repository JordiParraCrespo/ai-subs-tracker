import { describe, expect, it } from 'vitest';
import { createAccountSchema, reportUsageReadingSchema } from '../../schemas/accounts.schema';
import {
  CLI_USAGE_READERS,
  isManualProvider,
  LOCAL_PROVIDER_IDS,
  plansFor,
  resolvePlan,
  unofficialUsageReader,
  usageReaderKind,
} from '../plans';
import { paceOf } from '../tokenmaxx';

describe('Google AI catalog', () => {
  // Regression: the US prices on gemini.google/subscriptions (2026-12-17); a
  // typo here mis-states what every Google AI subscriber pays.
  it('holds the paid plans at their published US prices', () => {
    expect(plansFor('gemini').map((plan) => [plan.id, plan.monthlyPriceCents])).toEqual([
      ['gemini-plus', 499],
      ['gemini-pro', 1999],
      ['gemini-ultra-5x', 9999],
      ['gemini-ultra-20x', 19999],
    ]);
  });

  // Antigravity's plans page: Plus is weekly only, Pro and Ultra refresh
  // every five hours until a weekly limit.
  it('meters Plus weekly and Pro and Ultra by 5-hour and weekly windows', () => {
    expect(plansFor('gemini').map((plan) => plan.windows)).toEqual([
      'weekly',
      'session+weekly',
      'session+weekly',
      'session+weekly',
    ]);
  });

  it('resolves Google names without colliding with other providers’ tiers', () => {
    expect(resolvePlan('gemini', 'Google AI Ultra')?.id).toBe('gemini-ultra-20x');
    expect(resolvePlan('gemini', 'ultra_5x')?.id).toBe('gemini-ultra-5x');
    expect(resolvePlan('gemini', 'pro')?.id).toBe('gemini-pro');
    expect(resolvePlan('claude-code', 'ultra')?.id).toBe('claude-ultra');
    expect(resolvePlan('grok', 'ultra')?.id).toBe('grok-ultra');
  });

  // Antigravity CLI keeps its login in the OS keyring and Google documents no
  // usage API: no endpoint is called and no key is asked for. Its usage is
  // read, opt-in, only through the usage command Google documents.
  it('is tracked by hand, read only through agy’s documented usage command', () => {
    expect(isManualProvider('gemini')).toBe(true);
    expect(LOCAL_PROVIDER_IDS).not.toContain('gemini');
    expect(unofficialUsageReader('gemini')).toBeUndefined();
    expect(usageReaderKind('gemini')).toBe('cli');
    expect(CLI_USAGE_READERS.gemini?.command).toBe('agy');
    expect(CLI_USAGE_READERS.gemini?.args).toEqual(['usage', '--json']);
    expect(usageReaderKind('zai')).toBe('key');
    expect(usageReaderKind('claude-code')).toBeUndefined();
  });

  it('can be added by hand at its list price, and not with another vendor’s plan', () => {
    const base = { provider: 'gemini', label: 'Work', planId: 'gemini-ultra-20x' } as const;
    expect(createAccountSchema.safeParse(base).success).toBe(true);
    expect(createAccountSchema.safeParse({ ...base, planId: 'claude-ultra' }).success).toBe(false);
  });

  const window = {
    key: 'gemini-weekly',
    kind: 'weekly' as const,
    label: 'Gemini Models · Weekly',
    utilization: 99,
    resetsAt: '2026-12-20T08:38:53.000Z',
    windowMinutes: 10080,
  };

  it('takes a CLI reading as a desktop usage reading', () => {
    const snapshot = {
      capturedAt: '2026-12-17T12:00:00.000Z',
      source: 'cli' as const,
      status: 'ok' as const,
      message: null,
      windows: [window],
      extraUsage: null,
    };
    expect(reportUsageReadingSchema.safeParse({ reportedPlan: null, snapshot }).success).toBe(true);
  });

  // Regression guard: a CLI reading stops arriving when the desktop app
  // closes or agy is signed out; it must lapse like one typed by hand.
  it('lets a CLI reading lapse once its window resets', () => {
    const account = {
      id: 'g',
      status: 'ok' as const,
      reading: { source: 'cli' as const, capturedAt: '2026-12-17T12:00:00.000Z' },
      windows: [window],
    };
    expect(paceOf(account, new Date('2026-12-18T00:00:00Z')).weeklyUsed).toBe(99);
    expect(paceOf(account, new Date('2026-12-21T00:00:00Z')).weeklyUsed).toBeNull();
  });
});
