import { isFinalSubmissionStatus, Submission } from '../shared/types';
import { HttpError } from './http';

export type PollPhase = 'idle' | 'polling' | 'paused' | 'done' | 'error' | 'cancelled';

export interface PollSnapshot {
  phase: PollPhase;
  submission?: Submission;
  message?: string;
  canContinue: boolean;
  startedAt?: number;
}

export interface PollerOptions {
  fetchSubmission: (id: string, signal?: AbortSignal) => Promise<Submission>;
  onUpdate: (snapshot: PollSnapshot) => void;
  /** 第 1、2、3 次及之后的查询间隔，默认 1000 / 1500 / 2000 毫秒。 */
  delays?: number[];
  /** 自动轮询总时长上限，默认 60 秒。 */
  maxAutoMs?: number;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * 评测结果轮询器。
 * - 提交成功后按 1s → 1.5s → 2s 的间隔查询，最多自动查询 60 秒；
 * - 同一时刻只有一个请求在途；
 * - 到终态立即停止；超时 / 出错后转为“可手动继续”的暂停态；
 * - continueOnce 每次只发一个 GET，不重新开启后台轮询。
 */
export class Poller {
  private readonly fetchSubmission: PollerOptions['fetchSubmission'];
  private readonly onUpdate: PollerOptions['onUpdate'];
  private readonly delays: number[];
  private readonly maxAutoMs: number;
  private readonly now: () => number;
  private readonly setTimer: NonNullable<PollerOptions['setTimer']>;
  private readonly clearTimer: NonNullable<PollerOptions['clearTimer']>;

  private timer: unknown = null;
  private currentAbort: AbortController | null = null;
  private generation = 0;
  private active = false;
  private mode: 'auto' | 'once' | null = null;
  private id: string | null = null;
  private startedAt = 0;
  private attempts = 0;
  private lastSubmission?: Submission;

  constructor(options: PollerOptions) {
    this.fetchSubmission = options.fetchSubmission;
    this.onUpdate = options.onUpdate;
    this.delays = options.delays && options.delays.length ? options.delays.slice() : [1000, 1500, 2000];
    this.maxAutoMs = options.maxAutoMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  get isActive(): boolean {
    return this.active;
  }

  get currentId(): string | null {
    return this.id;
  }

  get last(): Submission | undefined {
    return this.lastSubmission;
  }

  start(id: string, options: { auto?: boolean } = {}): void {
    if (!id) return;
    const auto = options.auto !== false;
    this.clearTimerAndAbort();
    const generation = ++this.generation;

    this.id = id;
    this.mode = auto ? 'auto' : 'once';
    this.active = true;
    this.attempts = 0;
    this.lastSubmission = undefined;
    this.startedAt = this.now();

    this.emit({ phase: 'polling', canContinue: false, startedAt: this.startedAt });

    if (auto) {
      this.schedule(generation, this.delays[0]);
    } else {
      void this.check(generation);
    }
  }

  continueOnce(id: string): void {
    if (this.active) return;
    if (!id) return;
    this.clearTimerAndAbort();
    const generation = ++this.generation;

    this.id = id;
    this.mode = 'once';
    this.active = true;
    this.attempts = 0;
    this.startedAt = this.now();

    this.emit({
      phase: 'polling',
      submission: this.lastSubmission,
      canContinue: false,
      startedAt: this.startedAt,
    });
    void this.check(generation);
  }

  cancel(message = '已取消等待'): void {
    if (!this.active && !this.timer) return;
    this.generation++;
    this.active = false;
    this.mode = null;
    this.clearTimerAndAbort();
    this.emit({
      phase: 'cancelled',
      submission: this.lastSubmission,
      message,
      canContinue: Boolean(this.id),
      startedAt: this.startedAt,
    });
  }

  private emit(snapshot: PollSnapshot): void {
    this.onUpdate({ ...snapshot, submission: snapshot.submission ?? this.lastSubmission });
  }

  private schedule(generation: number, ms: number): void {
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.check(generation);
    }, Math.max(0, ms));
  }

  private clearTimerAndAbort(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
  }

  private async check(generation: number): Promise<void> {
    if (generation !== this.generation || !this.id) return;
    const id = this.id;
    const controller = new AbortController();
    this.currentAbort = controller;

    let submission: Submission;
    try {
      submission = await this.fetchSubmission(id, controller.signal);
    } catch (error) {
      if (generation !== this.generation) return;
      this.currentAbort = null;
      this.active = false;
      this.mode = null;

      const isRateLimited = error instanceof HttpError && error.status === 429;
      this.emit({
        phase: isRateLimited ? 'paused' : 'error',
        message: error instanceof Error && error.message ? error.message : '查询评测结果失败',
        canContinue: Boolean(this.id),
        startedAt: this.startedAt,
      });
      return;
    }

    if (generation !== this.generation) return;
    this.currentAbort = null;
    this.lastSubmission = submission;
    this.attempts++;

    if (isFinalSubmissionStatus(submission.status)) {
      this.active = false;
      this.mode = null;
      this.emit({ phase: 'done', submission, canContinue: false, startedAt: this.startedAt });
      return;
    }

    if (this.mode === 'once') {
      this.active = false;
      this.mode = null;
      this.emit({
        phase: 'paused',
        submission,
        message: '评测尚未结束，可继续查询',
        canContinue: Boolean(this.id),
        startedAt: this.startedAt,
      });
      return;
    }

    if (this.mode !== 'auto') return;

    const elapsed = this.now() - this.startedAt;
    if (elapsed >= this.maxAutoMs) {
      this.active = false;
      this.mode = null;
      this.emit({
        phase: 'paused',
        submission,
        message: `已自动查询 ${Math.max(1, Math.round(this.maxAutoMs / 1000))} 秒，评测尚未结束`,
        canContinue: Boolean(this.id),
        startedAt: this.startedAt,
      });
      return;
    }

    const delay = this.delays[Math.min(this.attempts, this.delays.length - 1)];
    const remaining = this.maxAutoMs - elapsed;
    this.emit({
      phase: 'polling',
      submission,
      canContinue: false,
      startedAt: this.startedAt,
    });
    this.schedule(generation, Math.min(delay, remaining));
  }
}
