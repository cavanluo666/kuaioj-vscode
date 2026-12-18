import { describe, expect, it } from 'vitest';
import { Poller, PollerOptions, PollSnapshot } from '../src/host/poller';
import { HttpError } from '../src/host/http';
import { Submission } from '../src/shared/types';

interface ScheduledTask {
  id: number;
  due: number;
  callback: () => void;
}

class ManualScheduler {
  now = 0;
  private nextId = 1;
  private tasks: ScheduledTask[] = [];

  setTimeout = (callback: () => void, ms: number): number => {
    const id = this.nextId++;
    this.tasks.push({ id, due: this.now + Math.max(0, ms), callback });
    return id;
  };

  clearTimeout = (handle: unknown): void => {
    this.tasks = this.tasks.filter((task) => task.id !== handle);
  };

  get pendingCount(): number {
    return this.tasks.length;
  }

  async flush(): Promise<void> {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  async advance(ms: number): Promise<void> {
    const target = this.now + ms;
    for (;;) {
      const due = this.tasks.filter((task) => task.due <= target).sort((a, b) => a.due - b.due);
      if (!due.length) break;
      const task = due[0];
      this.tasks = this.tasks.filter((item) => item.id !== task.id);
      this.now = task.due;
      task.callback();
      await this.flush();
    }
    this.now = target;
    await this.flush();
  }
}

function makeSubmission(status: string, overrides: Partial<Submission> = {}): Submission {
  return { id: '42', seq: '7', status, ...overrides };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function createPoller(
  scheduler: ManualScheduler,
  fetchSubmission: (id: string, signal?: AbortSignal) => Promise<Submission>,
  options: Partial<PollerOptions> = {},
): { poller: Poller; snapshots: PollSnapshot[] } {
  const snapshots: PollSnapshot[] = [];
  const poller = new Poller({
    fetchSubmission,
    onUpdate: (snapshot) => snapshots.push(snapshot),
    now: () => scheduler.now,
    setTimer: scheduler.setTimeout,
    clearTimer: scheduler.clearTimeout,
    ...options,
  });
  return { poller, snapshots };
}

describe('Poller', () => {
  it('按 1s → 1.5s → 2s 查询并在 AC 后立即停止', async () => {
    const scheduler = new ManualScheduler();
    const responses = [makeSubmission('PENDING'), makeSubmission('JUDGING'), makeSubmission('AC')];
    let calls = 0;
    const { poller, snapshots } = createPoller(scheduler, async () => responses[Math.min(calls++, responses.length - 1)]);

    poller.start('42');
    expect(poller.isActive).toBe(true);
    expect(snapshots[0].phase).toBe('polling');
    expect(snapshots[0].canContinue).toBe(false);

    await scheduler.advance(999);
    expect(calls).toBe(0);

    await scheduler.advance(1);
    expect(calls).toBe(1);
    expect(snapshots.at(-1)?.phase).toBe('polling');
    expect(snapshots.at(-1)?.submission?.status).toBe('PENDING');

    await scheduler.advance(1499);
    expect(calls).toBe(1);
    await scheduler.advance(1);
    expect(calls).toBe(2);
    expect(snapshots.at(-1)?.submission?.status).toBe('JUDGING');

    await scheduler.advance(1999);
    expect(calls).toBe(2);
    await scheduler.advance(1);
    expect(calls).toBe(3);
    expect(snapshots.at(-1)?.phase).toBe('done');
    expect(snapshots.at(-1)?.submission?.status).toBe('AC');
    expect(poller.isActive).toBe(false);
    expect(scheduler.pendingCount).toBe(0);

    await scheduler.advance(20_000);
    expect(calls).toBe(3);
  });

  it('关闭自动轮询时只查询一次，继续查询也只发一次', async () => {
    const scheduler = new ManualScheduler();
    let calls = 0;
    const { poller, snapshots } = createPoller(scheduler, async () => {
      calls++;
      return makeSubmission('PENDING');
    });

    poller.start('42', { auto: false });
    await scheduler.flush();
    expect(calls).toBe(1);
    expect(snapshots.at(-1)?.phase).toBe('paused');
    expect(snapshots.at(-1)?.canContinue).toBe(true);
    expect(poller.isActive).toBe(false);
    expect(scheduler.pendingCount).toBe(0);

    await scheduler.advance(20_000);
    expect(calls).toBe(1);

    poller.continueOnce('42');
    await scheduler.flush();
    expect(calls).toBe(2);
    expect(snapshots.at(-1)?.phase).toBe('paused');
    expect(snapshots.at(-1)?.canContinue).toBe(true);
    expect(scheduler.pendingCount).toBe(0);

    await scheduler.advance(20_000);
    expect(calls).toBe(2);
  });

  it('自动查询到达时长上限后暂停，不再自动续期', async () => {
    const scheduler = new ManualScheduler();
    let calls = 0;
    const { poller, snapshots } = createPoller(
      scheduler,
      async () => {
        calls++;
        return makeSubmission('JUDGING');
      },
      { maxAutoMs: 3000 },
    );

    poller.start('42');
    await scheduler.advance(1000);
    expect(calls).toBe(1);
    await scheduler.advance(1500);
    expect(calls).toBe(2);
    await scheduler.advance(500);
    expect(calls).toBe(3);
    expect(snapshots.at(-1)?.phase).toBe('paused');
    expect(snapshots.at(-1)?.canContinue).toBe(true);
    expect(snapshots.at(-1)?.message).toContain('自动查询');

    await scheduler.advance(30_000);
    expect(calls).toBe(3);
    expect(scheduler.pendingCount).toBe(0);

    poller.continueOnce('42');
    await scheduler.flush();
    expect(calls).toBe(4);
    expect(snapshots.at(-1)?.phase).toBe('paused');
    await scheduler.advance(30_000);
    expect(calls).toBe(4);
  });

  it('遇到 429 时暂停并保留继续查询入口，不自动重试', async () => {
    const scheduler = new ManualScheduler();
    let calls = 0;
    const { poller, snapshots } = createPoller(scheduler, async () => {
      calls++;
      throw new HttpError('操作过于频繁，请稍后再试', { status: 429, retryAfterMs: 5000 });
    });

    poller.start('42');
    await scheduler.advance(1000);
    expect(calls).toBe(1);
    expect(snapshots.at(-1)?.phase).toBe('paused');
    expect(snapshots.at(-1)?.message).toBe('操作过于频繁，请稍后再试');
    expect(snapshots.at(-1)?.canContinue).toBe(true);
    expect(scheduler.pendingCount).toBe(0);

    await scheduler.advance(60_000);
    expect(calls).toBe(1);
  });

  it('同一时刻只有一个请求在途，取消后忽略旧的响应', async () => {
    const scheduler = new ManualScheduler();
    const response = deferred<Submission>();
    let calls = 0;
    let signal: AbortSignal | undefined;
    const { poller, snapshots } = createPoller(scheduler, async (_id, abortSignal) => {
      calls++;
      signal = abortSignal;
      return response.promise;
    });

    poller.start('42');
    await scheduler.advance(1000);
    expect(calls).toBe(1);
    expect(signal?.aborted).toBe(false);

    await scheduler.advance(20_000);
    expect(calls).toBe(1);

    poller.cancel('已取消等待');
    expect(snapshots.at(-1)?.phase).toBe('cancelled');
    expect(signal?.aborted).toBe(true);
    expect(poller.isActive).toBe(false);

    response.resolve(makeSubmission('AC'));
    await scheduler.flush();
    expect(snapshots.at(-1)?.phase).toBe('cancelled');
    expect(snapshots.some((snapshot) => snapshot.phase === 'done')).toBe(false);
    expect(calls).toBe(1);
  });

  it('网络错误进入错误态，保留提交并允许手动继续', async () => {
    const scheduler = new ManualScheduler();
    let fail = false;
    const { poller, snapshots } = createPoller(scheduler, async () => {
      if (fail) throw new Error('网络请求失败，请检查网络连接后重试');
      return makeSubmission('JUDGING');
    });

    poller.start('42');
    await scheduler.advance(1000);
    expect(snapshots.at(-1)?.phase).toBe('polling');
    fail = true;
    await scheduler.advance(1500);
    expect(snapshots.at(-1)?.phase).toBe('error');
    expect(snapshots.at(-1)?.submission?.status).toBe('JUDGING');
    expect(snapshots.at(-1)?.canContinue).toBe(true);
    await scheduler.advance(20_000);
    expect(scheduler.pendingCount).toBe(0);
  });
});