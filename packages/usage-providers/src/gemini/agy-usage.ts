import type { LimitWindow, SnapshotStatus, WindowKind } from '@flama/shared/schemas/accounts';
import { CLI_USAGE_READERS } from '@flama/shared/subscriptions';
import type { ProviderEnv } from '../types';
import type { QuotaReading } from '../zai/quota';

/**
 * Google AI usage, read through Antigravity CLI's own usage command,
 * `agy usage --json` (antigravity.google/docs/cli/commands/usage, v1.5.22+).
 *
 * `agy` reads the login it keeps in the OS keyring and asks Google itself;
 * ResetOwl only runs the command and reads what it prints. It never reads,
 * copies or renews that login, and sends nothing to Google of its own. The
 * command takes no prompt, so it is not a model turn.
 *
 * The answer is the CLI's headless envelope with the quota in
 * `command.data.groups`: one group per model pool (Gemini, then Claude and
 * GPT), each with a weekly and a five-hour bucket holding the fraction left
 * and when it resets. Google documents the command but not the JSON, so it
 * is parsed tolerantly from what `agy` printed in December 2026.
 */

/** How long `agy usage` may take before ResetOwl stops waiting for it. */
export const AGY_USAGE_TIMEOUT_MS = 30_000;
/** More than any usage answer; past this the output is not read. */
const MAX_OUTPUT_BYTES = 1024 * 1024;

const WINDOW_MINUTES: Record<string, number> = { weekly: 7 * 24 * 60, '5h': 5 * 60 };

type AgyEnv = Pick<ProviderEnv, 'spawnCli' | 'now'>;

interface AgyBucket {
  id?: unknown;
  name?: unknown;
  window?: unknown;
  remaining_fraction?: unknown;
  reset_time?: unknown;
}

interface AgyGroup {
  name?: unknown;
  buckets?: unknown;
}

function failure(status: SnapshotStatus, message: string): QuotaReading {
  return { status, message: message.slice(0, 500), reportedPlan: null, snapshot: null };
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The Gemini pool is the plan's own; the other pools (Claude and GPT) are its secondary caps. */
function isGeminiGroup(group: AgyGroup, buckets: AgyBucket[]): boolean {
  if (typeof group.name === 'string' && /^gemini\b/i.test(group.name)) return true;
  return buckets.some((b) => typeof b.id === 'string' && /^gemini(?:-|$)/i.test(b.id));
}

function kindOf(window: string | null, primary: boolean): WindowKind {
  if (window === 'weekly') return primary ? 'weekly' : 'weekly_model';
  if (window === '5h') return primary ? 'session' : 'other';
  return 'other';
}

/**
 * The limit windows in an `agy usage --json` answer. The Gemini pool's weekly
 * and five-hour buckets are the plan's `weekly` and `session` windows, which
 * Tokenmaxx ranks by; every other pool's weekly bucket is a `weekly_model`
 * cap and its five-hour bucket an `other` one, kept so the screens show them.
 * Null when the answer holds no quota at all.
 */
export function parseAgyUsage(raw: unknown): LimitWindow[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const command = (raw as { command?: { data?: { groups?: unknown } } }).command;
  const groups = command?.data?.groups;
  if (!Array.isArray(groups)) return null;
  const windows: LimitWindow[] = [];
  const typed = groups.filter((g): g is AgyGroup => Boolean(g) && typeof g === 'object');
  const anyGemini = typed.some((g) =>
    isGeminiGroup(g, Array.isArray(g.buckets) ? (g.buckets as AgyBucket[]) : []),
  );
  typed.forEach((group, index) => {
    const buckets = (Array.isArray(group.buckets) ? group.buckets : []).filter(
      (b): b is AgyBucket => Boolean(b) && typeof b === 'object',
    );
    // With no Gemini pool named, the first pool stands for the plan.
    const primary = anyGemini ? isGeminiGroup(group, buckets) : index === 0;
    const groupName = text(group.name, 50) ?? `Pool ${index + 1}`;
    for (const bucket of buckets) {
      const window = text(bucket.window, 20);
      const fraction = bucket.remaining_fraction;
      const utilization =
        typeof fraction === 'number' && Number.isFinite(fraction)
          ? Math.round(Math.min(1, Math.max(0, 1 - fraction)) * 1000) / 10
          : null;
      const span = window === 'weekly' ? 'weekly' : window === '5h' ? '5-hour' : window;
      windows.push({
        key: (text(bucket.id, 80) ?? `${groupName}-${window ?? windows.length}`).slice(0, 80),
        kind: kindOf(window, primary),
        label: `${groupName} · ${span ?? text(bucket.name, 20) ?? 'limit'}`.slice(0, 80),
        utilization,
        resetsAt: isoOrNull(bucket.reset_time),
        windowMinutes: window ? (WINDOW_MINUTES[window] ?? null) : null,
      });
    }
  });
  return windows.length > 0 ? windows.slice(0, 20) : null;
}

/** What `agy` said when it did not answer with quota, for the person. */
function explain(output: string, code: number | null): QuotaReading {
  let envelope: { status?: unknown; error?: unknown } | null = null;
  try {
    envelope = JSON.parse(output) as { status?: unknown; error?: unknown };
  } catch {
    // not the JSON envelope: an older agy, or a plain error line
  }
  const said =
    (envelope && text(envelope.error, 300)) ??
    (envelope && typeof envelope.error === 'object' && envelope.error
      ? text((envelope.error as { message?: unknown }).message, 300)
      : null) ??
    text(
      output.split('\n').find((line) => line.trim()),
      300,
    ) ??
    `exit code ${code ?? 'unknown'}`;
  if (/authenticat|sign(?:ed)?[ -]?in|log(?:ged)?[ -]?in|not logged|credential/i.test(said)) {
    return failure(
      'auth_expired',
      `Antigravity CLI is not signed in on this computer. Run \`agy login\`, then refresh. (${said})`,
    );
  }
  if (/api key/i.test(said)) {
    return failure(
      'error',
      `Antigravity CLI is signed in with a Gemini API key, which has no plan quota to read. (${said})`,
    );
  }
  if (
    /unknown (?:command|subcommand|argument)|unrecognized|invalid (?:command|choice)/i.test(said)
  ) {
    const min = CLI_USAGE_READERS.gemini?.minVersion ?? '1.5.22';
    return failure(
      'error',
      `This Antigravity CLI has no \`agy usage\` command: update it to ${min} or later. (${said})`,
    );
  }
  return failure('error', `Antigravity CLI did not report usage: ${said}`);
}

/**
 * One reading of the Google AI plan signed in to `agy` on this machine.
 * Never throws; `no_credentials` when `agy` is not installed or no CLI may
 * run here, `auth_expired` when it is signed out.
 */
export async function readAgyUsage(env: AgyEnv): Promise<QuotaReading> {
  const reader = CLI_USAGE_READERS.gemini;
  if (!reader) return failure('error', 'Google AI has no usage reader.');
  if (!env.spawnCli) return failure('no_credentials', 'Antigravity CLI cannot be run here.');
  const spawn = env.spawnCli;

  const run = await new Promise<
    | { kind: 'exited'; code: number | null; stdout: string; stderr: string }
    | { kind: 'missing' }
    | { kind: 'failed'; message: string }
  >((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (value: Parameters<typeof resolve>[0]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(reader.command, reader.args, {});
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      resolve(
        code === 'ENOENT'
          ? { kind: 'missing' }
          : { kind: 'failed', message: err instanceof Error ? err.message : String(err) },
      );
      return;
    }
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      finish({
        kind: 'failed',
        message: `\`agy usage\` did not answer within ${AGY_USAGE_TIMEOUT_MS / 1000} seconds.`,
      });
    }, AGY_USAGE_TIMEOUT_MS);
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_BYTES) stderr += chunk.toString('utf8');
    });
    child.stdin?.on('error', () => undefined);
    child.on('error', (err) =>
      finish(
        err.code === 'ENOENT' ? { kind: 'missing' } : { kind: 'failed', message: err.message },
      ),
    );
    child.on('close', (code) => finish({ kind: 'exited', code, stdout, stderr }));
  });

  if (run.kind === 'missing') {
    return failure(
      'no_credentials',
      `Antigravity CLI (\`agy\`) is not installed or not on your PATH. Reading usage needs ${reader.minVersion} or later.`,
    );
  }
  if (run.kind === 'failed') return failure('error', run.message);

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    // not JSON: explained below
  }
  const status =
    parsed && typeof parsed === 'object' ? (parsed as { status?: unknown }).status : undefined;
  const windows = status === 'SUCCESS' ? parseAgyUsage(parsed) : null;
  if (!windows) return explain(run.stdout.trim() || run.stderr.trim(), run.code);
  return {
    status: 'ok',
    message: null,
    // `agy usage` names no tier; the plan is the one the person chose.
    reportedPlan: null,
    snapshot: {
      capturedAt: env.now().toISOString(),
      source: 'cli',
      status: 'ok',
      message: null,
      windows,
      extraUsage: null,
    },
  };
}
