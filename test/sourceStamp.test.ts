import { describe, expect, it, vi } from 'vitest';
import {
  buildSourceStamp,
  SOURCE_STAMP_MARKER,
  SOURCE_STAMP_WEBSITE,
  stripSourceStamp,
} from '../src/host/sourceStamp';
import { SubmissionService } from '../src/host/submissionService';
import { ApiClient } from '../src/host/apiClient';

describe('提交来源注释', () => {
  it('C++ 只添加中文插件来源、官网与不可见标记，不包含 IP / MAC', () => {
    const code = '#include <iostream>\nint main() { return 0; }\n';
    const stamped = buildSourceStamp(code, 'C++17');
    const lines = stamped.split('\n');

    expect(lines[0]).toBe(
      `// 本代码通过酷爱OJ VS Code 插件提交 - 官网: ${SOURCE_STAMP_WEBSITE}${SOURCE_STAMP_MARKER}`,
    );
    expect(lines[0].endsWith(SOURCE_STAMP_MARKER)).toBe(true);
    expect(lines[1]).toBe('#include <iostream>');
    expect(stamped).not.toMatch(/\bIP\b|MAC|ipify|\d+\.\d+\.\d+\.\d+/);
    expect(stamped.endsWith(code)).toBe(true);
  });

  it('Python3 使用 # 注释并带同一不可见标记', () => {
    const stamped = buildSourceStamp('print(1)\n', 'Python3');
    expect(stamped).toBe(
      `# 本代码通过酷爱OJ VS Code 插件提交 - 官网: ${SOURCE_STAMP_WEBSITE}${SOURCE_STAMP_MARKER}\nprint(1)\n`,
    );
  });

  it('stripSourceStamp 能剥掉带标记的新版来源注释并保留代码', () => {
    const cpp = 'int main() { return 0; }\n';
    const py = 'print(1)\n';
    expect(stripSourceStamp(buildSourceStamp(cpp, 'C++17'))).toBe(cpp);
    expect(stripSourceStamp(buildSourceStamp(py, 'Python3'))).toBe(py);
  });

  it('普通注释即使文字相似，只要没有不可见标记就保留', () => {
    const lookalike = [
      '// 本代码通过酷爱OJ VS Code 插件提交 - 官网: https://vscode-kuai.246644.xyz/ 这是用户自己的注释',
      '// 本代码通过酷爱OJ VS Code 插件提交 - 官网: https://example.com/',
      'int main() {}',
      '',
    ].join('\n');
    expect(stripSourceStamp(lookalike)).toBe(lookalike);
  });

  it('兼容旧版无标记的精确来源注释与 IP / MAC 行，用于清理历史提交', () => {
    const legacy = [
      '// 本代码通过酷爱OJ VS Code 插件提交 - 官网: https://vscode-kuai.246644.xyz/',
      '// IP: 203.0.113.10 (公网); 192.168.1.25 (本机) | MAC: aa:bb:cc:dd:ee:ff',
      'int main() { return 0; }',
      '',
    ].join('\n');
    expect(stripSourceStamp(legacy)).toBe('int main() { return 0; }\n');
  });

  it('再次提交前会先剥旧注释，不会累加', () => {
    const cpp = '// 用户自己的注释\nint main() {}\n';
    const first = buildSourceStamp(cpp, 'C++17');
    const second = buildSourceStamp(first, 'C++17');
    expect(second.match(/本代码通过酷爱OJ/g)).toHaveLength(1);
    expect(second.match(new RegExp(SOURCE_STAMP_MARKER, 'g'))).toHaveLength(1);
    expect(stripSourceStamp(second)).toBe(cpp);
  });

  it('兼容 CRLF 与重复注释块', () => {
    const crlf = buildSourceStamp('int x;\n', 'C++17').replace(/\n/g, '\r\n');
    expect(stripSourceStamp(crlf)).toBe('int x;\r\n');

    const doubled = buildSourceStamp('int x;\n', 'C++17').replace(/^(.*\n)/, '$1$1');
    expect(stripSourceStamp(doubled)).toBe('int x;\n');
  });

  it('官网字段中的换行不会破坏注释行边界', () => {
    const stamped = buildSourceStamp('int x;\n', 'C++17', 'https://vscode-kuai.246644.xyz/\n// 注入');
    const lines = stamped.split('\n');
    expect(lines[0].startsWith('// 本代码通过酷爱OJ VS Code 插件提交 - 官网: ')).toBe(true);
    expect(lines[1]).toBe('int x;');
  });

  it('getLatestCode 会剥离新旧来源注释，IDE 再次打开时保持不可见', async () => {
    const legacy = [
      '// 本代码通过酷爱OJ VS Code 插件提交 - 官网: https://vscode-kuai.246644.xyz/',
      '// IP: 203.0.113.10 (公网); 192.168.1.25 (本机) | MAC: aa:bb:cc:dd:ee:ff',
      'print(1)',
      '',
    ].join('\n');
    const get = vi
      .fn()
      .mockResolvedValueOnce({ code: buildSourceStamp('print(1)\n', 'Python3'), language: 'Python3' })
      .mockResolvedValueOnce({ code: legacy, language: 'Python3' });
    const service = new SubmissionService({ get } as unknown as ApiClient);

    await expect(service.getLatestCode('A1000')).resolves.toEqual({ language: 'Python3', code: 'print(1)\n' });
    await expect(service.getLatestCode('A1000')).resolves.toEqual({ language: 'Python3', code: 'print(1)\n' });
  });
});
