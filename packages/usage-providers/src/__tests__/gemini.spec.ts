import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { parseAgyUsage, readAgyUsage } from '../gemini/agy-usage';
import type { CliChild, ProviderEnv } from '../types';

/** What `agy usage --json` printed for a Google AI Ultra account, December 2026. */
const SAMPLE = {
  conversation_id: '',
  status: 'SUCCESS',
  response:
    'Gemini Models\tWeekly Limit Remaining\t1%\t2026-12-20T08:38:53Z\nGemini Models\tFive Hour Limit Remaining\t100%\t2026-12-18T00:24:16Z\n',
  duration_seconds: 0,
  num_turns: 0,
  usage: {
    input_tokens: 0,
    output_tokens: 0,
    thinking_tokens: 0,
    cache_read_tokens: 0,
    total_tokens: 0,
  },
  command: {
    name: 'usage',
    data: {
      description: 'Within each group, models share a weekly limit and a 5-hour limit.',
      groups: [
        {
          name: 'Gemini Models',
          description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon',
          buckets: [
            {
              id: 'gemini-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 0.008021903224289417,
              reset_time: '2026-12-20T08:38:53Z',
            },
            {
              id: 'gemini-5h',
              name: 'Five Hour Limit Remaining',
              window: '5h',
              remaining_fraction: 1,
              reset_time: '2026-12-18T00:24:16Z',
            },
          ],
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            {
              id: '3p-weekly',
              name: 'Weekly Limit Remaining',
              window: 'weekly',
              remaining_fraction: 0.5,
              reset_time: '2026-12-23T09:16:13Z',
            },
            { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1 },
          ],
        },
      ],
    },
  },
};

interface FakeRun {
  stdout?: string;
  stderr?: string;
  code?: number;
  /** Fails to start, as `spawn` does when the command is not on PATH. */
  missing?: boolean;
  /** Never answers. */
  hang?: boolean;
}

function fakeAgy(run: FakeRun) {
  const calls: Array<{ command: string; args: readonly string[]; env: Record<string, string> }> =
    [];
  let killed = false;
  const spawnCli: NonNullable<ProviderEnv['spawnCli']> = (command, args, env) => {
    calls.push({ command, args, env });
    const child = new EventEmitter() as EventEmitter & CliChild;
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    Object.assign(child, {
      stdout,
      stderr,
      stdin: { on: () => undefined, write: () => true },
      kill: () => {
        killed = true;
        queueMicrotask(() => child.emit('close', null, 'SIGTERM'));
        return true;
      },
    });
    queueMicrotask(() => {
      if (run.missing) {
        child.emit('error', Object.assign(new Error('spawn agy ENOENT'), { code: 'ENOENT' }));
        return;
      }
      if (run.hang) return;
      if (run.stdout) stdout.emit('data', Buffer.from(run.stdout));
      if (run.stderr) stderr.emit('data', Buffer.from(run.stderr));
      child.emit('close', run.code ?? 0, null);
    });
    return child;
  };
  return { spawnCli, calls, wasKilled: () => killed };
}

const now = () => new Date('2026-12-17T16:00:00Z');

describe('parseAgyUsage', () => {
  // The Gemini pool is the plan's: Tokenmaxx ranks by its weekly and 5-hour
  // windows. Reading the Claude and GPT pool as `weekly` instead would rank an
  // Ultra account at 50% used when its own pool is all but spent.
  it('makes the Gemini pool the plan’s windows and keeps the other pool as secondary caps', () => {
    expect(
      parseAgyUsage(SAMPLE)?.map((w) => [
        w.key,
        w.kind,
        w.utilization,
        w.resetsAt,
        w.windowMinutes,
      ]),
    ).toEqual([
      ['gemini-weekly', 'weekly', 99.2, '2026-12-20T08:38:53.000Z', 10080],
      ['gemini-5h', 'session', 0, '2026-12-18T00:24:16.000Z', 300],
      ['3p-weekly', 'weekly_model', 50, '2026-12-23T09:16:13.000Z', 10080],
      ['3p-5h', 'other', 0, null, 300],
    ]);
  });

  it('labels each window with its pool', () => {
    expect(parseAgyUsage(SAMPLE)?.map((w) => w.label)).toEqual([
      'Gemini Models · weekly',
      'Gemini Models · 5-hour',
      'Claude and GPT models · weekly',
      'Claude and GPT models · 5-hour',
    ]);
  });

  it('keeps an unknown window as `other`, and reads nothing from an answer with no quota', () => {
    const odd = {
      command: {
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [{ id: 'g-d', window: 'daily', remaining_fraction: 'x' }],
            },
          ],
        },
      },
    };
    expect(parseAgyUsage(odd)).toEqual([
      {
        key: 'g-d',
        kind: 'other',
        label: 'Gemini Models · daily',
        utilization: null,
        resetsAt: null,
        windowMinutes: null,
      },
    ]);
    expect(parseAgyUsage({ status: 'SUCCESS' })).toBeNull();
    expect(parseAgyUsage({ command: { data: { groups: [] } } })).toBeNull();
  });
});

describe('readAgyUsage', () => {
  // The command Google documents, and nothing else: no prompt (no model
  // turn) and no env of ResetOwl's that would point agy at another login.
  it('runs `agy usage --json` and sends a CLI reading', async () => {
    const agy = fakeAgy({ stdout: JSON.stringify(SAMPLE) });
    const reading = await readAgyUsage({ spawnCli: agy.spawnCli, now });
    expect(agy.calls).toEqual([{ command: 'agy', args: ['usage', '--json'], env: {} }]);
    expect(reading.status).toBe('ok');
    expect(reading.reportedPlan).toBeNull();
    expect(reading.snapshot).toMatchObject({
      source: 'cli',
      status: 'ok',
      capturedAt: '2026-12-17T16:00:00.000Z',
    });
    expect(reading.snapshot?.windows).toHaveLength(4);
  });

  it('says agy is missing when it is not on PATH, and when no CLI may run', async () => {
    const missing = await readAgyUsage({ spawnCli: fakeAgy({ missing: true }).spawnCli, now });
    expect(missing).toMatchObject({ status: 'no_credentials', snapshot: null });
    expect(missing.message).toContain('not installed');
    expect((await readAgyUsage({ now })).status).toBe('no_credentials');
  });

  // Only the CLI's own words sign a login out.
  it('reads a signed-out agy as signed out, in its own words', async () => {
    const agy = fakeAgy({
      stdout: JSON.stringify({ status: 'ERROR', error: 'authentication required' }),
      code: 1,
    });
    const reading = await readAgyUsage({ spawnCli: agy.spawnCli, now });
    expect(reading.status).toBe('auth_expired');
    expect(reading.message).toContain('agy login');
  });

  it('asks for a newer agy when it has no usage command', async () => {
    const agy = fakeAgy({ stderr: "error: unknown command 'usage'\n", code: 2 });
    const reading = await readAgyUsage({ spawnCli: agy.spawnCli, now });
    expect(reading.status).toBe('error');
    expect(reading.message).toContain('1.5.22');
  });

  it('is an error, not a sign-out, when agy answers something else', async () => {
    const agy = fakeAgy({ stdout: 'panic: something broke\n', code: 1 });
    const reading = await readAgyUsage({ spawnCli: agy.spawnCli, now });
    expect(reading.status).toBe('error');
    expect(reading.message).toContain('panic: something broke');
  });

  it('stops a hung agy and says so', async () => {
    const agy = fakeAgy({ hang: true });
    vi.useFakeTimers();
    try {
      const pending = readAgyUsage({ spawnCli: agy.spawnCli, now });
      await vi.advanceTimersByTimeAsync(30_000);
      const reading = await pending;
      expect(reading.status).toBe('error');
      expect(reading.message).toContain('did not answer');
      expect(agy.wasKilled()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
