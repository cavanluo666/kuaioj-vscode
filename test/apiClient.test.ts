import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, AuthHooks } from '../src/host/apiClient';
import { HttpError } from '../src/host/http';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeAuth(): AuthHooks & {
  getValidToken: ReturnType<typeof vi.fn>;
  refresh: ReturnType<typeof vi.fn>;
  handleUnauthorized: ReturnType<typeof vi.fn>;
} {
  return {
    getValidToken: vi.fn(async () => 'old-token'),
    refresh: vi.fn(async () => 'new-token'),
    handleUnauthorized: vi.fn(async () => undefined),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ApiClient', () => {
  it('普通 GET 遇到 401 时刷新令牌并重试一次', async () => {
    const auth = makeAuth();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: '未登录或登录已过期' }, 401))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient('https://kuaioj.com', auth, 0);
    await expect(client.get('/problems/A1000')).resolves.toEqual({ ok: true });

    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondInit = fetchMock.mock.calls[1][1] as RequestInit;
    expect((secondInit.headers as Record<string, string>).Authorization).toBe('Bearer new-token');
    expect(auth.handleUnauthorized).not.toHaveBeenCalled();
  });

  it('关闭 allowAuthRetry 的 POST 收到 401 后不刷新、不重发', async () => {
    const auth = makeAuth();
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ message: '未登录或登录已过期' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient('https://kuaioj.com', auth, 0);
    await expect(
      client.post('/submissions', { problemId: 'A1000' }, { allowAuthRetry: false }),
    ).rejects.toThrow('未登录或登录已过期');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.handleUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('429 错误保留服务端消息与 Retry-After', async () => {
    const auth = makeAuth();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: '操作过于频繁，请稍后再试' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '7' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient('https://kuaioj.com', auth, 0);
    const error = await client.get('/problems/A1000').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(429);
    expect((error as HttpError).message).toBe('操作过于频繁，请稍后再试');
    expect((error as HttpError).retryAfterMs).toBe(7000);
  });

  it('按顺序串行发送请求，请求之间保持最小间隔', async () => {
    const auth = makeAuth();
    const starts: number[] = [];
    const fetchMock = vi.fn(async () => {
      starts.push(Date.now());
      return jsonResponse({ ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient('https://kuaioj.com', auth, 30);
    await Promise.all([client.get('/a'), client.get('/b'), client.get('/c')]);

    expect(starts).toHaveLength(3);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(20);
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(20);
  });
});
