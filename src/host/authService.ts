import {
  CaptchaChallenge,
  CaptchaSolution,
  UserInfo,
} from '../shared/types';
import { apiBase, HttpError, joinApi, rawRequest } from './http';

type Awaitable<T> = T | PromiseLike<T>;

export interface SecretStorageLike {
  get(key: string): Awaitable<string | undefined>;
  store(key: string, value: string): Awaitable<void>;
  delete(key: string): Awaitable<void>;
}

export interface MementoLike {
  get<T>(key: string, defaultValue: T): T;
  update(key: string, value: unknown): Awaitable<void>;
}

interface LoginResponse {
  token?: unknown;
  user?: unknown;
}

interface MeResponse {
  id?: unknown;
  uid?: unknown;
  username?: unknown;
  nickname?: unknown;
  role?: unknown;
  avatarExt?: unknown;
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function asNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function normalizeUser(raw: unknown, fallbackUsername?: string): UserInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  const username = asString(record.username) || asString(fallbackUsername);
  if (!username) return undefined;
  const user: UserInfo = { username };
  const id = asString(record.id);
  const uid = asString(record.uid);
  if (id !== undefined) user.id = id;
  if (uid !== undefined) user.uid = uid;
  const nickname = asString(record.nickname);
  if (nickname) user.nickname = nickname;
  const role = asString(record.role);
  if (role) user.role = role;
  const avatarExt = asString(record.avatarExt);
  if (avatarExt) user.avatarExt = avatarExt;
  return user;
}

export function decodeJwtExp(token: string): number | undefined {
  const parts = token.split('.');
  if (parts.length < 2) return undefined;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(Buffer.from(normalized, 'base64').toString('utf8')) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : undefined;
  } catch {
    return undefined;
  }
}

export class AuthService {
  private token: string | null = null;
  private currentUser?: UserInfo;
  private refreshInFlight: Promise<string | null> | null = null;
  private listener?: () => void;
  private initialized = false;

  private readonly tokenKey: string;
  private readonly userKey: string;

  constructor(
    readonly serverUrl: string,
    private readonly secrets: SecretStorageLike,
    private readonly globalState: MementoLike,
  ) {
    const base = apiBase(serverUrl);
    this.tokenKey = `kuaioj.token:${base}`;
    this.userKey = `kuaioj.user:${base}`;
  }

  setOnChange(listener: () => void): void {
    this.listener = listener;
  }

  async init(): Promise<void> {
    this.token = (await this.secrets.get(this.tokenKey)) || null;
    this.currentUser = normalizeUser(this.globalState.get<unknown>(this.userKey, undefined));
    this.initialized = true;
  }

  get isLoggedIn(): boolean {
    return !!this.token;
  }

  get user(): UserInfo | undefined {
    return this.currentUser;
  }

  get isInitialized(): boolean {
    return this.initialized;
  }

  private notify(): void {
    this.listener?.();
  }

  async getCaptcha(): Promise<CaptchaChallenge> {
    const raw = await rawRequest<Record<string, unknown>>(joinApi(this.serverUrl, '/auth/slider-captcha'), {
      timeoutMs: 15_000,
    });
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) {
      throw new HttpError('滑动验证码响应格式异常', { status: 0, code: 'BAD_RESPONSE' });
    }
    if (typeof raw.background !== 'string' || typeof raw.piece !== 'string') {
      throw new HttpError('滑动验证码图片缺失', { status: 0, code: 'BAD_RESPONSE' });
    }
    return {
      id: raw.id,
      background: raw.background,
      piece: raw.piece,
      width: Math.max(1, asNumber(raw.width, 300)),
      height: Math.max(1, asNumber(raw.height, 150)),
      pieceSize: Math.max(1, asNumber(raw.pieceSize, 44)),
      startX: asNumber(raw.startX, 0),
      startY: asNumber(raw.startY, 0),
    };
  }

  async login(username: string, password: string, captcha: CaptchaSolution): Promise<void> {
    const trimmed = username.trim();
    if (!trimmed) throw new Error('请输入用户名');
    if (!password) throw new Error('请输入密码');
    if (!captcha.id) throw new Error('请先完成滑动验证');

    const response = await rawRequest<LoginResponse>(joinApi(this.serverUrl, '/auth/login'), {
      method: 'POST',
      body: {
        username: trimmed,
        password,
        captchaId: captcha.id,
        captchaX: Math.round(captcha.x),
        captchaY: Math.round(captcha.y),
        captchaPath: captcha.path.map((point) => ({
          x: Math.round(point.x),
          y: Math.round(point.y),
          t: Math.max(0, Math.round(point.t)),
          trusted: point.trusted !== false,
        })),
        captchaDurationMs: Math.max(0, Math.round(captcha.durationMs)),
      },
      timeoutMs: 30_000,
    });

    if (!response || typeof response !== 'object' || typeof response.token !== 'string' || !response.token) {
      throw new HttpError('登录响应缺少访问令牌', { status: 0, code: 'BAD_RESPONSE' });
    }

    const token = response.token;
    let user = normalizeUser(response.user, trimmed);

    await this.secrets.store(this.tokenKey, token);
    this.token = token;

    if (!response.user) {
      try {
        const me = await rawRequest<MeResponse>(joinApi(this.serverUrl, '/auth/me'), {
          token,
          timeoutMs: 15_000,
        });
        user = normalizeUser(me, trimmed) || user;
      } catch {
        // 用户信息只用于显示；获取失败不影响登录态。
      }
    }

    user = user || { username: trimmed };
    this.currentUser = user;
    await this.globalState.update(this.userKey, user);
    this.notify();
  }

  async getValidToken(): Promise<string | null> {
    if (!this.token) return null;
    const exp = decodeJwtExp(this.token);
    if (exp !== undefined && exp * 1000 - Date.now() <= 60_000) {
      return this.refresh();
    }
    return this.token;
  }

  refresh(): Promise<string | null> {
    if (!this.token) return Promise.resolve(null);
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.doRefresh().finally(() => {
        this.refreshInFlight = null;
      });
    }
    return this.refreshInFlight;
  }

  private async doRefresh(): Promise<string | null> {
    const current = this.token;
    if (!current) return null;
    try {
      const response = await rawRequest<LoginResponse>(joinApi(this.serverUrl, '/auth/refresh'), {
        method: 'POST',
        token: current,
        timeoutMs: 15_000,
      });
      if (!response || typeof response.token !== 'string' || !response.token) {
        throw new HttpError('登录已失效，请重新登录', { status: 401, code: 'REFRESH_FAILED' });
      }
      this.token = response.token;
      await this.secrets.store(this.tokenKey, response.token);
      const refreshedUser = normalizeUser(response.user);
      if (refreshedUser) {
        this.currentUser = refreshedUser;
        await this.globalState.update(this.userKey, refreshedUser);
      }
      return response.token;
    } catch (error) {
      if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
        await this.clearSession();
        return null;
      }
      throw error;
    }
  }

  async handleUnauthorized(): Promise<void> {
    if (!this.token) return;
    await this.clearSession();
  }

  async logout(): Promise<void> {
    if (!this.token && !this.currentUser) return;
    await this.clearSession();
  }

  private async clearSession(): Promise<void> {
    this.token = null;
    this.currentUser = undefined;
    await this.secrets.delete(this.tokenKey);
    await this.globalState.update(this.userKey, undefined);
    this.notify();
  }

}