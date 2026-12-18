export interface HttpErrorOptions {
  status: number;
  code?: string;
  retryAfterMs?: number;
  data?: unknown;
}

export class HttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryAfterMs?: number;
  readonly data?: unknown;

  constructor(message: string, options: HttpErrorOptions) {
    super(message);
    this.name = 'HttpError';
    this.status = options.status;
    this.code = options.code;
    this.retryAfterMs = options.retryAfterMs;
    this.data = options.data;
  }
}

export interface RawRequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  token?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export function apiBase(serverUrl: string): string {
  return serverUrl.replace(/\/+$/, '');
}

export function joinApi(serverUrl: string, path: string): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${apiBase(serverUrl)}/api${suffix}`;
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

function extractMessage(data: unknown, status: number): string {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    for (const key of ['message', 'msg', 'error']) {
      if (typeof record[key] === 'string' && record[key].trim()) return record[key].trim();
    }
  }
  if (typeof data === 'string' && data.trim() && !/^<!doctype|^<html/i.test(data.trim())) {
    return data.trim().slice(0, 300);
  }
  return `请求失败（HTTP ${status}）`;
}

function extractCode(data: unknown): string | undefined {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    if (typeof record.code === 'string') return record.code;
  }
  return undefined;
}

export async function rawRequest<T = unknown>(url: string, options: RawRequestOptions = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const controller = new AbortController();
  const externalSignal = options.signal;

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const abortFromOutside = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', abortFromOutside, { once: true });
  }

  const timeoutMs = options.timeoutMs ?? 30_000;
  timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers || {}),
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    body = JSON.stringify(options.body);
  }

  try {
    const response = await fetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
    });

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (!response.ok) {
      const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));
      throw new HttpError(extractMessage(data, response.status), {
        status: response.status,
        code: extractCode(data),
        retryAfterMs,
        data,
      });
    }

    return data as T;
  } catch (error) {
    if (error instanceof HttpError) throw error;

    if (externalSignal?.aborted) {
      throw new HttpError('请求已取消', { status: 0, code: 'ABORTED' });
    }
    if (timedOut) {
      throw new HttpError('请求超时，请稍后重试', { status: 0, code: 'TIMEOUT' });
    }
    throw new HttpError('网络请求失败，请检查网络连接后重试', { status: 0, code: 'NETWORK_ERROR' });
  } finally {
    if (timer) clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abortFromOutside);
  }
}

export function errorMessage(error: unknown, fallback = '操作失败'): string {
  if (error instanceof HttpError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export function getErrorCode(error: unknown): string | undefined {
  if (error instanceof HttpError) return error.code;
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}
