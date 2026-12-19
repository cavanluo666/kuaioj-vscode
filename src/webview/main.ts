import 'katex/dist/katex.min.css';
import { renderMarkdown } from './markdown';
import type {
  HostMessage,
  Problem,
  ProblemSample,
  ProblemSummary,
  Submission,
  SubmissionSummary,
  SubmissionTest,
  SubmissionViewState,
  ViewState,
} from '../shared/types';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();

type Tab = 'bank' | 'statement' | 'result' | 'history' | 'about';
type Tone = 'ok' | 'bad' | 'warn' | 'info' | 'muted';

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element: ${id}`);
  return node as T;
}

const bankSearchInput = byId<HTMLInputElement>('bank-search');
const bankSearchBtn = byId<HTMLButtonElement>('bank-search-btn');
const bankSummary = byId<HTMLElement>('bank-summary');
const bankList = byId<HTMLElement>('bank-list');
const titleEl = byId<HTMLElement>('problem-title');
const codeEl = byId<HTMLElement>('problem-code');
const metaEl = byId<HTMLElement>('problem-meta');
const accountEl = byId<HTMLElement>('account-label');
const btnLogin = byId<HTMLButtonElement>('btn-login');
const btnLogout = byId<HTMLButtonElement>('btn-logout');
const btnOpenByCode = byId<HTMLButtonElement>('btn-open-by-code');
const btnOpenCode = byId<HTMLButtonElement>('btn-open-code');
const btnLanguage = byId<HTMLButtonElement>('btn-language');
const btnSubmit = byId<HTMLButtonElement>('btn-submit');
const btnRefresh = byId<HTMLButtonElement>('btn-refresh');
const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.tab'));
const paneBank = byId<HTMLElement>('pane-bank');
const paneStatement = byId<HTMLElement>('pane-statement');
const paneResult = byId<HTMLElement>('pane-result');
const paneHistory = byId<HTMLElement>('pane-history');
const paneAbout = byId<HTMLElement>('pane-about');
const statementContent = byId<HTMLElement>('statement-content');
const resultContent = byId<HTMLElement>('result-content');
const historyContent = byId<HTMLElement>('history-content');
const resultPill = byId<HTMLElement>('result-pill');
const toastEl = byId<HTMLElement>('toast');

let state: ViewState | undefined;
let activeTab: Tab = 'bank';
let toastTimer: number | undefined;
let searchTimer: number | undefined;
let bankRequestedKeyword: string | null = null;
let historyRequestedKey: string | null = null;
const requestedImages = new Set<string>();

function showToast(message: string, level: 'info' | 'warning' | 'error' = 'info'): void {
  if (toastTimer !== undefined) window.clearTimeout(toastTimer);
  toastEl.textContent = message;
  toastEl.className = level === 'error' ? 'toast error' : 'toast';
  toastEl.hidden = false;
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
  }, level === 'error' ? 3200 : 2000);
}

function setTab(tab: Tab): void {
  activeTab = tab;
  for (const button of tabButtons) {
    const selected = button.dataset.tab === tab;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', selected ? 'true' : 'false');
  }
  paneBank.classList.toggle('active', tab === 'bank');
  paneStatement.classList.toggle('active', tab === 'statement');
  paneResult.classList.toggle('active', tab === 'result');
  paneHistory.classList.toggle('active', tab === 'history');
  paneAbout.classList.toggle('active', tab === 'about');
  if (tab === 'bank') ensureBankLoaded();
  if (tab === 'history') ensureHistoryLoaded();
}

function openExternal(url: string): void {
  try {
    const parsed = new URL(url, state?.serverUrl || 'https://kuaioj.com');
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    vscode.postMessage({ type: 'openExternal', url: parsed.href });
  } catch {
    // 忽略无效 URL。
  }
}

function makeActionButton(label: string, action: string, className = 'btn subtle'): HTMLButtonElement {
  const button = element('button', className, label);
  button.type = 'button';
  button.dataset.action = action;
  return button;
}

function makeExternalButton(label: string, url: string, className = 'btn subtle'): HTMLButtonElement {
  const button = element('button', className, label);
  button.type = 'button';
  button.dataset.action = 'openExternal';
  button.dataset.url = url;
  return button;
}

function emptyState(
  iconText: string,
  title: string,
  description: string,
  actions: Array<{ label: string; action: string; primary?: boolean }> = [],
): HTMLElement {
  const wrap = element('div', 'empty');
  wrap.append(element('div', 'empty-icon', iconText));
  wrap.append(element('div', 'empty-title', title));
  wrap.append(element('div', 'empty-text', description));
  if (actions.length) {
    const actionsEl = element('div', 'empty-actions');
    for (const action of actions) {
      actionsEl.append(makeActionButton(action.label, action.action, action.primary ? 'btn primary' : 'btn subtle'));
    }
    wrap.append(actionsEl);
  }
  return wrap;
}

function loadingBlock(text: string): HTMLElement {
  const loading = element('div', 'loading');
  loading.append(element('span', 'spinner'));
  loading.append(element('span', '', text));
  return loading;
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast('已复制到剪贴板');
  } catch {
    try {
      const area = element('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      showToast(ok ? '已复制到剪贴板' : '复制失败，请手动选择文本复制', ok ? 'info' : 'error');
    } catch {
      showToast('复制失败，请手动选择文本复制', 'error');
    }
  }
}

function appendHighlighted(parent: HTMLElement, text: string, keyword: string): void {
  const needle = keyword.trim().toLowerCase();
  if (!needle) {
    parent.append(document.createTextNode(text));
    return;
  }
  const haystack = text.toLowerCase();
  let from = 0;
  for (;;) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) {
      parent.append(document.createTextNode(text.slice(from)));
      break;
    }
    if (index > from) parent.append(document.createTextNode(text.slice(from, index)));
    parent.append(element('mark', 'bank-mark', text.slice(index, index + needle.length)));
    from = index + needle.length;
    if (from >= text.length) break;
  }
}

function renderAuth(): void {
  if (!state) return;
  const { auth } = state;
  if (auth.loggedIn) {
    const displayName = auth.nickname && auth.nickname !== auth.username
      ? `${auth.nickname}（${auth.username}）`
      : auth.username || '已登录';
    accountEl.textContent = displayName;
    accountEl.title = auth.username || '';
  } else {
    accountEl.textContent = '未登录';
    accountEl.title = '';
  }
  btnLogin.hidden = auth.loggedIn;
  btnLogout.hidden = !auth.loggedIn;
}

function renderProblemHeader(): void {
  if (!state) return;
  const problemState = state.problem;
  const code = problemState.code || problemState.problem?.code;
  if (problemState.status === 'loaded' && problemState.problem) {
    titleEl.textContent = problemState.problem.title;
    titleEl.title = problemState.problem.title;
  } else if (problemState.status === 'loading') {
    titleEl.textContent = code ? `正在加载 ${code}…` : '正在加载题面…';
    titleEl.title = '';
  } else if (problemState.status === 'error') {
    titleEl.textContent = '题目加载失败';
    titleEl.title = '';
  } else {
    titleEl.textContent = '从左侧题库选择一道题';
    titleEl.title = '';
  }
  codeEl.hidden = !code;
  codeEl.textContent = code || '';
}

function renderMeta(): void {
  if (!state) return;
  metaEl.replaceChildren();
  const problem = state.problem.status === 'loaded' ? state.problem.problem : undefined;
  if (!problem) {
    metaEl.hidden = true;
    return;
  }
  const chips: string[] = [];
  if (problem.timeLimitMs !== undefined) chips.push(`时间限制 ${problem.timeLimitMs} ms`);
  if (problem.memoryLimitMb !== undefined) chips.push(`内存限制 ${problem.memoryLimitMb} MB`);
  if (problem.source) chips.push(problem.source);
  if (!chips.length) {
    metaEl.hidden = true;
    return;
  }
  for (const chip of chips) metaEl.append(element('span', 'meta-chip', chip));
  metaEl.hidden = false;
}

function renderControls(): void {
  if (!state) return;
  const { auth, problem, submission, preferredLanguage } = state;
  const loaded = problem.status === 'loaded' && !!problem.problem;
  const busy = submission.phase === 'submitting' || submission.phase === 'polling';
  const language = problem.codeLanguage || preferredLanguage || 'C++17';

  btnLanguage.textContent = '语言：' + language + ' · O2 ' + (state.optimize ? '开' : '关');
  btnLanguage.disabled = !auth.loggedIn || !loaded;
  btnOpenCode.disabled = !auth.loggedIn || !loaded;
  btnSubmit.disabled = !auth.loggedIn || !loaded || busy;
  btnSubmit.textContent = submission.phase === 'submitting'
    ? '提交中…'
    : submission.phase === 'polling'
      ? '评测中…'
      : '提交代码';
  btnRefresh.disabled = !auth.loggedIn || !problem.code || problem.status === 'loading';
}

function buildSampleBlock(label: string, text: string): HTMLElement {
  const block = element('div', 'sample-block');
  const head = element('div', 'sample-head');
  head.append(element('span', '', label));
  const copy = element('button', 'text-button', '复制');
  copy.type = 'button';
  copy.addEventListener('click', () => {
    void copyText(text);
  });
  head.append(copy);
  block.append(head);
  block.append(element('pre', 'sample-pre', text));
  return block;
}

function buildSamples(samples: ProblemSample[]): HTMLElement {
  const section = element('section', 'statement-section');
  section.append(element('h3', 'section-heading', '输入输出样例'));
  samples.forEach((sample, index) => {
    const group = element('div', 'sample-group');
    group.append(buildSampleBlock(`样例输入 #${index + 1}`, sample.input));
    group.append(element('hr', 'sample-divider'));
    group.append(buildSampleBlock(`样例输出 #${index + 1}`, sample.output));
    section.append(group);
  });
  return section;
}

function appendMarkdownSection(parent: HTMLElement, heading: string, source: string): void {
  const section = element('section', 'statement-section');
  section.append(element('h3', 'section-heading', heading));
  const body = element('div', 'md-body');
  body.innerHTML = renderMarkdown(source);
  section.append(body);
  parent.append(section);
}

function decorateStatement(root: HTMLElement): void {
  if (!state) return;
  const base = `${state.serverUrl.replace(/\/+$/, '')}/`;
  root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((anchor) => {
    const raw = anchor.getAttribute('href') || '';
    if (!raw || raw.startsWith('#')) return;
    try {
      const absolute = new URL(raw, base);
      if (absolute.protocol === 'http:' || absolute.protocol === 'https:') {
        anchor.setAttribute('href', absolute.href);
        anchor.title = absolute.href;
      } else {
        anchor.removeAttribute('href');
      }
    } catch {
      anchor.removeAttribute('href');
    }
  });
  root.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
    const raw = image.getAttribute('src') || '';
    if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return;
    try {
      const absolute = new URL(raw, base).href;
      image.src = absolute;
      image.dataset.originalSrc = absolute;
      image.loading = 'lazy';
      image.addEventListener(
        'error',
        () => {
          requestImage(absolute);
        },
        { once: true },
      );
    } catch {
      // 忽略无法解析的图片地址。
    }
  });
}

function requestImage(url: string): void {
  if (requestedImages.has(url)) return;
  requestedImages.add(url);
  vscode.postMessage({ type: 'fetchImage', url });
}

function renderStatement(): void {
  if (!state) return;
  statementContent.replaceChildren();
  const { problem: problemState, auth } = state;

  if (problemState.status === 'idle') {
    if (!auth.loggedIn) {
      statementContent.append(
        emptyState('OJ', '登录后开始刷题', '题库、题面、云端代码和评测结果都在酷爱OJ云端工作台里。', [
          { label: '登录酷爱OJ', action: 'login', primary: true },
        ]),
      );
    } else {
      statementContent.append(
        emptyState('Aa', '还没有打开题目', '在左侧题库中搜索并选择题号，或点击“按题号打开”。题目打开后，云端代码会在 VS Code 原生编辑器中打开。', [
          { label: '按题号打开', action: 'openProblem', primary: true },
        ]),
      );
    }
    return;
  }

  if (problemState.status === 'loading') {
    statementContent.append(loadingBlock(`正在加载 ${problemState.code || ''} 的题面…`));
    return;
  }

  if (problemState.status === 'error' || !problemState.problem) {
    const error = element('div', 'error-panel');
    error.append(element('div', '', problemState.error || '题面加载失败'));
    const actions = element('div', 'empty-actions');
    if (!auth.loggedIn) {
      actions.append(makeActionButton('登录酷爱OJ', 'login', 'btn primary'));
    } else if (problemState.code) {
      actions.append(makeActionButton('重试', 'refreshProblem', 'btn primary'));
    }
    actions.append(makeActionButton('按题号打开', 'openProblem'));
    error.append(actions);
    statementContent.append(error);
    return;
  }

  const problem: Problem = problemState.problem;
  const container = element('div', 'statement');
  if (problem.background) appendMarkdownSection(container, '题目背景', problem.background);
  if (problem.description) appendMarkdownSection(container, '题目描述', problem.description);
  if (problem.inputFormat) appendMarkdownSection(container, '输入格式', problem.inputFormat);
  if (problem.outputFormat) appendMarkdownSection(container, '输出格式', problem.outputFormat);
  if (problem.samples.length) container.append(buildSamples(problem.samples));
  if (problem.hint) appendMarkdownSection(container, '说明与提示', problem.hint);

  if (!container.childElementCount) {
    const notice = element('div', 'notice-panel');
    notice.append(element('div', '', '这道题没有可显示的文本题面，可能为交互题、图片题或特殊题型。可以在浏览器中打开完整页面。'));
    const actions = element('div', 'result-actions');
    actions.append(makeExternalButton('在浏览器中打开', problem.url));
    notice.append(actions);
    container.append(notice);
  }
  statementContent.append(container);
  decorateStatement(statementContent);
}

function verdictFor(status: string): { code: string; label: string; tone: Tone } {
  const code = String(status || 'UNKNOWN').toUpperCase();
  const table: Record<string, { label: string; tone: Tone }> = {
    AC: { label: '通过', tone: 'ok' },
    PC: { label: '部分正确', tone: 'warn' },
    WA: { label: '答案错误', tone: 'bad' },
    TLE: { label: '运行超时', tone: 'bad' },
    MLE: { label: '内存超限', tone: 'bad' },
    OLE: { label: '输出超限', tone: 'bad' },
    ILE: { label: '空闲超时', tone: 'bad' },
    RE: { label: '运行错误', tone: 'bad' },
    CE: { label: '编译错误', tone: 'bad' },
    CME: { label: '通信错误', tone: 'bad' },
    PRT: { label: '协议错误', tone: 'bad' },
    DLK: { label: '死锁', tone: 'bad' },
    SE: { label: '系统错误', tone: 'muted' },
    UKE: { label: '未知错误', tone: 'muted' },
    UNK: { label: '未知错误', tone: 'muted' },
    PENDING: { label: '排队中', tone: 'info' },
    JUDGING: { label: '评测中', tone: 'info' },
    QUEUED: { label: '排队中', tone: 'info' },
    COMPILING: { label: '编译中', tone: 'info' },
    RUNNING: { label: '运行中', tone: 'info' },
    SKIPPED: { label: '跳过', tone: 'muted' },
  };
  const entry = table[code];
  return { code, label: entry?.label ?? '评测结果', tone: entry?.tone ?? 'muted' };
}

function formatDuration(ms: number | undefined): string {
  if (ms === undefined) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;
}

function formatMemory(kb: number | undefined): string {
  if (kb === undefined) return '—';
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}

function formatDateTime(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function appendVerdictCard(
  parent: HTMLElement,
  submission: Submission,
  override?: { code?: string; label?: string; tone?: Tone },
): HTMLElement {
  const info = verdictFor(submission.status);
  const tone = override?.tone ?? info.tone;
  const card = element('div', `verdict-card tone-${tone}`);
  const head = element('div', 'verdict-head');
  head.append(element('span', 'verdict-badge', override?.code ?? info.code));
  head.append(element('span', 'verdict-label', override?.label ?? info.label));
  card.append(head);

  if (submission.timeUsed !== undefined || submission.memoryUsed !== undefined) {
    const metrics = element('div', 'metrics');
    if (submission.timeUsed !== undefined) {
      metrics.append(element('span', 'metric', `耗时 ${formatDuration(submission.timeUsed)}`));
    }
    if (submission.memoryUsed !== undefined) {
      metrics.append(element('span', 'metric', `内存 ${formatMemory(submission.memoryUsed)}`));
    }
    card.append(metrics);
  }
  parent.append(card);
  return card;
}

function appendWorkingCard(parent: HTMLElement, title: string, description: string): HTMLElement {
  const card = element('div', 'verdict-card tone-info');
  const head = element('div', 'verdict-head');
  head.append(element('span', 'spinner'));
  head.append(element('span', 'verdict-label', title));
  card.append(head);
  if (description) card.append(element('div', 'verdict-sub', description));
  parent.append(card);
  return card;
}

function appendElapsedLine(parent: HTMLElement, startedAt: number, suffix: string): void {
  const line = element('div', 'verdict-sub');
  line.append(document.createTextNode('已等待 '));
  const elapsed = element('span', '', formatElapsed(Date.now() - startedAt));
  elapsed.dataset.startedAt = String(startedAt);
  line.append(elapsed);
  line.append(document.createTextNode(` · ${suffix}`));
  parent.append(line);
}

function appendMessageBox(parent: HTMLElement, message: string, kind: 'error' | 'notice'): void {
  parent.append(element('div', kind === 'error' ? 'error-panel' : 'notice-panel', message));
}

function submissionUrl(submission: Submission): string {
  const base = (state?.serverUrl || 'https://kuaioj.com').replace(/\/+$/, '');
  return `${base}/submissions/${encodeURIComponent(String(submission.seq ?? submission.id))}`;
}

function appendCodeSection(parent: HTMLElement, title: string, content: string): void {
  const section = element('section', 'result-section');
  section.append(element('div', 'result-section-title', title));
  section.append(element('pre', 'result-pre', content));
  parent.append(section);
}

function appendTestsSection(parent: HTMLElement, tests: SubmissionTest[]): void {
  const section = element('section', 'result-section');
  section.append(element('div', 'result-section-title', '测试点详情'));
  const table = element('table', 'tests-table');
  const head = element('thead');
  const headRow = element('tr');
  for (const label of ['测试点', '结果', '耗时', '内存']) headRow.append(element('th', '', label));
  head.append(headRow);
  table.append(head);
  const body = element('tbody');
  for (const test of tests) {
    const row = element('tr');
    row.append(element('td', '', `#${test.index}`));
    const statusCell = element('td', '', test.status);
    if (test.message) statusCell.title = test.message;
    row.append(statusCell);
    row.append(element('td', '', formatDuration(test.timeUsed)));
    row.append(element('td', '', formatMemory(test.memoryUsed)));
    body.append(row);
  }
  table.append(body);
  section.append(table);
  parent.append(section);
}

function appendSubmissionMeta(parent: HTMLElement, submission: Submission): void {
  const line = element('div', 'result-meta-line');
  line.append(element('span', '', `提交 #${submission.seq ?? submission.id}`));
  if (submission.language) line.append(element('span', '', submission.language));
  line.append(makeExternalButton('在浏览器中查看', submissionUrl(submission)));
  parent.append(line);
}

function renderFinalResult(parent: HTMLElement, submission: Submission): void {
  appendVerdictCard(parent, submission);
  if (submission.hideResult) {
    parent.append(element('div', 'notice-panel', '本轮评测结果已隐藏（例如 OI 赛制比赛结束后公布），提交已成功记录。'));
    appendSubmissionMeta(parent, submission);
    return;
  }
  if (submission.compileMessage) appendCodeSection(parent, '编译信息', submission.compileMessage);
  if (submission.judgeInfo) appendCodeSection(parent, '评测信息', submission.judgeInfo);
  if (submission.tests && submission.tests.length) appendTestsSection(parent, submission.tests);
  appendSubmissionMeta(parent, submission);
}

function renderPollingResult(wrap: HTMLElement, submissionState: SubmissionViewState): void {
  const startedAt = submissionState.startedAt ?? Date.now();
  if (submissionState.submission) {
    const card = appendVerdictCard(wrap, submissionState.submission, { tone: 'info' });
    appendElapsedLine(card, startedAt, '正在低频查询评测结果');
  } else {
    const card = appendWorkingCard(wrap, '等待评测', '提交已受理，正在等待服务器返回评测状态。');
    appendElapsedLine(card, startedAt, '正在低频查询评测结果');
  }
  const actions = element('div', 'result-actions');
  actions.append(makeActionButton('取消等待', 'cancelPolling'));
  wrap.append(actions);
}

function renderPausedResult(wrap: HTMLElement, submissionState: SubmissionViewState): void {
  if (submissionState.submission) {
    appendVerdictCard(wrap, submissionState.submission, { tone: 'info' });
  } else {
    appendWorkingCard(wrap, '等待评测', '提交已受理，评测尚未结束。');
  }
  if (submissionState.message) appendMessageBox(wrap, submissionState.message, 'notice');
  const actions = element('div', 'result-actions');
  if (submissionState.canContinue && submissionState.submission) {
    actions.append(makeActionButton('继续查询', 'continuePolling', 'btn primary'));
  }
  if (actions.childElementCount) wrap.append(actions);
}

function renderResult(): void {
  resultContent.replaceChildren();
  if (!state) return;
  const submissionState = state.submission;
  const wrap = element('div', 'result-wrap');

  switch (submissionState.phase) {
    case 'idle': {
      if (!state.auth.loggedIn) {
        resultContent.append(
          emptyState('OJ', '登录后查看评测结果', '提交代码后，评测结果会显示在这里。', [
            { label: '登录酷爱OJ', action: 'login', primary: true },
          ]),
        );
      } else {
        const problemLoaded = state.problem.status === 'loaded';
        resultContent.append(
          emptyState(
            '✓',
            '还没有提交',
            '代码在 VS Code 原生编辑器中编辑。写好后点击“提交代码”，或在云代码编辑器中按 Ctrl+Alt+Enter。',
            problemLoaded
              ? [{ label: '打开代码编辑器', action: 'openCodeEditor', primary: true }]
              : [{ label: '按题号打开', action: 'openProblem', primary: true }],
          ),
        );
      }
      return;
    }
    case 'submitting': {
      appendWorkingCard(wrap, '正在提交…', '代码已发送，正在等待服务器返回提交编号。');
      resultContent.append(wrap);
      return;
    }
    case 'polling': {
      renderPollingResult(wrap, submissionState);
      resultContent.append(wrap);
      return;
    }
    case 'paused': {
      renderPausedResult(wrap, submissionState);
      resultContent.append(wrap);
      return;
    }
    case 'done': {
      if (submissionState.submission) renderFinalResult(wrap, submissionState.submission);
      resultContent.append(wrap);
      return;
    }
    case 'error': {
      if (submissionState.submission) {
        appendVerdictCard(wrap, submissionState.submission, { tone: 'info' });
      }
      appendMessageBox(wrap, submissionState.message || '查询评测结果失败，请稍后重试。', 'error');
      const actions = element('div', 'result-actions');
      if (submissionState.canContinue && submissionState.submission) {
        actions.append(makeActionButton('继续查询', 'continuePolling', 'btn primary'));
      }
      if (actions.childElementCount) wrap.append(actions);
      resultContent.append(wrap);
      return;
    }
  }
}

function renderPill(): void {
  if (!state) return;
  const submissionState = state.submission;
  if (submissionState.phase === 'idle') {
    resultPill.hidden = true;
    return;
  }
  resultPill.hidden = false;
  resultPill.className = 'result-pill';
  if (submissionState.phase === 'submitting' || submissionState.phase === 'polling') {
    resultPill.textContent = '…';
    return;
  }
  if (submissionState.submission) {
    const info = verdictFor(submissionState.submission.status);
    resultPill.textContent = info.code;
    if (info.tone === 'ok' || info.tone === 'bad' || info.tone === 'warn') {
      resultPill.classList.add(info.tone);
    }
  } else if (submissionState.phase === 'error') {
    resultPill.textContent = '!';
    resultPill.classList.add('bad');
  } else {
    resultPill.textContent = '…';
  }
}

function buildHistoryItem(item: SubmissionSummary, busy: boolean): HTMLButtonElement {
  const info = verdictFor(item.status);
  const button = element('button', `history-item tone-${info.tone}`);
  button.type = 'button';
  button.dataset.action = 'historyOpen';
  button.dataset.id = item.id;
  button.disabled = busy;
  if (busy) button.title = '当前提交正在评测中，请稍候再查看其他记录';

  const top = element('div', 'history-item-top');
  top.append(element('span', 'history-status', info.code));
  top.append(element('span', 'history-label', info.label));
  top.append(element('span', 'history-spacer'));
  top.append(element('span', 'history-id', `#${item.seq ?? item.id}`));
  button.append(top);

  const meta = element('div', 'history-meta');
  if (item.language) meta.append(element('span', '', item.language));
  meta.append(element('span', '', `耗时 ${formatDuration(item.timeUsed)}`));
  meta.append(element('span', '', `内存 ${formatMemory(item.memoryUsed)}`));
  if (item.username) meta.append(element('span', '', item.username));
  const when = formatDateTime(item.createdAt);
  if (when) meta.append(element('span', '', when));
  button.append(meta);
  return button;
}

function renderHistory(): void {
  historyContent.replaceChildren();
  if (!state) return;
  if (!state.auth.loggedIn) {
    historyContent.append(
      emptyState('OJ', '登录后查看提交记录', '登录并打开题目后，这里会显示该题最近的提交记录。', [
        { label: '登录酷爱OJ', action: 'login', primary: true },
      ]),
    );
    return;
  }
  if (state.problem.status !== 'loaded' || !state.problem.problem) {
    historyContent.append(
      emptyState('≡', '打开题目后查看提交记录', '在左侧题库中选择题目后，可以在这里查看该题最近的提交记录并打开评测详情。', []),
    );
    return;
  }
  const history = state.history;
  if (history.status === 'idle' || history.status === 'loading') {
    historyContent.append(loadingBlock('正在加载提交记录…'));
    return;
  }
  if (history.status === 'error') {
    const error = element('div', 'error-panel');
    error.append(element('div', '', history.error || '提交记录加载失败'));
    const actions = element('div', 'empty-actions');
    actions.append(makeActionButton('重试', 'historyRetry', 'btn primary'));
    error.append(actions);
    historyContent.append(error);
    return;
  }

  const wrap = element('div', 'history-wrap');
  const toolbar = element('div', 'history-toolbar');
  toolbar.append(element('span', 'history-total', `${state.problem.problem.title} · 共 ${history.total} 条提交记录`));
  toolbar.append(makeActionButton('刷新记录', 'historyRefresh'));
  wrap.append(toolbar);

  if (!history.items.length) {
    wrap.append(emptyState('—', '这道题还没有提交记录', '提交一次代码后，记录会出现在这里。', []));
    historyContent.append(wrap);
    return;
  }

  const busy = state.submission.phase === 'submitting' || state.submission.phase === 'polling';
  const list = element('div', 'history-items');
  for (const item of history.items) list.append(buildHistoryItem(item, busy));
  wrap.append(list);

  if (history.items.length < history.total) {
    const footer = element('div', 'history-footer');
    const more = makeActionButton(
      history.loadingMore ? '正在加载更多…' : `加载更多（已显示 ${history.items.length} / ${history.total}）`,
      'historyMore',
      'btn subtle',
    );
    more.disabled = history.loadingMore;
    footer.append(more);
    wrap.append(footer);
  } else {
    wrap.append(element('div', 'history-end', '已显示全部记录'));
  }
  historyContent.append(wrap);
}

function buildBankItem(item: ProblemSummary, keyword: string, currentCode: string | undefined): HTMLButtonElement {
  const button = element('button', 'bank-item');
  if (currentCode === item.code) button.classList.add('current');
  button.type = 'button';
  button.dataset.action = 'bankOpen';
  button.dataset.code = item.code;

  const head = element('div', 'bank-item-head');
  head.append(element('span', 'bank-item-code', item.code));
  const title = element('span', 'bank-item-title');
  appendHighlighted(title, item.title, keyword);
  head.append(title);
  button.append(head);

  const meta = element('div', 'bank-item-meta');
  if (item.difficulty !== undefined) meta.append(element('span', 'bank-meta-item', `难度 ${item.difficulty}`));
  if (item.passRate) meta.append(element('span', 'bank-meta-item', `通过率 ${item.passRate}`));
  if (item.tags && item.tags.length) {
    const tags = element('span', 'bank-meta-item bank-tags', item.tags.slice(0, 3).join(' · '));
    meta.append(tags);
  }
  if (meta.childElementCount) button.append(meta);
  return button;
}

function renderBank(): void {
  if (!state) return;
  const { auth, bank } = state;
  bankSearchInput.disabled = !auth.loggedIn;
  bankSearchBtn.disabled = !auth.loggedIn;
  bankList.replaceChildren();
  bankSummary.textContent = '';

  if (!auth.loggedIn) {
    bankList.append(
      emptyState('OJ', '登录后浏览题库', '登录酷爱OJ 后可以按名称搜索题目并直接打开。', [
        { label: '登录酷爱OJ', action: 'login', primary: true },
      ]),
    );
    return;
  }

  if (bank.status === 'idle' || (bank.status === 'loading' && !bank.items.length)) {
    const text = bank.status === 'loading'
      ? (bank.keyword ? `正在搜索“${bank.keyword}”…` : '正在加载题库…')
      : '正在准备题库…';
    bankSummary.textContent = bank.status === 'loading' ? text : '';
    bankList.append(loadingBlock(text));
    return;
  }

  if (bank.status === 'error') {
    bankSummary.textContent = bank.keyword ? `搜索“${bank.keyword}”失败` : '题库加载失败';
    const error = element('div', 'error-panel');
    error.append(element('div', '', bank.error || '题库加载失败'));
    const actions = element('div', 'empty-actions');
    actions.append(makeActionButton('重试', 'bankRetry', 'btn primary'));
    if (bank.keyword) actions.append(makeActionButton('清空搜索', 'bankClear'));
    error.append(actions);
    bankList.append(error);
    return;
  }

  bankSummary.textContent = bank.keyword
    ? `共 ${bank.total} 题`
    : `共 ${bank.total} 题${bank.items.length ? ` · 已加载 ${bank.items.length}` : ''}`;

  if (!bank.items.length) {
    const actions: Array<{ label: string; action: string; primary?: boolean }> = [];
    if (bank.keyword) actions.push({ label: '清空搜索', action: 'bankClear', primary: true });
    actions.push({ label: '按题号打开', action: 'openProblem' });
    bankList.append(
      emptyState(
        bank.keyword ? '∅' : 'Aa',
        bank.keyword ? '没有找到匹配的题目' : '题库暂时没有题目',
        bank.keyword ? `没有名称包含“${bank.keyword}”的题目，换个关键词试试。` : '可以尝试按题号直接打开。',
        actions,
      ),
    );
    return;
  }

  const currentCode = state.problem.status === 'loaded' ? state.problem.problem?.code : undefined;
  const items = element('div', 'bank-items');
  for (const item of bank.items) items.append(buildBankItem(item, bank.keyword, currentCode));
  bankList.append(items);

  if (bank.items.length < bank.total) {
    const footer = element('div', 'bank-footer');
    const more = makeActionButton(
      bank.loadingMore ? '正在加载更多…' : `加载更多（已显示 ${bank.items.length} / ${bank.total}）`,
      'bankMore',
      'btn subtle bank-more-btn',
    );
    more.disabled = bank.loadingMore;
    footer.append(more);
    bankList.append(footer);
  } else {
    bankList.append(element('div', 'bank-end', '已显示全部题目'));
  }
}

function renderProblem(): void {
  renderProblemHeader();
  renderMeta();
  renderStatement();
  renderControls();
  renderBank();
}

function ensureBankLoaded(): void {
  if (!state || !state.auth.loggedIn) return;
  if (activeTab !== 'bank') return;
  if (state.bank.status !== 'idle') return;
  const keyword = (state.bank.keyword || '').trim().toLowerCase();
  if (bankRequestedKeyword === keyword) return;
  bankRequestedKeyword = keyword;
  vscode.postMessage({ type: 'bankRequest', keyword: state.bank.keyword || '', page: 1 });
}

function runBankSearch(force = false): void {
  if (!state || !state.auth.loggedIn) return;
  const keyword = bankSearchInput.value.trim().slice(0, 100);
  if (!force) {
    if (state.bank.status === 'loaded' && state.bank.keyword === keyword) return;
    if (state.bank.status === 'loading' && state.bank.keyword === keyword) return;
  }
  bankRequestedKeyword = keyword.toLowerCase();
  vscode.postMessage({ type: 'bankRequest', keyword, page: 1 });
}

function ensureHistoryLoaded(): void {
  if (!state || !state.auth.loggedIn) return;
  if (activeTab !== 'history') return;
  if (state.problem.status !== 'loaded' || !state.problem.problem) return;
  if (state.history.status !== 'idle') return;
  const key = state.problem.problem.code;
  if (historyRequestedKey === key) return;
  historyRequestedKey = key;
  vscode.postMessage({ type: 'historyRequest', page: 1 });
}

function requestHistory(page: number): void {
  if (!state || !state.auth.loggedIn) return;
  if (state.problem.status !== 'loaded' || !state.problem.problem) return;
  const key = `${state.problem.problem.code}|${page}`;
  historyRequestedKey = key;
  vscode.postMessage({ type: 'historyRequest', page });
}

function updateElapsed(): void {
  document.querySelectorAll<HTMLElement>('[data-started-at]').forEach((node) => {
    const startedAt = Number(node.dataset.startedAt);
    if (Number.isFinite(startedAt)) node.textContent = formatElapsed(Date.now() - startedAt);
  });
}

function renderAll(): void {
  if (!state) return;
  renderAuth();
  renderProblemHeader();
  renderMeta();
  renderStatement();
  renderBank();
  renderResult();
  renderPill();
  renderHistory();
  renderControls();
}

function applyBootstrap(viewState: ViewState): void {
  state = viewState;
  bankRequestedKeyword = null;
  historyRequestedKey = null;
  bankSearchInput.value = viewState.bank.keyword || '';
  activeTab = viewState.submission.phase !== 'idle'
    ? 'result'
    : viewState.problem.status !== 'idle'
      ? 'statement'
      : 'bank';
  renderAll();
  setTab(activeTab);
}

window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as HostMessage;
  if (!message || typeof message !== 'object') return;

  switch (message.type) {
    case 'bootstrap': {
      applyBootstrap(message.state);
      break;
    }
    case 'auth': {
      if (!state) return;
      state.auth = message.auth;
      if (!state.auth.loggedIn) {
        bankRequestedKeyword = null;
        historyRequestedKey = null;
        bankSearchInput.value = '';
        state.problem = { status: 'idle' };
        state.bank = { status: 'idle', keyword: '', page: 0, pageSize: 20, total: 0, items: [], loadingMore: false };
        state.history = { status: 'idle', items: [], page: 0, pageSize: 20, total: 0, loadingMore: false };
        state.submission = { phase: 'idle' };
        setTab('bank');
        renderAll();
      } else {
        renderAuth();
        renderControls();
        renderBank();
        ensureBankLoaded();
      }
      break;
    }
    case 'problem': {
      if (!state) return;
      const previousCode = state.problem.code;
      const previousStatus = state.problem.status;
      const next = message.problem;
      const changed = next.code !== previousCode || (previousStatus === 'idle' && next.status !== 'idle');
      state.problem = next;
      if (changed) {
        historyRequestedKey = null;
        if (next.status !== 'idle') setTab('statement');
      }
      renderProblem();
      if (activeTab === 'history' && state.problem.status === 'loaded') ensureHistoryLoaded();
      break;
    }
    case 'bank': {
      if (!state) return;
      state.bank = message.bank;
      renderBank();
      ensureBankLoaded();
      break;
    }
    case 'codeLanguage': {
      if (!state) return;
      state.problem.codeLanguage = message.language;
      renderControls();
      break;
    }
    case 'submission': {
      if (!state) return;
      state.submission = message.submission;
      renderResult();
      renderPill();
      renderHistory();
      renderControls();
      if (message.switchTab) setTab('result');
      break;
    }
    case 'history': {
      if (!state) return;
      state.history = message.history;
      historyRequestedKey = null;
      renderHistory();
      if (activeTab === 'history' && state.history.status === 'idle') ensureHistoryLoaded();
      break;
    }
    case 'settings': {
      if (!state) return;
      state.preferredLanguage = message.preferredLanguage;
      state.autoPoll = message.autoPoll;
      state.optimize = message.optimize;
      renderControls();
      break;
    }
    case 'notice': {
      showToast(message.message, message.level);
      break;
    }
    case 'image': {
      requestedImages.delete(message.url);
      document.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
        if (image.dataset.originalSrc === message.url) {
          image.src = message.dataUrl;
          image.classList.remove('image-failed');
        }
      });
      break;
    }
    case 'imageError': {
      requestedImages.delete(message.url);
      document.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
        if (image.dataset.originalSrc === message.url) image.classList.add('image-failed');
      });
      break;
    }
  }
});

document.addEventListener('click', (event) => {
  const target = event.target as Element | null;
  const actionEl = target?.closest<HTMLElement>('[data-action]');
  if (!actionEl) return;
  const action = actionEl.dataset.action;

  switch (action) {
    case 'login':
    case 'logout':
    case 'openProblem':
    case 'refreshProblem':
    case 'continuePolling':
    case 'cancelPolling':
    case 'openCodeEditor': {
      vscode.postMessage({ type: action });
      return;
    }
    case 'openExternal': {
      if (actionEl.dataset.url) openExternal(actionEl.dataset.url);
      return;
    }
    case 'bankOpen': {
      const code = actionEl.dataset.code;
      if (!code) return;
      setTab('statement');
      vscode.postMessage({ type: 'bankOpen', code });
      return;
    }
    case 'bankMore': {
      if (!state || state.bank.status !== 'loaded' || state.bank.loadingMore) return;
      bankRequestedKeyword = null;
      vscode.postMessage({ type: 'bankRequest', keyword: state.bank.keyword, page: state.bank.page + 1 });
      return;
    }
    case 'bankRetry': {
      if (!state) return;
      bankSearchInput.value = state.bank.keyword || '';
      runBankSearch(true);
      return;
    }
    case 'bankClear': {
      bankSearchInput.value = '';
      runBankSearch(true);
      return;
    }
    case 'historyOpen': {
      const id = actionEl.dataset.id;
      if (id) vscode.postMessage({ type: 'historyOpen', id });
      return;
    }
    case 'historyMore': {
      if (!state) return;
      requestHistory((state.history.page || 0) + 1);
      return;
    }
    case 'historyRetry':
    case 'historyRefresh': {
      requestHistory(1);
      return;
    }
  }
});

for (const tab of tabButtons) {
  tab.addEventListener('click', () => {
    const next = (tab.dataset.tab as Tab | undefined) || 'bank';
    setTab(next);
  });
}

btnOpenByCode.addEventListener('click', () => vscode.postMessage({ type: 'openProblem' }));
btnLogin.addEventListener('click', () => vscode.postMessage({ type: 'login' }));
btnLogout.addEventListener('click', () => vscode.postMessage({ type: 'logout' }));
btnOpenCode.addEventListener('click', () => vscode.postMessage({ type: 'openCodeEditor' }));
btnLanguage.addEventListener('click', () => vscode.postMessage({ type: 'pickLanguage' }));
btnSubmit.addEventListener('click', () => vscode.postMessage({ type: 'submit' }));
btnRefresh.addEventListener('click', () => vscode.postMessage({ type: 'refreshProblem' }));

bankSearchBtn.addEventListener('click', () => {
  if (searchTimer !== undefined) window.clearTimeout(searchTimer);
  runBankSearch(false);
});

bankSearchInput.addEventListener('input', () => {
  if (searchTimer !== undefined) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    runBankSearch(false);
  }, 380);
});

bankSearchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    if (searchTimer !== undefined) window.clearTimeout(searchTimer);
    runBankSearch(false);
  } else if (event.key === 'Escape') {
    bankSearchInput.value = '';
    if (searchTimer !== undefined) window.clearTimeout(searchTimer);
    runBankSearch(false);
  }
});

window.setInterval(updateElapsed, 500);
vscode.postMessage({ type: 'ready' });