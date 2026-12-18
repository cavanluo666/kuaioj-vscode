import { Problem, ProblemSample, ProblemSummary } from '../shared/types';
import { ApiClient } from './apiClient';
import { apiBase, HttpError } from './http';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function asText(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() ? value : undefined;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function asPositiveNumber(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function firstDefined(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') return record[key];
  }
  return undefined;
}

function normalizeSamples(value: unknown): ProblemSample[] {
  if (!Array.isArray(value)) return [];
  const samples: ProblemSample[] = [];
  for (const item of value) {
    let input = '';
    let output = '';
    if (Array.isArray(item)) {
      input = asText(item[0]) ?? '';
      output = asText(item[1]) ?? '';
    } else if (isRecord(item)) {
      input = asText(firstDefined(item, ['input', 'in', 'inputData', 'input_data', 'stdin'])) ?? '';
      output = asText(firstDefined(item, ['output', 'out', 'outputData', 'output_data', 'stdout'])) ?? '';
    }
    if (input || output) samples.push({ input, output });
  }
  return samples;
}

function unwrapProblem(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {};
  let record = raw;
  if (isRecord(record.data) && !('description' in record) && !('title' in record)) {
    record = record.data;
  }
  if (isRecord(record.problem)) record = record.problem;
  return record;
}

export function normalizeProblem(raw: unknown, code: string, serverUrl: string): Problem {
  const record = unwrapProblem(raw);
  const timeLimit = asPositiveNumber(record.timeLimit ?? record.timeLimitMs);
  const memoryLimit = asPositiveNumber(record.memoryLimit ?? record.memoryLimitMb);

  const problem: Problem = {
    code,
    title: asText(record.title) ?? asText(record.name) ?? code,
    samples: normalizeSamples(record.samples),
    url: `${apiBase(serverUrl)}/problems/${encodeURIComponent(code)}`,
  };

  const background = asText(record.background);
  const description = asText(record.description);
  // 站点详情接口使用 inputDescription / outputDescription；
  // 同时兼容部分历史版本或比赛题接口的 inputFormat / outputFormat。
  const inputFormat =
    asText(record.inputFormat) ?? asText(record.inputDescription) ?? asText(record.input_description);
  const outputFormat =
    asText(record.outputFormat) ?? asText(record.outputDescription) ?? asText(record.output_description);
  const hint = asText(record.hint);
  const source = asText(record.source);

  if (background) problem.background = background;
  if (description) problem.description = description;
  if (inputFormat) problem.inputFormat = inputFormat;
  if (outputFormat) problem.outputFormat = outputFormat;
  if (hint) problem.hint = hint;
  if (source) problem.source = source;
  if (timeLimit !== undefined) problem.timeLimitMs = timeLimit;
  if (memoryLimit !== undefined) problem.memoryLimitMb = memoryLimit;

  return problem;
}


export interface ProblemListResult {
  items: ProblemSummary[];
  total: number;
  page: number;
  limit: number;
}

const MAX_LIST_CACHE_ENTRIES = 24;

function codePrefix(codeClass: unknown): string {
  const value = typeof codeClass === 'string' ? codeClass.trim().toUpperCase() : '';
  if (value === 'CONTEST') return 'B';
  if (value === 'CUSTOM') return 'C';
  if (value === 'REMOTE') return '';
  if (/^[A-Z]$/.test(value)) return value;
  return 'A';
}

function normalizeProblemSummary(raw: unknown): ProblemSummary | null {
  if (!isRecord(raw)) return null;
  const displayCode = asText(raw.displayCode);
  const problemId = asText(raw.problemId) ?? asText(raw.refId) ?? asText(raw.displayId);
  const code = displayCode || (problemId ? `${codePrefix(raw.codeClass)}${problemId}` : undefined);
  if (!code) return null;

  const title = asText(raw.title) ?? asText(raw.name) ?? code;
  const summary: ProblemSummary = { code, title };

  const difficulty = Number(raw.difficulty);
  if (Number.isFinite(difficulty)) summary.difficulty = difficulty;

  if (Array.isArray(raw.tags)) {
    const tags = raw.tags.filter((tag): tag is string => typeof tag === 'string' && !!tag.trim()).map((tag) => tag.trim());
    if (tags.length) summary.tags = tags;
  }

  const passRate = asText(raw.passRate);
  if (passRate) summary.passRate = passRate;
  return summary;
}

export function normalizeProblemList(
  raw: unknown,
  fallbackPage: number,
  fallbackLimit: number,
): ProblemListResult {
  let record = isRecord(raw) ? raw : null;
  if (record && isRecord(record.data) && Array.isArray(record.data.list)) record = record.data;
  if (!record || !Array.isArray(record.list)) {
    throw new HttpError('题库响应格式异常', { status: 0, code: 'BAD_RESPONSE' });
  }

  const seen = new Set<string>();
  const items: ProblemSummary[] = [];
  for (const entry of record.list) {
    const summary = normalizeProblemSummary(entry);
    if (!summary || seen.has(summary.code)) continue;
    seen.add(summary.code);
    items.push(summary);
  }

  const totalNumber = Number(record.total);
  const pageNumber = Number(record.page);
  const limitNumber = Number(record.limit);
  return {
    items,
    total: Number.isFinite(totalNumber) && totalNumber >= 0 ? totalNumber : items.length,
    page: Number.isFinite(pageNumber) && pageNumber >= 1 ? pageNumber : fallbackPage,
    limit: Number.isFinite(limitNumber) && limitNumber >= 1 ? limitNumber : fallbackLimit,
  };
}

export class ProblemService {
  private readonly cache = new Map<string, Problem>();
  private readonly listCache = new Map<string, ProblemListResult>();

  constructor(
    private readonly api: ApiClient,
    private readonly serverUrl: string,
  ) {}

  async getProblem(code: string, force = false): Promise<Problem> {
    const key = code.trim();
    if (!key) throw new Error('题号不能为空');
    if (!force) {
      const cached = this.cache.get(key);
      if (cached) return cached;
    }

    const raw = await this.api.get<unknown>(`/problems/${encodeURIComponent(key)}`);
    if (!isRecord(raw)) {
      throw new HttpError('题面响应格式异常', { status: 0, code: 'BAD_RESPONSE' });
    }

    const problem = normalizeProblem(raw, key, this.serverUrl);
    this.cache.set(key, problem);
    return problem;
  }

  async listProblems(
    keyword = '',
    page = 1,
    pageSize = 20,
    force = false,
  ): Promise<ProblemListResult> {
    const normalizedKeyword = keyword.trim().slice(0, 100);
    const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
    const safeLimit = Math.max(1, Math.min(50, Number.isInteger(pageSize) ? pageSize : 20));
    const cacheKey = `${normalizedKeyword.toLowerCase()}|${safePage}|${safeLimit}`;
    if (!force) {
      const cached = this.listCache.get(cacheKey);
      if (cached) return cached;
    }

    const params = new URLSearchParams({
      page: String(safePage),
      limit: String(safeLimit),
    });
    if (normalizedKeyword) params.set('keyword', normalizedKeyword);

    const raw = await this.api.get<unknown>(`/problems?${params.toString()}`);
    const result = normalizeProblemList(raw, safePage, safeLimit);
    this.listCache.set(cacheKey, result);
    if (this.listCache.size > MAX_LIST_CACHE_ENTRIES) {
      const oldest = this.listCache.keys().next().value;
      if (oldest) this.listCache.delete(oldest);
    }
    return result;
  }

  clearCache(): void {
    this.cache.clear();
    this.listCache.clear();
  }
}