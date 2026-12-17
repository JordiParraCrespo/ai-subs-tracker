import type {
  ExtraUsage,
  LimitWindow,
  SnapshotSource,
  SnapshotStatus,
} from '@flama/shared/schemas/accounts';
import {
  currentWindows,
  isManualProvider,
  type PlanDefinition,
  type ProviderId,
  type RankableAccount,
  reportedPlanMismatch,
  type UsageReaderKind,
  usageReaderKind,
} from '@flama/shared/subscriptions';

export interface WeeklyPeak {
  resetsAt: Date;
  peakUtilization: number;
}

export interface UsageReading {
  capturedAt: Date;
  source: SnapshotSource;
  status: SnapshotStatus;
  message: string | null;
  windows: readonly LimitWindow[];
  extraUsage: ExtraUsage | null;
}

/**
 * One coding-agent login the person tracks: its plan and price, and the last
 * reading of its limit windows. `RankableAccount` is what the tokenmaxx
 * ranking reads, so the screens and the desktop tray rank the same objects.
 */
export class AccountEntity implements RankableAccount {
  constructor(
    public readonly id: string,
    public readonly provider: ProviderId,
    public readonly externalId: string,
    public readonly displayName: string,
    public readonly label: string | null,
    /** Who uses the account, as the owner named them; null is the owner. */
    public readonly person: string | null,
    public readonly email: string | null,
    public readonly organization: string | null,
    public readonly location: string | null,
    public readonly reportedPlan: string | null,
    public readonly planId: string | null,
    public readonly planName: string | null,
    public readonly planOverridden: boolean,
    public readonly monthlyPriceCents: number,
    public readonly priceOverridden: boolean,
    /**
     * The day of the month the plan bills: the one the person set, else the
     * one the provider's login reports (Codex), else unknown.
     */
    public readonly renewalDay: number | null,
    /** True when the person set the billing day; false when it is reported or unknown. */
    public readonly renewalDayOverridden: boolean,
    /** When the provider last confirmed the subscription behind a reported day. */
    public readonly renewalCheckedAt: Date | null,
    public readonly isActive: boolean,
    public readonly lastSyncedAt: Date | null,
    public readonly createdAt: Date,
    public readonly latest: UsageReading | null,
    public readonly weeklyPeaks: readonly WeeklyPeak[],
  ) {}

  get status(): SnapshotStatus | null {
    return this.latest?.status ?? null;
  }

  get windows(): readonly LimitWindow[] {
    return this.latest?.windows ?? [];
  }

  get reading(): RankableAccount['reading'] {
    return this.latest ? { source: this.latest.source, capturedAt: this.latest.capturedAt } : null;
  }

  /** A window that still holds at `now`: an expired hand-recorded one is unknown. */
  currentWindow(kind: LimitWindow['kind'], now: Date): LimitWindow | undefined {
    return currentWindows(this, now).find((w) => w.kind === kind && w.utilization !== null);
  }

  /**
   * Added and tracked by hand (Z.AI, BigModel): usage is what the person
   * records or an opt-in unofficial reader sends, and no terminal switches to
   * it, since there is no login on the machine.
   */
  get isManual(): boolean {
    return isManualProvider(this.provider);
  }

  /**
   * How the desktop app can read a hand-tracked plan's usage, opt-in: `key`
   * from the vendor's undocumented endpoint with the person's key (Z.AI,
   * BigModel), `cli` from the vendor's own CLI signed in on the machine
   * (Google AI through Antigravity CLI); undefined when it cannot.
   */
  get usageReaderKind(): UsageReaderKind | undefined {
    return usageReaderKind(this.provider);
  }

  get hasUsageReader(): boolean {
    return this.usageReaderKind !== undefined;
  }

  /** The last reading came from that unofficial endpoint, so the screens label it. */
  get readUnofficially(): boolean {
    return this.latest?.source === 'unofficial';
  }

  /** The last reading came from the vendor's CLI on the machine, so the screens label it. */
  get readFromCli(): boolean {
    return this.latest?.source === 'cli';
  }

  /**
   * The tier the vendor reports for a hand-tracked plan (through its
   * unofficial reader) when it is not the plan the person chose: flagged for
   * the person to settle, never applied.
   */
  get reportedPlanMismatch(): PlanDefinition | undefined {
    return reportedPlanMismatch(this.provider, this.planId, this.reportedPlan);
  }

  window(kind: LimitWindow['kind']): LimitWindow | undefined {
    return this.windows.find((w) => w.kind === kind && w.utilization !== null);
  }

  /** Two letters for the avatar: the label's or the email's. */
  get initials(): string {
    const source = (this.label ?? this.email ?? this.externalId).replace(/@.*/, '');
    const parts = source.split(/[\s._-]+/).filter(Boolean);
    const letters = parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : source.slice(0, 2);
    return letters.toUpperCase();
  }
}

export interface TokenTotals {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
  messages: number;
  apiCostCents: number;
}

/** Tokens across the person's accounts, priced at API rates. Plain data, not entities. */
export interface UsageSummary {
  days: number;
  since: string;
  totals: TokenTotals;
  byModel: (TokenTotals & { model: string; label: string | null })[];
  byAccount: (TokenTotals & { accountId: string })[];
  daily: (TokenTotals & { day: string })[];
  /** Every account, day and model, priced: what the usage screen filters and groups. */
  rows: (TokenTotals & { accountId: string; day: string; model: string })[];
}
