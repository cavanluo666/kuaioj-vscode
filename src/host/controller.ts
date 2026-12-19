import * as vscode from 'vscode';
import { AuthService } from './authService';
import { ApiClient } from './apiClient';
import { ProblemService } from './problemService';
import { SubmissionService } from './submissionService';
import { Poller, PollSnapshot } from './poller';
import { OJViewProvider } from '../views/ojViewProvider';
import { LoginPanel } from '../views/loginPanel';
import {
  isFinalSubmissionStatus,
  Language,
  LatestCode,
  ProblemBankState,
  ProblemViewState,
  SubmissionHistoryState,
  SubmissionViewState,
  SUPPORTED_LANGUAGES,
  ViewState,
  WebviewMessage,
} from '../shared/types';
import { isLanguage } from '../shared/languages';
import { apiBase, errorMessage, HttpError } from './http';
import { CodeWorkspace } from './codeWorkspace';
import { buildSourceStamp } from './sourceStamp';

interface ProblemPickItem extends vscode.QuickPickItem {
  code?: string;
  input?: boolean;
}

interface LanguagePickItem extends vscode.QuickPickItem {
  language?: Language;
  toggleOptimize?: boolean;
}

const CURRENT_PROBLEM_KEY = 'kuaioj.currentProblem';
const RECENT_PROBLEMS_KEY = 'kuaioj.recentProblems';
const PREFERRED_LANGUAGE_KEY = 'kuaioj.preferredLanguage';
const MAX_CODE_LENGTH = 102400;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_CACHE = 30;
const MAX_CODE_DRAFT_PROBLEMS = 50;
const BANK_PAGE_SIZE = 20;
const HISTORY_PAGE_SIZE = 20;

export function normalizeServerUrl(value: string | undefined): string {
  const fallback = 'https://kuaioj.com';
  const raw = String(value || '').trim() || fallback;
  try {
    const url = new URL(raw);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return fallback;
    return url.href.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function idleBankState(): ProblemBankState {
  return {
    status: 'idle',
    keyword: '',
    page: 0,
    pageSize: BANK_PAGE_SIZE,
    total: 0,
    items: [],
    loadingMore: false,
  };
}

function idleHistoryState(): SubmissionHistoryState {
  return {
    status: 'idle',
    items: [],
    page: 0,
    pageSize: HISTORY_PAGE_SIZE,
    total: 0,
    loadingMore: false,
  };
}

const VALID_CODE = /^[A-Za-z0-9_-]{1,40}$/;

export class KuaiojController implements vscode.Disposable {
  readonly serverUrl: string;

  private readonly auth: AuthService;
  private readonly api: ApiClient;
  private readonly problemService: ProblemService;
  private readonly submissionService: SubmissionService;
  private readonly loginPanel: LoginPanel;
  private readonly poller: Poller;
  private readonly code: CodeWorkspace;

  private problemState: ProblemViewState = { status: 'idle' };
  private bankState: ProblemBankState = idleBankState();
  private submissionState: SubmissionViewState = { phase: 'idle' };
  private historyState: SubmissionHistoryState = idleHistoryState();
  private preferredLanguage?: Language;
  private currentCode?: string;
  private autoPoll: boolean;
  private optimize: boolean;
  private submitting = false;
  private disposed = false;
  private authEpoch = 0;
  private problemRequestSeq = 0;
  private bankRequestSeq = 0;
  private historyRequestSeq = 0;
  private readonly imageCache = new Map<string, string>();
  private imageQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly view: OJViewProvider,
    private readonly statusBar: vscode.StatusBarItem,
    private readonly output: vscode.OutputChannel,
  ) {
    const config = vscode.workspace.getConfiguration('kuaioj');
    this.serverUrl = normalizeServerUrl(config.get<string>('serverUrl'));
    this.autoPoll = config.get<boolean>('autoPoll', true);
    this.optimize = config.get<boolean>('optimize', true);

    this.auth = new AuthService(this.serverUrl, context.secrets, context.globalState);
    this.api = new ApiClient(this.serverUrl, {
      getValidToken: () => this.auth.getValidToken(),
      refresh: () => this.auth.refresh(),
      handleUnauthorized: () => this.auth.handleUnauthorized(),
    });
    this.problemService = new ProblemService(this.api, this.serverUrl);
    this.submissionService = new SubmissionService(this.api);
    this.code = new CodeWorkspace();
    this.loginPanel = new LoginPanel(context.extensionUri, this.auth, this.serverUrl);
    this.poller = new Poller({
      fetchSubmission: (id, signal) => this.submissionService.get(id, signal),
      onUpdate: (snapshot) => this.handlePollUpdate(snapshot),
    });

    this.statusBar.command = 'kuaioj.openPage';
  }

  async initialize(): Promise<void> {
    this.view.setMessageHandler((message) => this.handleViewMessage(message));
    this.auth.setOnChange(() => this.onAuthChanged());

    await this.auth.init();

    const config = vscode.workspace.getConfiguration('kuaioj');
    this.autoPoll = config.get<boolean>('autoPoll', true);
    this.optimize = config.get<boolean>('optimize', true);
    this.currentCode = this.context.workspaceState.get<string>(CURRENT_PROBLEM_KEY);
    const savedLanguage = this.context.workspaceState.get<string>(PREFERRED_LANGUAGE_KEY);
    this.preferredLanguage = isLanguage(savedLanguage) ? savedLanguage : undefined;

    this.updateContextKeys();
    this.updateStatusBar();
    // 页面如果已经就绪，补发包含最新登录态的完整状态。
    this.sendBootstrap();
  }

  private onAuthChanged(): void {
    this.authEpoch++;
    const loggedIn = this.auth.isLoggedIn;
    if (this.poller.isActive) this.poller.cancel('登录状态已变更，已停止查询');
    this.submitting = false;
    this.problemRequestSeq++;
    this.bankRequestSeq++;
    this.historyRequestSeq++;
    this.problemState = { status: 'idle' };
    this.submissionState = { phase: 'idle' };
    this.bankState = idleBankState();
    this.historyState = idleHistoryState();
    if (!loggedIn) void this.resetCodeForLogout();
    this.problemService.clearCache();
    this.imageCache.clear();

    this.view.post({ type: 'auth', auth: this.authView() });
    this.view.post({ type: 'problem', problem: this.problemState });
    this.view.post({ type: 'bank', bank: this.bankState });
    this.view.post({ type: 'submission', submission: this.submissionState });
    this.view.post({ type: 'history', history: this.historyState });
    if (loggedIn) {
      this.view.post({ type: 'settings', preferredLanguage: this.preferredLanguage, autoPoll: this.autoPoll, optimize: this.optimize });
    }
    this.updateContextKeys();
    this.updateStatusBar();
  }

  private authView(): { loggedIn: boolean; username?: string; nickname?: string } {
    return {
      loggedIn: this.auth.isLoggedIn,
      username: this.auth.user?.username,
      nickname: this.auth.user?.nickname,
    };
  }

  private viewState(): ViewState {
    return {
      auth: this.authView(),
      problem: this.problemState,
      bank: this.bankState,
      submission: this.submissionState,
      history: this.historyState,
      preferredLanguage: this.preferredLanguage,
      autoPoll: this.autoPoll,
      optimize: this.optimize,
      serverUrl: this.serverUrl,
    };
  }

  private sendBootstrap(): void {
    this.view.post({ type: 'bootstrap', state: this.viewState() });
  }

  private updateContextKeys(): void {
    void vscode.commands.executeCommand('setContext', 'kuaioj.loggedIn', this.auth.isLoggedIn);
    void vscode.commands.executeCommand('setContext', 'kuaioj.hasProblem', this.problemState.status === 'loaded');
  }

  private updateStatusBar(): void {
    let text = '$(account) 酷爱OJ';
    let tooltip = '酷爱OJ 云端工作台';
    const code = this.problemState.problem?.code || this.currentCode;
    const sub = this.submissionState;

    if (this.auth.isLoggedIn) {
      if (sub.phase === 'submitting') {
        text = '$(cloud-upload) 提交中';
        tooltip = '正在提交代码到酷爱OJ';
      } else if (sub.phase === 'polling') {
        text = `$(sync~spin) ${code || '酷爱OJ'} 评测中`;
        tooltip = '正在低频查询评测结果';
      } else if (sub.phase === 'paused') {
        text = `$(watch) ${code || '酷爱OJ'} 待查询`;
        tooltip = sub.message || '评测尚未结束，打开酷爱OJ页面继续查询';
      } else if (sub.phase === 'done' && sub.submission) {
        const status = sub.submission.status.toUpperCase();
        const icon = status === 'AC'
          ? '$(check)'
          : status === 'PC'
            ? '$(warning)'
            : '$(error)';
        text = `${icon} ${code || '酷爱OJ'} ${status}`;
        tooltip = `最近提交 #${sub.submission.seq ?? sub.submission.id}：${status}`;
      } else if (sub.phase === 'error') {
        text = `$(warning) ${code || '酷爱OJ'} 查询异常`;
        tooltip = sub.message || '评测结果查询异常';
      } else if (this.problemState.status === 'loaded' && code) {
        text = `$(book) ${code}`;
        tooltip = `当前题目：${code}`;
      } else if (this.problemState.status === 'loading' && code) {
        text = `$(sync~spin) ${code}`;
        tooltip = '正在加载题面';
      } else {
        text = '$(book) 酷爱OJ';
        tooltip = '点击打开酷爱OJ云端工作台';
      }
      tooltip = `${tooltip}\n账号：${this.auth.user?.username || '已登录'}`;
    } else {
      tooltip = `未登录 · ${this.serverUrl}`;
    }

    this.statusBar.text = text;
    this.statusBar.tooltip = tooltip;
    this.statusBar.show();
  }

  /** 聚焦侧边栏的酷爱OJ视图。 */
  async openPage(): Promise<void> {
    try {
      await vscode.commands.executeCommand('workbench.view.extension.kuaioj');
    } catch {
      // 容器聚焦失败时仍尝试 reveal。
    }
    await this.view.reveal();
  }

  private async ensureLoggedIn(): Promise<boolean> {
    if (this.auth.isLoggedIn) return true;
    return this.loginPanel.show();
  }

  async login(): Promise<boolean> {
    if (this.auth.isLoggedIn) {
      void vscode.window.showInformationMessage('已经登录酷爱OJ。');
      await this.openPage();
      return true;
    }
    const ok = await this.loginPanel.show();
    if (ok) {
      void vscode.window.showInformationMessage('酷爱OJ 登录成功。');
      await this.openPage();
    }
    return ok;
  }

  async logout(): Promise<void> {
    if (!this.auth.isLoggedIn) {
      void vscode.window.showInformationMessage('目前尚未登录酷爱OJ。');
      return;
    }
    if (this.poller.isActive) this.poller.cancel('已退出登录');
    await this.auth.logout();
    void vscode.window.showInformationMessage('已退出酷爱OJ登录。');
  }

  private recentProblems(): string[] {
    const stored = this.context.workspaceState.get<unknown>(RECENT_PROBLEMS_KEY, []);
    return Array.isArray(stored) ? stored.filter((item): item is string => typeof item === 'string') : [];
  }

  private rememberRecent(code: string): void {
    this.currentCode = code;
    const next = [code, ...this.recentProblems().filter((item) => item !== code)].slice(0, 10);
    void this.context.workspaceState.update(CURRENT_PROBLEM_KEY, code);
    void this.context.workspaceState.update(RECENT_PROBLEMS_KEY, next);
  }

  private async pickProblemCode(): Promise<string | undefined> {
    const recents = this.recentProblems();
    if (recents.length) {
      const items: ProblemPickItem[] = [
        ...recents.map((code) => ({ label: code, description: '最近打开', code })),
        { label: '$(edit) 输入其他题号…', description: '手动输入新的题号', input: true, alwaysShow: true },
      ];
      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: '选择最近打开的题目，或输入新的题号',
        ignoreFocusOut: true,
      });
      if (!picked) return undefined;
      if (picked.code) return picked.code;
    }

    const value = await vscode.window.showInputBox({
      title: '打开酷爱OJ题目',
      prompt: '输入酷爱OJ题号（例如 A1000）',
      placeHolder: 'A1000',
      value: this.currentCode || '',
      ignoreFocusOut: true,
      validateInput: (input) => {
        const code = input.trim();
        if (!code) return '题号不能为空';
        if (!VALID_CODE.test(code)) return '题号只能包含字母、数字、下划线和短横线';
        return undefined;
      },
    });
    return value?.trim() || undefined;
  }

  async openProblem(): Promise<void> {
    if (!(await this.ensureLoggedIn())) return;
    await this.openPage();
    const code = await this.pickProblemCode();
    if (code) await this.loadProblem(code);
  }

  private resetHistory(): void {
    this.historyRequestSeq++;
    this.historyState = idleHistoryState();
    this.view.post({ type: 'history', history: this.historyState });
  }

  async loadProblem(code: string, force = false, openCode = true): Promise<void> {
    const trimmed = code.trim();
    if (!trimmed) return;
    if (!this.auth.isLoggedIn) {
      if (!(await this.ensureLoggedIn())) return;
    }

    const switchingProblem = this.currentCode !== trimmed;
    if (switchingProblem) {
      if (this.poller.isActive) this.poller.cancel('已切换题目');
      this.submissionState = { phase: 'idle' };
      this.view.post({ type: 'submission', submission: this.submissionState });
      this.resetHistory();
    }
    this.currentCode = trimmed;
    this.rememberRecent(trimmed);

    const requestSeq = ++this.problemRequestSeq;
    this.problemState = { status: 'loading', code: trimmed };
    this.view.post({ type: 'problem', problem: this.problemState });
    this.updateContextKeys();
    this.updateStatusBar();

    try {
      const problem = await this.problemService.getProblem(trimmed, force);

      // 读取站点上最近一次提交的代码，用作云端代码编辑器初始内容。
      let latestCode: LatestCode | undefined;
      try {
        latestCode = await this.submissionService.getLatestCode(problem.code);
      } catch {
        latestCode = undefined;
      }

      if (requestSeq !== this.problemRequestSeq || this.disposed || !this.auth.isLoggedIn) return;

      const language = this.code.prepareProblem(problem.code, latestCode, this.preferredLanguage);
      this.problemState = {
        status: 'loaded',
        code: problem.code,
        problem,
        codeLanguage: language,
      };
      this.view.post({ type: 'problem', problem: this.problemState });
      this.output.appendLine(`[problem] loaded ${problem.code}`);
      if (openCode) {
        await this.code.open(problem.code, language);
      }
    } catch (error) {
      if (requestSeq !== this.problemRequestSeq || this.disposed) return;
      this.problemState = {
        status: 'error',
        code: trimmed,
        error: this.formatError(error, '题面加载失败'),
      };
      this.view.post({ type: 'problem', problem: this.problemState });
      this.output.appendLine(`[problem] failed ${trimmed}: ${errorMessage(error, 'unknown')}`);
    } finally {
      if (requestSeq === this.problemRequestSeq) {
        this.updateContextKeys();
        this.updateStatusBar();
      }
    }
  }

  async refreshProblem(): Promise<void> {
    if (!this.auth.isLoggedIn) {
      if (!(await this.ensureLoggedIn())) return;
    }
    if (this.currentCode) {
      await this.loadProblem(this.currentCode, true, false);
    } else {
      await this.openProblem();
    }
  }

  private setPreferredLanguage(language: Language): void {
    this.preferredLanguage = language;
    void this.context.workspaceState.update(PREFERRED_LANGUAGE_KEY, language);
  }

  private async resetCodeForLogout(): Promise<void> {
    try {
      await this.code.reset();
    } catch {
      // 清理失败不影响退出登录流程。
    }
  }

  private loadedProblemCode(): string | undefined {
    return this.problemState.status === 'loaded' ? this.problemState.problem?.code : undefined;
  }

  /** 在原生编辑器中打开当前题目的云代码，必要时创建模板或最近提交代码。 */
  async openCodeEditor(): Promise<void> {
    if (!this.auth.isLoggedIn) {
      if (!(await this.ensureLoggedIn())) return;
    }
    const code = this.loadedProblemCode();
    const language = this.problemState.codeLanguage;
    if (!code || !isLanguage(language)) {
      this.view.post({ type: 'notice', level: 'warning', message: '请先从题库打开一道题目。' });
      return;
    }
    await this.code.open(code, language);
  }

  /** 让用户在站点支持的语言之间切换；切换后继续使用 VS Code 原生编辑器。 */
  async selectLanguage(): Promise<void> {
    if (!this.auth.isLoggedIn) {
      if (!(await this.ensureLoggedIn())) return;
    }
    const code = this.loadedProblemCode();
    if (!code) {
      this.view.post({ type: 'notice', level: 'warning', message: '请先从题库打开一道题目。' });
      return;
    }

    for (;;) {
      const current = this.problemState.codeLanguage;
      const items: LanguagePickItem[] = SUPPORTED_LANGUAGES.map((language) => ({
        label: language.label,
        description: language.id === current ? '当前语言' : '',
        language: language.id,
      }));
      items.push(
        { label: '', kind: vscode.QuickPickItemKind.Separator },
        {
          label: 'O2 优化：' + (this.optimize ? '已开启' : '已关闭'),
          description: '点击切换',
          detail: '关闭后提交参数 optimize 为 false；再次点击可重新开启',
          iconPath: new vscode.ThemeIcon(this.optimize ? 'check' : 'circle-outline'),
          toggleOptimize: true,
        },
      );
      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: '选择提交语言（O2 优化：' + (this.optimize ? '开启' : '关闭') + '）',
        ignoreFocusOut: true,
      });
      if (!picked) return;

      if (picked.toggleOptimize) {
        const next = !this.optimize;
        const config = vscode.workspace.getConfiguration('kuaioj');
        const inspected = config.inspect<boolean>('optimize');
        const target =
          inspected?.workspaceFolderValue !== undefined
            ? vscode.ConfigurationTarget.WorkspaceFolder
            : inspected?.workspaceValue !== undefined
              ? vscode.ConfigurationTarget.Workspace
              : vscode.ConfigurationTarget.Global;
        try {
          await config.update('optimize', next, target);
        } catch (error) {
          this.view.post({
            type: 'notice',
            level: 'error',
            message: this.formatError(error, '切换 O2 优化失败'),
          });
          continue;
        }
        this.optimize = next;
        this.view.post({
          type: 'settings',
          preferredLanguage: this.preferredLanguage,
          autoPoll: this.autoPoll,
          optimize: this.optimize,
        });
        continue;
      }

      const language = picked.language;
      if (!language) continue;
      this.code.selectLanguage(code, language);
      this.setPreferredLanguage(language);
      this.problemState = { ...this.problemState, codeLanguage: language };
      this.view.post({ type: 'codeLanguage', language });
      await this.code.open(code, language);
      return;
    }
  }

  /** 页面的“提交代码”按钮：读取当前题目对应的云代码缓冲区后提交。 */
  async submitFromPage(): Promise<void> {
    if (!this.auth.isLoggedIn) {
      if (!(await this.ensureLoggedIn())) return;
    }
    const code = this.loadedProblemCode();
    const language = this.problemState.codeLanguage;
    if (!code || !isLanguage(language)) {
      this.view.post({ type: 'notice', level: 'warning', message: '请先从题库打开一道题目。' });
      return;
    }
    const text = this.code.getText(code, language);
    if (text === undefined) {
      this.view.post({ type: 'notice', level: 'warning', message: '请先打开代码编辑器。' });
      return;
    }
    await this.submitCode(text, language);
  }

  /** 原生编辑器标题栏、右键菜单与快捷键触发的提交。 */
  async submitFromEditor(): Promise<void> {
    if (!this.auth.isLoggedIn) {
      await this.login();
      return;
    }
    const editor = vscode.window.activeTextEditor;
    if (!editor || !this.code.isCodeUri(editor.document.uri)) {
      void vscode.window.showInformationMessage('请在酷爱OJ云代码编辑器中使用提交命令。');
      return;
    }
    const parsed = this.code.parseCodeUri(editor.document.uri);
    if (!parsed) return;

    if (this.problemState.status !== 'loaded' || this.problemState.problem?.code !== parsed.code) {
      await this.loadProblem(parsed.code, false, false);
    }
    if (this.problemState.status !== 'loaded' || this.problemState.problem?.code !== parsed.code) return;

    this.code.selectLanguage(parsed.code, parsed.language);
    if (this.problemState.codeLanguage !== parsed.language) {
      this.problemState = { ...this.problemState, codeLanguage: parsed.language };
      this.view.post({ type: 'codeLanguage', language: parsed.language });
    }

    try {
      await editor.document.save();
    } catch {
      // 保存临时文件失败时仍用当前缓冲区内容提交。
    }
    await this.submitCode(editor.document.getText(), parsed.language);
  }

  private postBank(): void {
    this.view.post({ type: 'bank', bank: this.bankState });
  }

  async loadBank(keyword: string, page = 1): Promise<void> {
    if (!this.auth.isLoggedIn || this.disposed) return;
    const kw = String(keyword || '').trim().slice(0, 100);
    const safePage = Number.isInteger(page) && page > 0 ? page : 1;
    const append = safePage > 1;

    if (append) {
      if (
        this.bankState.status !== 'loaded' ||
        this.bankState.keyword !== kw ||
        this.bankState.loadingMore
      ) {
        return;
      }
    } else if (this.bankState.status === 'loading' && this.bankState.keyword === kw) {
      return;
    }

    const requestSeq = ++this.bankRequestSeq;
    if (append) {
      this.bankState = { ...this.bankState, loadingMore: true };
      this.postBank();
    } else {
      this.bankState = {
        status: 'loading',
        keyword: kw,
        page: 0,
        pageSize: BANK_PAGE_SIZE,
        total: 0,
        items: [],
        loadingMore: false,
      };
      this.postBank();
    }

    try {
      const result = await this.problemService.listProblems(kw, safePage, BANK_PAGE_SIZE);
      if (requestSeq !== this.bankRequestSeq || this.disposed || !this.auth.isLoggedIn) return;

      if (append && this.bankState.keyword === kw) {
        const seen = new Set(this.bankState.items.map((item) => item.code));
        const incoming = result.items.filter((item) => !seen.has(item.code));
        const items = [...this.bankState.items, ...incoming];
        this.bankState = {
          status: 'loaded',
          keyword: kw,
          page: Math.max(safePage, result.page),
          pageSize: BANK_PAGE_SIZE,
          total: incoming.length ? Math.max(result.total, items.length) : items.length,
          items,
          loadingMore: false,
        };
      } else {
        this.bankState = {
          status: 'loaded',
          keyword: kw,
          page: result.page || safePage,
          pageSize: BANK_PAGE_SIZE,
          total: Math.max(result.total, result.items.length),
          items: result.items,
          loadingMore: false,
        };
      }
      this.postBank();
    } catch (error) {
      if (requestSeq !== this.bankRequestSeq || this.disposed) return;
      if (append) {
        this.bankState = { ...this.bankState, loadingMore: false };
        this.postBank();
        this.view.post({
          type: 'notice',
          level: 'error',
          message: this.formatError(error, '加载更多题目失败'),
        });
      } else {
        this.bankState = {
          status: 'error',
          keyword: kw,
          page: 0,
          pageSize: BANK_PAGE_SIZE,
          total: 0,
          items: [],
          loadingMore: false,
          error: this.formatError(error, '题库加载失败'),
        };
        this.postBank();
      }
      this.output.appendLine(`[bank] load failed: ${errorMessage(error, 'unknown')}`);
    }
  }

  private postHistory(): void {
    this.view.post({ type: 'history', history: this.historyState });
  }

  async loadHistory(page = 1): Promise<void> {
    if (!this.auth.isLoggedIn || this.disposed) return;
    const problemCode = this.problemState.status === 'loaded' ? this.problemState.problem?.code : undefined;
    if (!problemCode) return;
    const safePage = Number.isInteger(page) && page > 0 ? page : 1;
    const append = safePage > 1;

    if (append) {
      if (this.historyState.status !== 'loaded' || this.historyState.loadingMore) return;
    }

    const requestSeq = ++this.historyRequestSeq;
    if (append) {
      this.historyState = { ...this.historyState, loadingMore: true };
      this.postHistory();
    } else {
      this.historyState = {
        status: 'loading',
        items: [],
        page: 0,
        pageSize: HISTORY_PAGE_SIZE,
        total: 0,
        loadingMore: false,
      };
      this.postHistory();
    }

    try {
      const result = await this.submissionService.listProblemSubmissions(
        problemCode,
        safePage,
        HISTORY_PAGE_SIZE,
      );
      if (requestSeq !== this.historyRequestSeq || this.disposed) return;
      if (append && this.historyState.status === 'loaded') {
        const seen = new Set(this.historyState.items.map((item) => item.id));
        const incoming = result.items.filter((item) => !seen.has(item.id));
        const items = [...this.historyState.items, ...incoming];
        this.historyState = {
          status: 'loaded',
          items,
          page: Math.max(safePage, result.page),
          pageSize: HISTORY_PAGE_SIZE,
          total: incoming.length ? Math.max(result.total, items.length) : items.length,
          loadingMore: false,
        };
      } else {
        this.historyState = {
          status: 'loaded',
          items: result.items,
          page: result.page || safePage,
          pageSize: HISTORY_PAGE_SIZE,
          total: Math.max(result.total, result.items.length),
          loadingMore: false,
        };
      }
      this.postHistory();
    } catch (error) {
      if (requestSeq !== this.historyRequestSeq || this.disposed) return;
      if (append) {
        this.historyState = { ...this.historyState, loadingMore: false };
        this.postHistory();
        this.view.post({
          type: 'notice',
          level: 'error',
          message: this.formatError(error, '加载更多提交记录失败'),
        });
      } else {
        this.historyState = {
          status: 'error',
          items: [],
          page: 0,
          pageSize: HISTORY_PAGE_SIZE,
          total: 0,
          loadingMore: false,
          error: this.formatError(error, '提交记录加载失败'),
        };
        this.postHistory();
      }
      this.output.appendLine(`[history] load failed: ${errorMessage(error, 'unknown')}`);
    }
  }

  async openHistorySubmission(rawId: string): Promise<void> {
    const id = rawId.trim();
    if (!this.auth.isLoggedIn || !VALID_CODE.test(id)) return;
    if (this.poller.isActive || this.submitting) {
      this.view.post({ type: 'notice', level: 'warning', message: '当前提交正在评测中，请稍候再查看其他记录。' });
      return;
    }
    try {
      const submission = await this.submissionService.get(id);
      if (this.disposed) return;
      if (isFinalSubmissionStatus(submission.status)) {
        this.submissionState = { phase: 'done', submission, canContinue: false };
        this.view.post({ type: 'submission', submission: this.submissionState, switchTab: true });
        this.updateStatusBar();
      } else {
        this.submissionState = { phase: 'polling', submission, startedAt: Date.now() };
        this.view.post({ type: 'submission', submission: this.submissionState, switchTab: true });
        this.updateStatusBar();
        this.poller.start(submission.id, { auto: this.autoPoll });
      }
    } catch (error) {
      this.view.post({
        type: 'notice',
        level: 'error',
        message: this.formatError(error, '加载提交详情失败'),
      });
    }
  }

  async submitCode(rawCode: string, rawLanguage: string): Promise<void> {
    if (this.submitting) return;
    if (!this.auth.isLoggedIn) {
      if (!(await this.ensureLoggedIn())) return;
    }

    if (this.poller.isActive || this.submissionState.phase === 'polling') {
      this.view.post({
        type: 'notice',
        level: 'warning',
        message: '当前提交仍在评测中，请等待结果，或点击“取消等待”后再提交。',
      });
      return;
    }

    if (this.problemState.status === 'loading') {
      this.view.post({ type: 'notice', level: 'warning', message: '题面正在加载，请稍候再提交。' });
      return;
    }
    if (this.problemState.status !== 'loaded' || !this.problemState.problem) {
      this.view.post({ type: 'notice', level: 'warning', message: '请先从题库打开一道酷爱OJ题目。' });
      return;
    }
    if (!isLanguage(rawLanguage)) {
      this.view.post({ type: 'notice', level: 'warning', message: '请选择支持的提交语言。' });
      return;
    }
    const code = typeof rawCode === 'string' ? rawCode : '';
    if (!code.trim()) {
      this.view.post({ type: 'notice', level: 'error', message: '代码为空，先在页面里的编辑器中编写代码。' });
      return;
    }
    if (code.length > MAX_CODE_LENGTH) {
      this.view.post({
        type: 'notice',
        level: 'error',
        message: `代码长度不能超过 100KB（当前 ${code.length} 字符）。`,
      });
      return;
    }

    const language = rawLanguage;
    const problem = this.problemState.problem;
    if (language !== this.preferredLanguage) this.setPreferredLanguage(language);

    this.submitting = true;
    const stampedCode = buildSourceStamp(code, language);
    if (stampedCode.length > MAX_CODE_LENGTH) {
      this.submitting = false;
      this.view.post({
        type: 'notice',
        level: 'error',
        message: `加上来源注释后代码超过 100KB（当前 ${stampedCode.length} 字符）。`,
      });
      return;
    }

    const epoch = this.authEpoch;
    this.submissionState = { phase: 'submitting', startedAt: Date.now() };
    this.view.post({ type: 'submission', submission: this.submissionState, switchTab: true });
    this.updateStatusBar();

    try {
      const created = await this.submissionService.submit({
        problemId: problem.code,
        language,
        code: stampedCode,
        optimize: this.optimize,
      });

      this.submitting = false;
      if (this.disposed) return;
      if (epoch !== this.authEpoch || !this.auth.isLoggedIn) {
        this.submissionState = { phase: 'idle' };
        this.view.post({ type: 'submission', submission: this.submissionState });
        return;
      }
      if (this.problemState.status !== 'loaded' || this.problemState.problem?.code !== problem.code) {
        this.submissionState = { phase: 'idle' };
        this.view.post({ type: 'submission', submission: this.submissionState });
        void vscode.window.showInformationMessage('提交已受理，但当前题目已切换；请在酷爱OJ网站查看该提交结果。');
        return;
      }

      this.historyRequestSeq++;
      this.historyState = idleHistoryState();
      this.view.post({ type: 'history', history: this.historyState });

      this.submissionState = { phase: 'polling', submission: created, startedAt: Date.now() };
      this.view.post({ type: 'submission', submission: this.submissionState, switchTab: true });
      this.output.appendLine(`[submission] created #${created.seq ?? created.id} (${problem.code}, ${language})`);
      this.updateStatusBar();
      this.poller.start(created.id, { auto: this.autoPoll });
    } catch (error) {
      this.submitting = false;
      if (this.disposed) return;

      if (error instanceof HttpError && error.status === 401) {
        this.submissionState = {
          phase: 'error',
          message: '登录已过期，请重新登录后再提交。',
          canContinue: false,
        };
        this.view.post({ type: 'submission', submission: this.submissionState, switchTab: true });
        void vscode.window.showErrorMessage('酷爱OJ 登录已过期，请重新登录后再提交。');
      } else if (error instanceof HttpError && error.status === 0) {
        const unknown = error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR';
        const message = unknown
          ? '提交结果未知：请求超时或网络中断，服务端可能已经受理。请先到酷爱OJ网站确认，避免重复提交。'
          : error.message;
        this.submissionState = { phase: 'error', message, canContinue: false };
        this.view.post({ type: 'submission', submission: this.submissionState, switchTab: true });
        void vscode.window.showErrorMessage(message, '在浏览器打开').then((choice) => {
          if (choice) void this.openUrl(`${apiBase(this.serverUrl)}/`);
        });
      } else {
        const message = this.formatError(error, '提交失败');
        this.submissionState = { phase: 'error', message, canContinue: false };
        this.view.post({ type: 'submission', submission: this.submissionState, switchTab: true });
        void vscode.window.showErrorMessage(`提交失败：${message}`);
      }
      this.output.appendLine(`[submission] submit failed: ${errorMessage(error, 'unknown')}`);
    } finally {
      this.submitting = false;
      this.updateStatusBar();
    }
  }

  async continuePolling(): Promise<void> {
    if (!this.auth.isLoggedIn) {
      if (!(await this.ensureLoggedIn())) return;
    }
    if (this.poller.isActive) return;
    const submission = this.submissionState.submission;
    if (!submission) {
      this.view.post({ type: 'notice', level: 'info', message: '没有可继续查询的提交。' });
      return;
    }
    this.poller.continueOnce(submission.id);
  }

  cancelPolling(): void {
    if (this.poller.isActive) {
      this.poller.cancel();
      return;
    }
    if (this.submissionState.phase === 'polling') {
      const submission = this.submissionState.submission;
      this.submissionState = {
        phase: 'paused',
        submission,
        message: '已取消等待，可继续查询',
        canContinue: Boolean(submission),
        startedAt: this.submissionState.startedAt,
      };
      this.view.post({ type: 'submission', submission: this.submissionState });
      this.updateStatusBar();
    }
  }

  private handlePollUpdate(snapshot: PollSnapshot): void {
    if (this.disposed) return;
    const submission = snapshot.submission ?? this.submissionState.submission;
    let next: SubmissionViewState;
    switch (snapshot.phase) {
      case 'polling':
        next = {
          phase: 'polling',
          submission,
          startedAt: snapshot.startedAt ?? Date.now(),
          canContinue: false,
        };
        break;
      case 'paused':
        next = {
          phase: 'paused',
          submission,
          message: snapshot.message,
          canContinue: snapshot.canContinue && Boolean(submission),
          startedAt: snapshot.startedAt,
        };
        break;
      case 'done':
        next = { phase: 'done', submission, canContinue: false };
        break;
      case 'error':
        next = {
          phase: 'error',
          submission,
          message: snapshot.message,
          canContinue: snapshot.canContinue && Boolean(submission),
          startedAt: snapshot.startedAt,
        };
        break;
      case 'cancelled':
        next = {
          phase: 'paused',
          submission,
          message: snapshot.message || '已取消等待，可继续查询',
          canContinue: snapshot.canContinue && Boolean(submission),
          startedAt: snapshot.startedAt,
        };
        break;
      default:
        return;
    }

    this.submissionState = next;
    this.view.post({ type: 'submission', submission: this.submissionState });
    this.updateStatusBar();

    if (next.phase === 'done' && next.submission) {
      const sub = next.submission;
      this.output.appendLine(
        `[submission] final #${sub.seq ?? sub.id}: ${sub.status} (${sub.timeUsed ?? '?'} ms, ${sub.memoryUsed ?? '?'} KB)`,
      );
    }
  }

  private async openUrl(rawUrl: string): Promise<void> {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      await vscode.env.openExternal(vscode.Uri.parse(url.href));
    } catch {
      // 忽略非法 URL。
    }
  }

  private sameServerOrigin(rawUrl: string): string | null {
    try {
      const url = new URL(rawUrl);
      const server = new URL(this.serverUrl);
      if (url.origin !== server.origin) return null;
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      return url.href;
    } catch {
      return null;
    }
  }

  private queueImage(url: string): void {
    this.imageQueue = this.imageQueue
      .then(() => this.loadImage(url))
      .catch(() => undefined);
  }

  private async loadImage(url: string): Promise<void> {
    if (this.disposed) return;
    const cached = this.imageCache.get(url);
    if (cached) {
      this.view.post({ type: 'image', url, dataUrl: cached });
      return;
    }

    try {
      let token = await this.auth.getValidToken();
      let result = await this.fetchImage(url, token);
      if (result.unauthorized) {
        const refreshed = await this.auth.refresh();
        if (!refreshed) {
          await this.auth.handleUnauthorized();
          throw new Error('unauthorized');
        }
        result = await this.fetchImage(url, refreshed);
      }
      if (result.unauthorized || !result.dataUrl) {
        await this.auth.handleUnauthorized();
        throw new Error('unauthorized');
      }

      this.imageCache.set(url, result.dataUrl);
      if (this.imageCache.size > MAX_IMAGE_CACHE) {
        const oldest = this.imageCache.keys().next().value;
        if (oldest) this.imageCache.delete(oldest);
      }
      this.view.post({ type: 'image', url, dataUrl: result.dataUrl });
    } catch {
      this.view.post({ type: 'imageError', url });
    }
  }

  private async fetchImage(
    url: string,
    token: string | null,
  ): Promise<{ unauthorized: boolean; dataUrl?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch(url, { headers, signal: controller.signal });
      if (response.status === 401) return { unauthorized: true };
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!contentType.startsWith('image/')) throw new Error('响应不是图片');
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) throw new Error('图片为空或过大');
      return { unauthorized: false, dataUrl: `data:${contentType};base64,${buffer.toString('base64')}` };
    } finally {
      clearTimeout(timer);
    }
  }

  private handleViewMessage(message: WebviewMessage): void | Promise<void> {
    switch (message.type) {
      case 'ready':
        this.sendBootstrap();
        return;
      case 'login':
        return this.login().then(() => undefined);
      case 'logout':
        return this.logout();
      case 'openProblem':
        return this.openProblem();
      case 'refreshProblem':
        return this.refreshProblem();
      case 'continuePolling':
        return this.continuePolling();
      case 'cancelPolling':
        this.cancelPolling();
        return;
      case 'openExternal':
        return this.openUrl(message.url);
      case 'fetchImage': {
        const safeUrl = this.sameServerOrigin(message.url);
        if (!safeUrl) {
          this.view.post({ type: 'imageError', url: message.url });
          return;
        }
        this.queueImage(safeUrl);
        return;
      }
      case 'bankRequest': {
        if (typeof message.keyword !== 'string' || typeof message.page !== 'number') return;
        const page = Number.isInteger(message.page) && message.page > 0 ? message.page : 1;
        return this.loadBank(message.keyword, page);
      }
      case 'bankOpen': {
        if (typeof message.code !== 'string') return;
        const code = message.code.trim();
        if (!VALID_CODE.test(code)) return;
        return this.loadProblem(code);
      }
      case 'submit':
        return this.submitFromPage();
      case 'pickLanguage':
        return this.selectLanguage();
      case 'openCodeEditor':
        return this.openCodeEditor();
      case 'historyRequest': {
        if (typeof message.page !== 'number') return;
        const page = Number.isInteger(message.page) && message.page > 0 ? message.page : 1;
        return this.loadHistory(page);
      }
      case 'historyOpen': {
        if (typeof message.id !== 'string') return;
        return this.openHistorySubmission(message.id);
      }
    }
  }

  private formatError(error: unknown, fallback: string): string {
    if (error instanceof HttpError) {
      if (error.status === 401) return '登录已过期，请重新登录';
      if (error.status === 429) return `请求过于频繁：${error.message}`;
      return error.message || fallback;
    }
    return errorMessage(error, fallback);
  }

  refreshSettings(): void {
    const config = vscode.workspace.getConfiguration('kuaioj');
    this.autoPoll = config.get<boolean>('autoPoll', true);
    this.optimize = config.get<boolean>('optimize', true);
    this.view.post({ type: 'settings', preferredLanguage: this.preferredLanguage, autoPoll: this.autoPoll, optimize: this.optimize });
  }

  dispose(): void {
    this.disposed = true;
    this.problemRequestSeq++;
    this.bankRequestSeq++;
    this.historyRequestSeq++;
    this.poller.cancel();
    this.code.dispose();
    this.view.dispose();
  }
}