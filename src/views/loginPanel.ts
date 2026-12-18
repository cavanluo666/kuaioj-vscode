import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { AuthService } from '../host/authService';
import { apiBase } from '../host/http';
import { CaptchaSolution } from '../shared/types';

function sanitizeCaptcha(raw: unknown): CaptchaSolution | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = typeof value.id === 'string' ? value.id : '';
  const x = Number(value.x);
  const y = Number(value.y);
  const durationMs = Number(value.durationMs);
  if (!id || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(durationMs)) return null;
  if (!Array.isArray(value.path)) return null;
  const points = value.path.slice(0, 2000).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const point = item as Record<string, unknown>;
    const px = Number(point.x);
    const py = Number(point.y);
    const pt = Number(point.t);
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pt)) return [];
    return [{ x: px, y: py, t: pt, trusted: point.trusted !== false }];
  });
  if (!points.length) return null;
  return { id, x, y, durationMs, path: points };
}

export class LoginPanel {
  private panel?: vscode.WebviewPanel;
  private pending?: Promise<boolean>;
  private resolvePending?: (value: boolean) => void;
  private settled = false;
  private busy = false;
  private captchaSequence = 0;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly auth: AuthService,
    private readonly serverUrl: string,
  ) {}

  show(): Promise<boolean> {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Active);
      return this.pending ?? Promise.resolve(false);
    }

    this.settled = false;
    this.busy = false;
    this.pending = new Promise<boolean>((resolve) => {
      this.resolvePending = resolve;
    });

    const panel = vscode.window.createWebviewPanel(
      'kuaioj.login',
      '登录酷爱OJ',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist'),
          vscode.Uri.joinPath(this.extensionUri, 'media'),
        ],
      },
    );
    this.panel = panel;

    panel.webview.onDidReceiveMessage((message: unknown) => {
      void this.handleMessage(message);
    });
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.settle(false);
      this.pending = undefined;
      this.resolvePending = undefined;
    });

    panel.webview.html = this.buildHtml(panel.webview);
    return this.pending;
  }

  private settle(value: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.resolvePending?.(value);
  }

  private post(message: unknown): void {
    const panel = this.panel;
    if (!panel) return;
    void panel.webview.postMessage(message).then(undefined, () => undefined);
  }

  private async handleMessage(raw: unknown): Promise<void> {
    if (!raw || typeof raw !== 'object') return;
    const message = raw as Record<string, unknown>;
    const type = message.type;

    switch (type) {
      case 'ready':
        void this.sendCaptcha();
        break;
      case 'refreshCaptcha':
        if (!this.busy) void this.sendCaptcha();
        break;
      case 'cancel':
        this.settle(false);
        this.panel?.dispose();
        break;
      case 'openSite':
        void vscode.env.openExternal(vscode.Uri.parse(`${apiBase(this.serverUrl)}/`));
        break;
      case 'login':
        await this.handleLogin(message);
        break;
    }
  }

  private async sendCaptcha(): Promise<void> {
    const sequence = ++this.captchaSequence;
    try {
      const captcha = await this.auth.getCaptcha();
      if (sequence !== this.captchaSequence || !this.panel) return;
      this.post({ type: 'captcha', captcha });
    } catch (error) {
      if (sequence !== this.captchaSequence || !this.panel) return;
      this.post({
        type: 'captchaError',
        message: error instanceof Error && error.message ? error.message : '验证码加载失败',
      });
    }
  }

  private async handleLogin(message: Record<string, unknown>): Promise<void> {
    if (this.busy) return;
    const username = typeof message.username === 'string' ? message.username.trim() : '';
    const password = typeof message.password === 'string' ? message.password : '';
    const captcha = sanitizeCaptcha(message.captcha);
    if (!username || !password) {
      this.post({ type: 'loginError', message: '请输入用户名和密码' });
      return;
    }
    if (!captcha) {
      this.post({ type: 'loginError', message: '滑动验证数据不完整，请重新拖动验证' });
      return;
    }

    this.busy = true;
    this.post({ type: 'busy', busy: true });
    try {
      await this.auth.login(username, password, captcha);
      this.busy = false;
      this.settle(true);
      this.post({ type: 'success' });
      setTimeout(() => {
        this.panel?.dispose();
      }, 450);
    } catch (error) {
      this.busy = false;
      this.post({
        type: 'loginError',
        message: error instanceof Error && error.message ? error.message : '登录失败，请重试',
      });
      // 登录失败后换取一张新验证码；不自动重试登录请求。
      void this.sendCaptcha();
    }
  }

  private buildHtml(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('hex');
    const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
    const media = vscode.Uri.joinPath(this.extensionUri, 'media');
    const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'login.css'));
    const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'login.js'));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
      "connect-src 'none'",
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${css}">
  <title>登录酷爱OJ</title>
</head>
<body>
  <main class="login-card">
    <h1>登录酷爱OJ</h1>
    <p class="subtitle">登录后即可在 VS Code 中查看题面、提交代码并查看评测结果。</p>
    <form id="login-form" novalidate>
      <label class="field">
        <span>用户名</span>
        <input id="username" name="username" type="text" autocomplete="username" spellcheck="false" placeholder="酷爱OJ 用户名" required>
      </label>
      <label class="field">
        <span>密码</span>
        <span class="password-wrap">
          <input id="password" name="password" type="password" autocomplete="current-password" placeholder="密码" required>
          <button id="toggle-password" type="button" class="link-button" aria-label="显示密码">显示</button>
        </span>
      </label>
      <div class="field">
        <span>滑动验证</span>
        <div id="captcha-track" class="captcha-track">
          <img id="captcha-bg" class="captcha-bg" alt="" draggable="false">
          <button id="captcha-knob" class="captcha-knob" type="button" aria-label="拖动拼图到图中缺口处">
            <img id="captcha-piece" alt="" draggable="false">
          </button>
          <span id="captcha-tip" class="captcha-tip">按住方块，拖到图中缺口处</span>
        </div>
        <div class="captcha-meta">
          <span id="captcha-status" class="captcha-status">验证码加载中…</span>
          <button id="refresh-captcha" type="button" class="link-button">刷新验证码</button>
        </div>
      </div>
      <div id="login-error" class="error-box" role="alert" hidden></div>
      <div class="actions">
        <button id="cancel-button" type="button" class="btn secondary">取消</button>
        <button id="login-button" type="submit" class="btn primary" disabled>登录</button>
      </div>
    </form>
    <button id="open-site" type="button" class="link-button site-link">在浏览器中打开酷爱OJ</button>
    <p class="privacy-note">密码只用于本次登录，不会保存；访问令牌存放在 VS Code 安全存储中。</p>
  </main>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}
