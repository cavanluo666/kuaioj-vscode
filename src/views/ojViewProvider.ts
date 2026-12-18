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
    private readonly version = '0.4.0',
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
    const siteIcon = webview.asWebviewUri(vscode.Uri.joinPath(media, 'site.png'));
    const luoguIcon = webview.asWebviewUri(vscode.Uri.joinPath(media, 'luogu.png'));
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

        <div class="about-section-title">相关链接</div>
        <div class="about-links">
          <button class="about-link" type="button" data-action="openExternal" data-url="https://246644.xyz">
            <span class="about-link-icon"><img src="${siteIcon}" alt="个人网站图标"></span>
            <span class="about-link-text"><span class="about-link-title">个人网站</span><span class="about-link-desc">246644.xyz</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
          <button class="about-link" type="button" data-action="openExternal" data-url="https://kuaioj.com/users/cavan">
            <span class="about-link-icon"><img src="${logo}" alt="KUAIOJ 图标"></span>
            <span class="about-link-text"><span class="about-link-title">KUAIOJ</span><span class="about-link-desc">kuaioj.com/users/cavan</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
          <button class="about-link" type="button" data-action="openExternal" data-url="https://www.luogu.com.cn/user/1850520">
            <span class="about-link-icon"><img src="${luoguIcon}" alt="洛谷图标"></span>
            <span class="about-link-text"><span class="about-link-title">洛谷</span><span class="about-link-desc">luogu.com.cn/user/1850520</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
          <button class="about-link" type="button" data-action="openExternal" data-url="https://space.bilibili.com/3493095616284680">
            <span class="about-link-icon about-icon-bili"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM6.64 9.96c.373 0 .67.124.893.373.223.249.334.551.334.907v3.44c0 .356-.111.658-.334.907-.223.249-.52.373-.893.373-.373 0-.67-.124-.893-.373-.223-.249-.334-.551-.334-.907v-3.44c0-.356.111-.658.334-.907.223-.249.52-.373.893-.373zm10.72 0c.373 0 .67.124.893.373.223.249.334.551.334.907v3.44c0 .356-.111.658-.334.907-.223.249-.52.373-.893.373-.373 0-.67-.124-.893-.373-.223-.249-.334-.551-.334-.907v-3.44c0-.356.111-.658.334-.907.223-.249.52-.373.893-.373z"/></svg></span>
            <span class="about-link-text"><span class="about-link-title">哔哩哔哩</span><span class="about-link-desc">space.bilibili.com/3493095616284680</span></span>
            <span class="about-link-arrow">↗</span>
          </button>
          <button class="about-link" type="button" data-action="openExternal" data-url="https://github.com/cavanluo666">
            <span class="about-link-icon about-icon-gh"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg></span>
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
          <p class="about-meta">版本 ${this.version} · 官网 <button class="about-inline-link" type="button" data-action="openExternal" data-url="https://vscode-kuai.246644.xyz/">vscode-kuai.246644.xyz</button></p>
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