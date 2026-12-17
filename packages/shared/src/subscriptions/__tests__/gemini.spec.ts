import { describe, expect, it } from 'vitest';
import { createAccountSchema } from '../../schemas/accounts.schema';
import {
  isManualProvider,
  LOCAL_PROVIDER_IDS,
  plansFor,
  resolvePlan,
  unofficialUsageReader,
} from '../plans';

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
  // usage API: nothing on the machine is read and no endpoint is called.
  it('is tracked by hand, with no collector and no unofficial reader', () => {
    expect(isManualProvider('gemini')).toBe(true);
    expect(LOCAL_PROVIDER_IDS).not.toContain('gemini');
    expect(unofficialUsageReader('gemini')).toBeUndefined();
  });

  it('can be added by hand at its list price, and not with another vendor’s plan', () => {
    const base = { provider: 'gemini', label: 'Work', planId: 'gemini-ultra-20x' } as const;
    expect(createAccountSchema.safeParse(base).success).toBe(true);
    expect(createAccountSchema.safeParse({ ...base, planId: 'claude-ultra' }).success).toBe(false);
  });
});
