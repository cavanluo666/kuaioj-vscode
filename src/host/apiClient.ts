import { HttpError, joinApi, rawRequest } from './http';

export interface AuthHooks {
  getValidToken(): Promise<string | null>;
  refresh(): Promise<string | null>;
  handleUnauthorized(): Promise<void>;
}

export interface ApiCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ApiRequestOptions extends ApiCallOptions {
  method?: string;
  body?: unknown;
  allowAuthRetry?: boolean;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 统一 API 客户端：
 * - 串行发送请求，避免对站点形成并发压力；
 * - 401 时用 refresh 换新令牌后重试普通请求；
 * - 提交类 POST 明确关闭自动重试，避免重复提交。
 */
export class ApiClient {
  private tail: Promise<void> = Promise.resolve();
  private lastStartAt = 0;

  constructor(
    private readonly serverUrl: string,
    private readonly auth: AuthHooks,
    private readonly minGapMs = 150,
  ) {}

  get<T>(path: string, options: ApiCallOptions = {}): Promise<T> {
    return this.request<T>('GET', path, { ...options, allowAuthRetry: true });
  }

  post<T>(path: string, body: unknown, options: ApiCallOptions & { allowAuthRetry?: boolean } = {}): Promise<T> {
    return this.request<T>('POST', path, {
      ...options,
      body,
      allowAuthRetry: options.allowAuthRetry ?? true,
    });
  }

  request<T>(method: string, path: string, options: ApiRequestOptions = {}): Promise<T> {
    const run = this.tail.then(async () => {
      const gap = this.minGapMs - (Date.now() - this.lastStartAt);
      if (gap > 0) await delay(gap);
      this.lastStartAt = Date.now();
      return this.send<T>(method, path, options);
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async send<T>(method: string, path: string, options: ApiRequestOptions): Promise<T> {
    const token = await this.auth.getValidToken();

    try {
      return await rawRequest<T>(joinApi(this.serverUrl, path), {
        method,
        body: options.body,
        token,
        signal: options.signal,
        timeoutMs: options.timeoutMs,
      });
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 401) throw error;

      if (options.allowAuthRetry !== false) {
        const refreshed = await this.auth.refresh();
        if (refreshed) {
          try {
            return await rawRequest<T>(joinApi(this.serverUrl, path), {
              method,
              body: options.body,
              token: refreshed,
              signal: options.signal,
              timeoutMs: options.timeoutMs,
            });
          } catch (retryError) {
            if (retryError instanceof HttpError && retryError.status === 401) {
              await this.auth.handleUnauthorized();
            }
            throw retryError;
          }
        }
      }

      await this.auth.handleUnauthorized();
      throw error;
    }
  }
}
