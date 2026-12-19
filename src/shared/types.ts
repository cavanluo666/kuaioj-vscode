export type Language = 'C++14' | 'C++17' | 'C++23' | 'Python3';

export interface LanguageOption {
  id: Language;
  label: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { id: 'C++14', label: 'C++14' },
  { id: 'C++17', label: 'C++17' },
  { id: 'C++23', label: 'C++23' },
  { id: 'Python3', label: 'Python3' },
];

export interface ProblemSample {
  input: string;
  output: string;
}

export interface Problem {
  /** 用于路由和提交的题号，例如 A1000 */
  code: string;
  title: string;
  background?: string;
  description?: string;
  inputFormat?: string;
  outputFormat?: string;
  hint?: string;
  samples: ProblemSample[];
  timeLimitMs?: number;
  memoryLimitMb?: number;
  source?: string;
  url: string;
}

export interface ProblemSummary {
  /** 题号，例如 A1000 */
  code: string;
  title: string;
  difficulty?: number;
  tags?: string[];
  passRate?: string;
}

export interface ProblemBankState {
  status: 'idle' | 'loading' | 'loaded' | 'error';
  keyword: string;
  page: number;
  pageSize: number;
  total: number;
  items: ProblemSummary[];
  loadingMore: boolean;
  error?: string;
}

export interface UserInfo {
  id?: string | number;
  uid?: string | number;
  username: string;
  nickname?: string;
  role?: string;
  avatarExt?: string;
}

export interface CaptchaPathPoint {
  x: number;
  y: number;
  t: number;
  trusted: boolean;
}

export interface CaptchaChallenge {
  id: string;
  background: string;
  piece: string;
  width: number;
  height: number;
  pieceSize: number;
  startX: number;
  startY: number;
}

export interface CaptchaSolution {
  id: string;
  x: number;
  y: number;
  path: CaptchaPathPoint[];
  durationMs: number;
}

export interface SubmissionTest {
  index: number;
  status: string;
  timeUsed?: number;
  memoryUsed?: number;
  message?: string;
}

export interface Submission {
  id: string;
  seq?: string;
  status: string;
  timeUsed?: number;
  memoryUsed?: number;
  compileMessage?: string;
  judgeInfo?: string;
  hideResult?: boolean;
  tests?: SubmissionTest[];
  language?: string;
  problemId?: string;
  createdAt?: string;
}

export type SubmissionPhase = 'idle' | 'submitting' | 'polling' | 'paused' | 'done' | 'error';

export interface SubmissionViewState {
  phase: SubmissionPhase;
  submission?: Submission;
  message?: string;
  canContinue?: boolean;
  startedAt?: number;
}

export interface AuthViewState {
  loggedIn: boolean;
  username?: string;
  nickname?: string;
}

export interface LatestCode {
  language: string;
  code: string;
}

export interface SubmissionSummary {
  id: string;
  seq?: string;
  username?: string;
  status: string;
  language?: string;
  timeUsed?: number;
  memoryUsed?: number;
  createdAt?: string;
}

export interface SubmissionHistoryState {
  status: 'idle' | 'loading' | 'loaded' | 'error';
  items: SubmissionSummary[];
  page: number;
  pageSize: number;
  total: number;
  loadingMore: boolean;
  error?: string;
}

export interface ProblemViewState {
  status: 'idle' | 'loading' | 'loaded' | 'error';
  code?: string;
  problem?: Problem;
  /** 当前在原生编辑器中打开的云代码语言。 */
  codeLanguage?: string;
  error?: string;
}

export interface ViewState {
  auth: AuthViewState;
  problem: ProblemViewState;
  bank: ProblemBankState;
  submission: SubmissionViewState;
  history: SubmissionHistoryState;
  preferredLanguage?: string;
  autoPoll: boolean;
  optimize: boolean;
  serverUrl: string;
}

export interface SubmitRequest {
  problemId: string;
  language: string;
  code: string;
  optimize: boolean;
}

export type HostMessage =
  | { type: 'bootstrap'; state: ViewState }
  | { type: 'auth'; auth: AuthViewState }
  | { type: 'problem'; problem: ProblemViewState }
  | { type: 'bank'; bank: ProblemBankState }
  | { type: 'codeLanguage'; language?: string }
  | { type: 'submission'; submission: SubmissionViewState; switchTab?: boolean }
  | { type: 'history'; history: SubmissionHistoryState }
  | { type: 'settings'; preferredLanguage?: string; autoPoll: boolean; optimize: boolean }
  | { type: 'notice'; level: 'info' | 'warning' | 'error'; message: string }
  | { type: 'image'; url: string; dataUrl: string }
  | { type: 'imageError'; url: string };

export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'login' }
  | { type: 'logout' }
  | { type: 'openProblem' }
  | { type: 'refreshProblem' }
  | { type: 'continuePolling' }
  | { type: 'cancelPolling' }
  | { type: 'openExternal'; url: string }
  | { type: 'fetchImage'; url: string }
  | { type: 'bankRequest'; keyword: string; page: number }
  | { type: 'bankOpen'; code: string }
  | { type: 'submit' }
  | { type: 'pickLanguage' }
  | { type: 'openCodeEditor' }
  | { type: 'historyRequest'; page: number }
  | { type: 'historyOpen'; id: string };

const ACTIVE_STATUSES = new Set(['PENDING', 'JUDGING', 'QUEUED', 'COMPILING', 'RUNNING']);

export function isFinalSubmissionStatus(status: string): boolean {
  return !ACTIVE_STATUSES.has(String(status || '').toUpperCase());
}