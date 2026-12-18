import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService, decodeJwtExp, MementoLike, SecretStorageLike } from '../src/host/authService';

class MemorySecrets implements SecretStorageLike {
  private readonly map = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.map.get(key);
  }

  async store(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  values(): string[] {
    return [...this.map.values()];
  }
}

class MemoryMemento implements MementoLike {
  private readonly map = new Map<string, unknown>();

  get<T>(key: string, defaultValue: T): T {
    return (this.map.has(key) ? this.map.get(key) : defaultValue) as T;
  }

  async update(key: string, value: unknown): Promise<void> {
    if (value === undefined) this.map.delete(key);
    else this.map.set(key, value);
  }

  dump(): string {
    return JSON.stringify([...this.map.entries()]);
  }
}

const SERVER = 'https://kuaioj.com';
const TOKEN_KEY = 'kuaioj.token:https://kuaioj.com';
const USER_KEY = 'kuaioj.user:https://kuaioj.com';

function makeJwt(expSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ exp: expSeconds, sub: 'tester' })).toString('base64url');
  return `${header}.${payload}.signature`;
}

function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const nowSeconds = (): number => Math.floor(Date.now() / 1000);
const fakeCaptcha = {
  id: 'captcha-1',
  x: 123,
  y: 45,
  durationMs: 850,
  path: [{ x: 1, y: 2, t: 3, trusted: true }],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AuthService', () => {
  it('登录时提交滑块字段，持久化令牌与用户，不保存密码', async () => {
    const token = makeJwt(nowSeconds() + 3600);
    const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const url = String(input);
      if (url === `${SERVER}/api/auth/login`) {
        return jsonResponse({ token, user: { id: 7, username: 'tester', nickname: '小测' } });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const secrets = new MemorySecrets();
    const memento = new MemoryMemento();
    const auth = new AuthService(SERVER, secrets, memento);
    await auth.init();

    const password = 'unit-test-password';
    await auth.login('tester', password, fakeCaptcha);

    expect(auth.isLoggedIn).toBe(true);
    expect(auth.user?.username).toBe('tester');
    expect(auth.user?.nickname).toBe('小测');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${SERVER}/api/auth/login`);
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      username: 'tester',
      password,
      captchaId: 'captcha-1',
      captchaX: 123,
      captchaY: 45,
      captchaDurationMs: 850,
      captchaPath: [{ x: 1, y: 2, t: 3, trusted: true }],
    });

    expect(await secrets.get(TOKEN_KEY)).toBe(token);
    expect((await memento.get<{ username?: string }>(USER_KEY, {})).username).toBe('tester');
    expect(JSON.stringify(secrets.values())).not.toContain(password);
    expect(memento.dump()).not.toContain(password);
  });

  it('访问令牌临近过期时自动刷新并写回 SecretStorage', async () => {
    const oldToken = makeJwt(nowSeconds() + 10);
    const newToken = makeJwt(nowSeconds() + 3600);
    const secrets = new MemorySecrets();
    await secrets.store(TOKEN_KEY, oldToken);
    const memento = new MemoryMemento();
    await memento.update(USER_KEY, { username: 'tester' });

    const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const url = String(input);
      if (url === `${SERVER}/api/auth/refresh`) {
        return jsonResponse({ token: newToken });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const auth = new AuthService(SERVER, secrets, memento);
    await auth.init();
    const token = await auth.getValidToken();

    expect(token).toBe(newToken);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${SERVER}/api/auth/refresh`);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${oldToken}`);
    expect(await secrets.get(TOKEN_KEY)).toBe(newToken);
  });

  it('并发刷新只发送一个 refresh 请求', async () => {
    const oldToken = makeJwt(nowSeconds() + 10);
    const newToken = makeJwt(nowSeconds() + 3600);
    const secrets = new MemorySecrets();
    await secrets.store(TOKEN_KEY, oldToken);
    const memento = new MemoryMemento();
    const auth = new AuthService(SERVER, secrets, memento);
    await auth.init();

    const response = deferred<Response>();
    const fetchMock = vi.fn(async () => response.promise);
    vi.stubGlobal('fetch', fetchMock);

    const first = auth.refresh();
    const second = auth.refresh();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    response.resolve(jsonResponse({ token: newToken }));
    await expect(Promise.all([first, second])).resolves.toEqual([newToken, newToken]);
    expect(await secrets.get(TOKEN_KEY)).toBe(newToken);
  });

  it('refresh 返回 401 时清空登录态', async () => {
    const secrets = new MemorySecrets();
    await secrets.store(TOKEN_KEY, makeJwt(nowSeconds() - 5));
    const memento = new MemoryMemento();
    const fetchMock = vi.fn(async () => jsonResponse({ message: '未登录或登录已过期' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const auth = new AuthService(SERVER, secrets, memento);
    await auth.init();
    const token = await auth.getValidToken();

    expect(token).toBeNull();
    expect(auth.isLoggedIn).toBe(false);
    expect(await secrets.get(TOKEN_KEY)).toBeUndefined();
  });

  it('登录失败时抛出服务端消息，且不写入任何令牌', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ message: '请先完成滑动验证' }, 400));
    vi.stubGlobal('fetch', fetchMock);

    const secrets = new MemorySecrets();
    const auth = new AuthService(SERVER, secrets, new MemoryMemento());
    await auth.init();

    await expect(auth.login('tester', 'pw', fakeCaptcha)).rejects.toThrow('请先完成滑动验证');
    expect(auth.isLoggedIn).toBe(false);
    expect(secrets.values()).toHaveLength(0);
  });

  it('滑块验证码响应会补齐默认尺寸', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        id: 'captcha-2',
        background: 'data:image/png;base64,AAA',
        piece: 'data:image/png;base64,BBB',
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const auth = new AuthService(SERVER, new MemorySecrets(), new MemoryMemento());
    const captcha = await auth.getCaptcha();

    expect(captcha).toEqual({
      id: 'captcha-2',
      background: 'data:image/png;base64,AAA',
      piece: 'data:image/png;base64,BBB',
      width: 300,
      height: 150,
      pieceSize: 44,
      startX: 0,
      startY: 0,
    });
  });

  it('decodeJwtExp 能读取 exp，非 JWT 返回 undefined', () => {
    expect(decodeJwtExp(makeJwt(123456))).toBe(123456);
    expect(decodeJwtExp('not-a-jwt')).toBeUndefined();
  });
});