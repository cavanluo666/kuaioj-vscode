import { describe, expect, it, vi } from 'vitest';
import { normalizeProblem, normalizeProblemList, ProblemService } from '../src/host/problemService';
import { normalizeSubmission, normalizeSubmissionHistory, SubmissionService } from '../src/host/submissionService';
import { ApiClient } from '../src/host/apiClient';
import { resolveLanguageForDocument, detectLanguageFamily } from '../src/shared/languages';

describe('normalizeProblem', () => {
  it('把站点题面字段映射为统一 Problem', () => {
    const problem = normalizeProblem(
      {
        title: 'A + B Problem',
        background: '这是背景',
        description: '输入两个数，输出它们的和。',
        inputDescription: '一行两个整数。',
        outputDescription: '一个整数。',
        hint: '使用 long long。',
        samples: [{ input: '1 2', output: '3' }],
        timeLimit: 1000,
        memoryLimit: 256,
        source: '入门',
      },
      'A1000',
      'https://kuaioj.com/',
    );

    expect(problem).toEqual({
      code: 'A1000',
      title: 'A + B Problem',
      background: '这是背景',
      description: '输入两个数，输出它们的和。',
      inputFormat: '一行两个整数。',
      outputFormat: '一个整数。',
      hint: '使用 long long。',
      samples: [{ input: '1 2', output: '3' }],
      timeLimitMs: 1000,
      memoryLimitMb: 256,
      source: '入门',
      url: 'https://kuaioj.com/problems/A1000',
    });
  });

  it('兼容嵌套 problem 与数组形式样例，缺失字段使用默认值', () => {
    const problem = normalizeProblem(
      {
        problem: {
          name: '嵌套题目',
          samples: [['1', '2'], ['', ''], { in: '3', out: '4' }],
          timeLimit: '0',
        },
      },
      'B2000',
      'https://kuaioj.com',
    );

    expect(problem.title).toBe('嵌套题目');
    expect(problem.samples).toEqual([
      { input: '1', output: '2' },
      { input: '3', output: '4' },
    ]);
    expect(problem.timeLimitMs).toBeUndefined();
    expect(problem.description).toBeUndefined();
  });

  it('题号用于 URL 时会进行编码', () => {
    const problem = normalizeProblem({ title: 't' }, 'A 1', 'https://kuaioj.com');
    expect(problem.url).toBe('https://kuaioj.com/problems/A%201');
  });
});

describe('normalizeSubmission', () => {
  it('解析提交结果、耗时内存与 caseResults JSON', () => {
    const submission = normalizeSubmission({
      id: 10,
      seq: 3,
      status: 'ac',
      timeUsed: 15,
      memoryUsed: 2048,
      compileMessage: '',
      judgeInfo: 'ok',
      caseResults: JSON.stringify([
        { index: 1, status: 'AC', timeUsed: 5, memoryUsed: 1024 },
        { index: 2, status: 'WA', timeUsed: 10, memoryUsed: 2048, message: 'diff' },
      ]),
      language: 'C++17',
      problemId: 1000,
    });

    expect(submission.id).toBe('10');
    expect(submission.seq).toBe('3');
    expect(submission.status).toBe('AC');
    expect(submission.timeUsed).toBe(15);
    expect(submission.memoryUsed).toBe(2048);
    expect(submission.judgeInfo).toBe('ok');
    expect(submission.compileMessage).toBeUndefined();
    expect(submission.language).toBe('C++17');
    expect(submission.tests).toEqual([
      { index: 1, status: 'AC', timeUsed: 5, memoryUsed: 1024 },
      { index: 2, status: 'WA', timeUsed: 10, memoryUsed: 2048, message: 'diff' },
    ]);
  });

  it('创建提交响应没有 status 时按 PENDING 处理', () => {
    const submission = normalizeSubmission({ id: 99, seq: 12 }, undefined, 'PENDING');
    expect(submission.status).toBe('PENDING');
    expect(submission.id).toBe('99');
  });

  it('失败或缺失 id 时抛出异常', () => {
    expect(() => normalizeSubmission(null)).toThrow();
    expect(() => normalizeSubmission({ status: 'AC' })).toThrow();
    expect(() => normalizeSubmission({ id: 0, status: 'AC' })).not.toThrow();
  });
});

describe('language mapping', () => {
  it('识别常见 C++ 与 Python 文件', () => {
    expect(detectLanguageFamily('cpp', 'main.cpp')).toBe('cpp');
    expect(detectLanguageFamily('', 'a.cc')).toBe('cpp');
    expect(detectLanguageFamily('', 'main.c')).toBe('cpp');
    expect(detectLanguageFamily('python', 'main.py')).toBe('python');
    expect(detectLanguageFamily('plaintext', 'readme.md')).toBeNull();
  });

  it('C++ 默认 C++17，尊重已有 C++ 偏好，Python 固定 Python3', () => {
    expect(resolveLanguageForDocument('cpp', 'main.cpp', undefined)).toBe('C++17');
    expect(resolveLanguageForDocument('cpp', 'main.cpp', 'C++14')).toBe('C++14');
    expect(resolveLanguageForDocument('cpp', 'main.cpp', 'C++23')).toBe('C++23');
    expect(resolveLanguageForDocument('cpp', 'main.cpp', 'Python3')).toBe('C++17');
    expect(resolveLanguageForDocument('python', 'main.py', 'C++14')).toBe('Python3');
    expect(resolveLanguageForDocument('javascript', 'main.js', undefined)).toBeNull();
  });
});
describe('题库列表接口适配', () => {
  it('把 PUBLIC / CONTEST / CUSTOM 题号转成站点完整题号并去重', () => {
    const result = normalizeProblemList(
      {
        list: [
          { problemId: '1000', title: 'Hello,World!', codeClass: 'PUBLIC', difficulty: 1, tags: ['顺序结构'], passRate: '61.1%' },
          { problemId: '2000', title: '比赛题', codeClass: 'CONTEST' },
          { problemId: '3000', title: '自创题', codeClass: 'CUSTOM' },
          { problemId: '1000', title: '重复项', codeClass: 'PUBLIC' },
        ],
        total: 3,
        page: 1,
        limit: 20,
      },
      1,
      20,
    );

    expect(result.items.map((item) => item.code)).toEqual(['A1000', 'B2000', 'C3000']);
    expect(result.items[0]).toMatchObject({ title: 'Hello,World!', difficulty: 1, passRate: '61.1%', tags: ['顺序结构'] });
    expect(result.total).toBe(3);
  });

  it('响应缺少 list 时抛出格式异常', () => {
    expect(() => normalizeProblemList({ total: 0 }, 1, 20)).toThrow('题库响应格式异常');
  });

  it('listProblems 使用 page / limit / keyword 参数并缓存结果', async () => {
    const get = vi.fn(async () => ({
      list: [{ problemId: '1000', title: 'A+B', codeClass: 'PUBLIC' }],
      total: 1,
      page: 1,
      limit: 20,
    }));
    const api = { get } as unknown as ApiClient;
    const service = new ProblemService(api, 'https://kuaioj.com');

    const first = await service.listProblems('A+B', 1, 20);
    const second = await service.listProblems('A+B', 1, 20);
    await service.listProblems('', 2, 20);

    expect(first.items[0].code).toBe('A1000');
    expect(second).toEqual(first);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenNthCalledWith(1, '/problems?page=1&limit=20&keyword=A%2BB');
    expect(get).toHaveBeenNthCalledWith(2, '/problems?page=2&limit=20');
  });
});

describe('提交记录与最近代码适配', () => {
  it('兼容 Spring Page 风格字段', () => {
    const result = normalizeSubmissionHistory(
      {
        content: [
          { id: 1, seq: 2, status: 'ac', username: 'tester', language: 'C++17', timeUsed: 1, memoryUsed: 320, createdAt: '2026-12-18T10:00:00' },
        ],
        totalElements: 5,
        number: 0,
        size: 20,
      },
      1,
      20,
    );
    expect(result.items).toEqual([
      {
        id: '1',
        seq: '2',
        status: 'AC',
        username: 'tester',
        language: 'C++17',
        timeUsed: 1,
        memoryUsed: 320,
        createdAt: '2026-12-18T10:00:00',
      },
    ]);
    expect(result.total).toBe(5);
    expect(result.limit).toBe(20);
  });

  it('最近代码与提交记录使用正确的请求路径', async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ code: 'int main(){}', language: 'C++17' })
      .mockResolvedValueOnce({ code: '', language: '' })
      .mockResolvedValueOnce({ list: [{ id: 7, status: 'WA' }], total: 1, page: 1, limit: 20 });
    const api = { get } as unknown as ApiClient;
    const service = new SubmissionService(api);

    const latest = await service.getLatestCode('A1000');
    const empty = await service.getLatestCode('A1001');
    const history = await service.listProblemSubmissions('A1000', 1, 20);

    expect(latest).toEqual({ code: 'int main(){}', language: 'C++17' });
    expect(empty).toBeUndefined();
    expect(history.items[0]).toMatchObject({ id: '7', status: 'WA' });
    expect(get).toHaveBeenNthCalledWith(1, '/submissions/latest-code?problemId=A1000', { timeoutMs: 15000 });
    expect(get).toHaveBeenNthCalledWith(3, '/problems/A1000/submissions?page=1&limit=20', { timeoutMs: 20000 });
  });
});
