import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { HostMessage, WebviewMessage } from '../shared/types';

type MessageHandler = (message: WebviewMessage) => void | Promise<void>;

const ALLOWED_MESSAGE_TYPES = new Set([
  'ready',
  'login',
  'logout',
  'openProblem',
  'refreshProblem',
  'continuePolling',
  'cancelPolling',
  'openExternal',
  'fetchImage',
  'bankRequest',
  'bankOpen',
  'submit',
  'pickLanguage',
  'openCodeEditor',
  'historyRequest',
  'historyOpen',
]);

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return 'https://kuaioj.com';
  }
}

/**
 * 侧边栏视图：题库、题面、评测结果与提交记录。
 * 代码编辑不在这里，而是交给 VS Code 原生编辑器中的 kuaioj: 虚拟云文档。
 */
export class OJViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'kuaioj.view';

  private view?: vscode.WebviewView;
  private handler?: MessageHandler;
  private ready = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly serverUrl: string,
    private readonly version = '0.2.0',
  ) {}

  setMessageHandler(handler: MessageHandler): void {
    this.handler = handler;
    if (this.ready && this.view) {
      queueMicrotask(() => {
        if (this.ready && this.view) {
          void Promise.resolve(handler({ type: 'ready' })).catch(() => undefined);
        }
      });
    }
  }

  get isResolved(): boolean {
    return !!this.view;
  }

  async reveal(): Promise<void> {
    try {
      this.view?.show?.(true);
    } catch {
      // 视图尚未解析时由容器聚焦命令处理。
    }
  }

  post(message: HostMessage): void {
    const view = this.view;
    if (!view) return;
    void view.webview.postMessage(message).then(undefined, () => {
      // webview 被销毁时忽略消息。
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.ready = false;
    const webview = view.webview;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'dist'),
        vscode.Uri.joinPath(this.extensionUri, 'media'),
      ],
    };

    webview.onDidReceiveMessage((message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const type = (message as { type?: unknown }).type;
      if (typeof type !== 'string' || !ALLOWED_MESSAGE_TYPES.has(type)) return;
      if (type === 'ready') this.ready = true;
      void Promise.resolve(this.handler?.(message as WebviewMessage)).catch(() => undefined);
    });

    view.onDidDispose(() => {
      if (this.view === view) {
        this.view = undefined;
        this.ready = false;
      }
    });

    webview.html = this.buildHtml(webview);
  }

  dispose(): void {
    this.view = undefined;
    this.ready = false;
  }

  private buildHtml(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('hex');
    const dist = vscode.Uri.joinPath(this.extensionUri, 'dist');
    const media = vscode.Uri.joinPath(this.extensionUri, 'media');
    const katexCss = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css'));
    const appCss = webview.asWebviewUri(vscode.Uri.joinPath(media, 'oj.css'));
    const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'));
    const logo = webview.asWebviewUri(vscode.Uri.joinPath(media, 'kuaioj.png'));
    const avatar = webview.asWebviewUri(vscode.Uri.joinPath(media, 'about-avatar.png'));
    const origin = originOf(this.serverUrl);
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} ${origin} data: blob:`,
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
  <link rel="stylesheet" href="${katexCss}">
  <link rel="stylesheet" href="${appCss}">
  <title>酷爱OJ</title>
</head>
<body>
  <div id="app">
    <header class="topbar">
      <div class="title-row">
        <img class="brand-mark brand-logo" src="${logo}" alt="">
        <span class="brand-name">酷爱OJ</span>
        <span class="spacer"></span>
        <span id="account-label" class="account-label">未登录</span>
        <button id="btn-login" class="btn subtle" type="button">登录</button>
        <button id="btn-logout" class="btn subtle" type="button" hidden>退出</button>
      </div>
    </header>

    <nav class="tabs" role="tablist" aria-label="酷爱OJ 视图">
      <button id="tab-bank" class="tab active" type="button" role="tab" aria-selected="true" data-tab="bank">题库</button>
      <button id="tab-statement" class="tab" type="button" role="tab" aria-selected="false" data-tab="statement">题面</button>
      <button id="tab-result" class="tab" type="button" role="tab" aria-selected="false" data-tab="result">结果 <span id="result-pill" class="result-pill" hidden></span></button>
      <button id="tab-history" class="tab" type="button" role="tab" aria-selected="false" data-tab="history">记录</button>
      <button id="tab-about" class="tab" type="button" role="tab" aria-selected="false" data-tab="about">关于</button>
    </nav>

    <main class="content">
      <section id="pane-bank" class="pane active" role="tabpanel" aria-labelledby="tab-bank">
        <div class="bank-toolbar">
          <div class="bank-search">
            <input id="bank-search" class="bank-search-input" type="search" placeholder="搜索题目名称" maxlength="100" autocomplete="off" spellcheck="false" aria-label="搜索题目名称">
            <button id="bank-search-btn" class="btn subtle" type="button">搜索</button>
          </div>
          <div class="bank-summary-row">
            <span id="bank-summary" class="bank-summary"></span>
            <span class="spacer"></span>
            <button id="btn-open-by-code" class="btn subtler" type="button" title="输入题号直接打开">按题号打开</button>
          </div>
        </div>
        <div id="bank-list" class="bank-list"></div>
      </section>

      <section id="pane-statement" class="pane" role="tabpanel" aria-labelledby="tab-statement">
        <div class="problem-heading">
          <span id="problem-code" class="code-badge" hidden></span>
          <h1 id="problem-title" class="problem-title">从题库选择一道题</h1>
        </div>
        <div id="problem-meta" class="problem-meta" hidden></div>
        <div class="problem-actions">
          <button id="btn-open-code" class="btn subtle" type="button" title="在 VS Code 原生编辑器中打开云代码">打开代码</button>
          <button id="btn-language" class="btn subtler" type="button" title="切换提交语言">语言：C++17</button>
          <button id="btn-submit" class="btn primary" type="button" title="提交当前题目的云代码">提交代码</button>
          <button id="btn-refresh" class="btn subtler" type="button" title="刷新题面">刷新</button>
        </div>
        <div id="statement-content"></div>
      </section>

      <section id="pane-result" class="pane" role="tabpanel" aria-labelledby="tab-result">
        <div id="result-content"></div>
      </section>

      <section id="pane-history" class="pane" role="tabpanel" aria-labelledby="tab-history">
        <div id="history-content"></div>
      </section>

      <section id="pane-about" class="pane" role="tabpanel" aria-labelledby="tab-about">
        <div class="about-profile">
          <img class="about-avatar" src="${avatar}" alt="蛋小蓝头像">
          <div class="about-profile-name">蛋小蓝</div>
          <div class="about-profile-alias"><code>lch</code></div>
        </div>

        <div class="about-section-title">友情链接</div>
        <div class="about-links">
          <button class="about-link" type="button" data-action="openExternal" data-url="https://246644.xyz">
            <span class="about-link-badge about-badge-web">网</span>
            <span class="about-link-text"><span class="about-link-title">个人网站</span><span class="about-link-desc">246644.xyz</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
          <button class="about-link" type="button" data-action="openExternal" data-url="https://kuaioj.com/users/cavan">
            <span class="about-link-badge about-link-badge-img"><img src="${logo}" alt="KUAIOJ"></span>
            <span class="about-link-text"><span class="about-link-title">KUAIOJ</span><span class="about-link-desc">kuaioj.com/users/cavan</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
          <button class="about-link" type="button" data-action="openExternal" data-url="https://www.luogu.com.cn/user/1850520">
            <span class="about-link-badge about-badge-lg">洛</span>
            <span class="about-link-text"><span class="about-link-title">洛谷</span><span class="about-link-desc">luogu.com.cn/user/1850520</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
          <button class="about-link" type="button" data-action="openExternal" data-url="https://space.bilibili.com/3493095616284680">
            <span class="about-link-badge about-badge-bili">B</span>
            <span class="about-link-text"><span class="about-link-title">哔哩哔哩</span><span class="about-link-desc">space.bilibili.com/3493095616284680</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
          <button class="about-link" type="button" data-action="openExternal" data-url="https://github.com/cavanluo666">
            <span class="about-link-badge about-badge-gh">GH</span>
            <span class="about-link-text"><span class="about-link-title">GitHub</span><span class="about-link-desc">github.com/cavanluo666</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
        </div>

        <div class="about-card">
          <h3>关于本站</h3>
          <p><strong>KUAIOJ 课件库</strong>收录信息学奥赛相关的课件资料，涵盖语言基础、数据结构与数学基础。</p>
          <p>课件支持搜索与科目筛选，可在浏览器中直接播放。</p>
          <p class="about-credit">本站由 <strong>蛋小蓝（lch）</strong> 制作与维护。</p>
        </div>

        <div class="about-card">
          <h3>关于本插件</h3>
          <p>在 VS Code 侧边栏中浏览题库、查看题面、提交代码和查看评测结果；代码在 VS Code 原生编辑器中以云端虚拟文档编辑，不读写本地代码文件。</p>
          <p class="about-meta">版本 ${this.version} · <button class="about-inline-link" type="button" data-action="openExternal" data-url="https://kuaioj.com">kuaioj.com</button></p>
        </div>
      </section>
    </main>
  </div>
  <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}