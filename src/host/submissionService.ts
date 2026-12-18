import {
  LatestCode,
  Submission,
  SubmissionSummary,
  SubmissionTest,
  SubmitRequest,
} from '../shared/types';
import { ApiClient } from './apiClient';
import { HttpError } from './http';
import { stripSourceStamp } from './sourceStamp';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function asNonNegativeNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

function asMessage(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() ? value : undefined;
  if (value === null || value === undefined) return undefined;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function parseCaseResults(value: unknown): unknown[] {
  let raw = value;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      raw = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (isRecord(raw)) {
    for (const key of ['caseResults', 'cases', 'tests']) {
      if (Array.isArray(raw[key])) {
        raw = raw[key];
        break;
      }
    }
  }
  return Array.isArray(raw) ? raw : [];
}

function normalizeTests(value: unknown): SubmissionTest[] | undefined {
  const items = parseCaseResults(value);
  if (!items.length) return undefined;
  const tests: SubmissionTest[] = [];
  items.forEach((item, position) => {
    if (!isRecord(item)) return;
    const status = asString(item.status ?? item.verdict)?.toUpperCase() ?? '';
    const indexNumber = Number(item.index);
    const index = Number.isFinite(indexNumber) && indexNumber > 0 ? indexNumber : position + 1;
    const test: SubmissionTest = { index, status: status || 'UNKNOWN' };
    const timeUsed = asNonNegativeNumber(item.timeUsed);
    const memoryUsed = asNonNegativeNumber(item.memoryUsed);
    const message = asMessage(item.message ?? item.judgeInfo);
    if (timeUsed !== undefined) test.timeUsed = timeUsed;
    if (memoryUsed !== undefined) test.memoryUsed = memoryUsed;
    if (message) test.message = message;
    tests.push(test);
  });
  return tests.length ? tests : undefined;
}

export function normalizeSubmission(raw: unknown, fallbackId?: string, fallbackStatus = 'UNKNOWN'): Submission {
  const record = isRecord(raw) ? raw : {};
  const id = asString(record.id ?? record.submissionId) ?? fallbackId;
  if (!id) {
    throw new HttpError('提交响应缺少编号', { status: 0, code: 'BAD_RESPONSE' });
  }

  const status = asString(record.status)?.toUpperCase() ?? fallbackStatus;
  const submission: Submission = { id, status };

  const seq = asString(record.seq);
  if (seq !== undefined) submission.seq = seq;
  const timeUsed = asNonNegativeNumber(record.timeUsed);
  if (timeUsed !== undefined) submission.timeUsed = timeUsed;
  const memoryUsed = asNonNegativeNumber(record.memoryUsed);
  if (memoryUsed !== undefined) submission.memoryUsed = memoryUsed;
  const compileMessage = asMessage(record.compileMessage);
  if (compileMessage) submission.compileMessage = compileMessage;
  const judgeInfo = asMessage(record.judgeInfo);
  if (judgeInfo) submission.judgeInfo = judgeInfo;
  if (record.hideResult === true) submission.hideResult = true;
  const tests = normalizeTests(record.caseResults);
  if (tests) submission.tests = tests;
  const language = asString(record.language);
  if (language) submission.language = language;
  const problemId = asString(record.problemId ?? record.problemDisplayId);
  if (problemId) submission.problemId = problemId;
  const createdAt = asString(record.createdAt);
  if (createdAt) submission.createdAt = createdAt;

  return submission;
}


export interface SubmissionHistoryResult {
  items: SubmissionSummary[];
  total: number;
  page: number;
  limit: number;
}

function normalizeSubmissionSummary(raw: unknown): SubmissionSummary | null {
  if (!isRecord(raw)) return null;
  const id = asString(raw.id ?? raw.submissionId);
  if (!id) return null;
  const summary: SubmissionSummary = {
    id,
    status: asString(raw.status)?.toUpperCase() ?? 'UNKNOWN',
  };
  const seq = asString(raw.seq);
  if (seq) summary.seq = seq;
  const username = asString(raw.username);
  if (username) summary.username = username;
  const language = asString(raw.language);
  if (language) summary.language = language;
  const timeUsed = asNonNegativeNumber(raw.timeUsed);
  if (timeUsed !== undefined) summary.timeUsed = timeUsed;
  const memoryUsed = asNonNegativeNumber(raw.memoryUsed);
  if (memoryUsed !== undefined) summary.memoryUsed = memoryUsed;
  const createdAt = asString(raw.createdAt);
  if (createdAt) summary.createdAt = createdAt;
  return summary;
}

export function normalizeSubmissionHistory(
  raw: unknown,
  fallbackPage: number,
  fallbackLimit: number,
): SubmissionHistoryResult {
  let record = isRecord(raw) ? raw : null;
  if (record && isRecord(record.data) && (Array.isArray(record.data.content) || Array.isArray(record.data.list))) {
    record = record.data;
  }
  if (!record) {
    throw new HttpError('提交记录响应格式异常', { status: 0, code: 'BAD_RESPONSE' });
  }
  const list = Array.isArray(record.content)
    ? record.content
    : Array.isArray(record.list)
      ? record.list
      : Array.isArray(record.items)
        ? record.items
        : null;
  if (!list) {
    throw new HttpError('提交记录响应格式异常', { status: 0, code: 'BAD_RESPONSE' });
  }

  const items: SubmissionSummary[] = [];
  for (const entry of list) {
    const summary = normalizeSubmissionSummary(entry);
    if (summary) items.push(summary);
  }

  const totalValue = Number(record.total ?? record.totalElements ?? record.totalCount);
  const pageValue = Number(record.page ?? record.number);
  const limitValue = Number(record.limit ?? record.size);
  return {
    items,
    total: Number.isFinite(totalValue) && totalValue >= 0 ? totalValue : items.length,
    page: Number.isFinite(pageValue) && pageValue >= 0 ? pageValue : fallbackPage,
    limit: Number.isFinite(limitValue) && limitValue >= 1 ? limitValue : fallbackLimit,
  };
}

export class SubmissionService {
  constructor(private readonly api: ApiClient) {}

  async submit(request: SubmitRequest): Promise<Submission> {
    const raw = await this.api.post<unknown>('/submissions', request, {
      // 提交接口不做自动重试，避免网络抖动造成重复提交。
      allowAuthRetry: false,
      timeoutMs: 30_000,
    });
    if (!isRecord(raw)) {
      throw new HttpError('提交响应格式异常', { status: 0, code: 'BAD_RESPONSE' });
    }
    return normalizeSubmission(raw, undefined, 'PENDING');
  }

  async get(id: string, signal?: AbortSignal): Promise<Submission> {
    const raw = await this.api.get<unknown>(`/submissions/${encodeURIComponent(id)}`, {
      signal,
      timeoutMs: 20_000,
    });
    return normalizeSubmission(raw, id);
  }

  /** 站点保存的最近一次提交代码，用作云端代码编辑器的初始内容。 */
  async getLatestCode(problemId: string): Promise<LatestCode | undefined> {
    const params = new URLSearchParams({ problemId });
    const raw = await this.api.get<unknown>(`/submissions/latest-code?${params.toString()}`, {
      timeoutMs: 15_000,
    });
    if (!isRecord(raw) || typeof raw.code !== 'string' || !raw.code) return undefined;
    const language = asString(raw.language);
    if (!language) return undefined;
    const code = stripSourceStamp(raw.code);
    if (!code.trim()) return undefined;
    return { language, code };
  }

  async listProblemSubmissions(
    problemCode: string,
    page = 1,
    pageSize = 20,
  ): Promise<SubmissionHistoryResult> {
    const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
    const safeLimit = Math.max(1, Math.min(50, Number.isInteger(pageSize) ? pageSize : 20));
    const params = new URLSearchParams({ page: String(safePage), limit: String(safeLimit) });
    const raw = await this.api.get<unknown>(
      `/problems/${encodeURIComponent(problemCode)}/submissions?${params.toString()}`,
      { timeoutMs: 20_000 },
    );
    return normalizeSubmissionHistory(raw, safePage, safeLimit);
  }
}