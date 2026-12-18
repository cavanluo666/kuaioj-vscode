import { describe, expect, it, vi } from 'vitest';
import { buildSourceStamp, SOURCE_STAMP_WEBSITE, stripSourceStamp, SourceStampInfo } from '../src/host/sourceStamp';
import { SubmissionService } from '../src/host/submissionService';
import { ApiClient } from '../src/host/apiClient';

const sampleInfo: SourceStampInfo = {
  publicIp: '203.0.113.10',
  localIps: ['192.168.1.25', '10.0.0.8'],
  macs: ['aa:bb:cc:dd:ee:ff'],
};

describe('提交来源注释', () => {
  it('C++ 使用中文行注释，包含官网、公网 IP、本机 IP 与 MAC', () => {
    const code = '#include <iostream>\nint main() { return 0; }\n';
    const stamped = buildSourceStamp(code, 'C++17', sampleInfo);
    const lines = stamped.split('\n');

    expect(lines[0]).toBe(`// 本代码通过酷爱OJ VS Code 插件提交 - 官网: ${SOURCE_STAMP_WEBSITE}`);
    expect(lines[1]).toBe('// IP: 203.0.113.10 (公网); 192.168.1.25, 10.0.0.8 (本机) | MAC: aa:bb:cc:dd:ee:ff');
    expect(stamped.endsWith(code)).toBe(true);
  });

  it('Python3 使用 # 注释', () => {
    const stamped = buildSourceStamp('print(1)\n', 'Python3', { localIps: ['192.168.1.25'], macs: [] });
    expect(stamped.startsWith('# 本代码通过酷爱OJ VS Code 插件提交 - 官网: ')).toBe(true);
    expect(stamped).toContain('# IP: 192.168.1.25 (本机) | MAC: 未知');
    expect(stamped.endsWith('print(1)\n')).toBe(true);
  });

  it('来源注释不会修改原代码，并且缺失信息显示为未知', () => {
    const code = 'int main() {}\n';
    const stamped = buildSourceStamp(code, 'C++20', { localIps: [], macs: [] });
    expect(stamped).toContain('IP: 未知 | MAC: 未知');
    expect(stamped.endsWith(code)).toBe(true);
    expect(code).toBe('int main() {}\n');
  });

  it('stripSourceStamp 能剥掉 C++ 与 Python 的来源注释并保留代码', () => {
    const cpp = 'int main() { return 0; }\n';
    const py = 'print(1)\n';
    expect(stripSourceStamp(buildSourceStamp(cpp, 'C++17', sampleInfo))).toBe(cpp);
    expect(stripSourceStamp(buildSourceStamp(py, 'Python3', sampleInfo))).toBe(py);
  });

  it('兼容 CRLF、重复注释块和用户自己的普通注释', () => {
    const cpp = '// 用户自己的注释\nint main() {}\n';
    const first = buildSourceStamp(cpp, 'C++17', sampleInfo);
    const twice = buildSourceStamp(first, 'C++17', { ...sampleInfo, publicIp: '198.51.100.7' });
    expect(twice.match(/本代码通过酷爱OJ/g)).toHaveLength(1);
    expect(stripSourceStamp(twice)).toBe(cpp);

    const crlf = buildSourceStamp('int x;\n', 'C++17', sampleInfo).replace(/\n/g, '\r\n');
    expect(stripSourceStamp(crlf)).toBe('int x;\r\n');
  });

  it('IP / MAC 中的换行不会破坏注释行边界', () => {
    const stamped = buildSourceStamp('int x;\n', 'C++17', {
      publicIp: '203.0.113.10\r\n// 注入',
      localIps: ['192.168.1.5\n'],
      macs: ['aa:bb:cc:dd:ee:ff'],
    });
    const lines = stamped.split('\n');
    expect(lines.slice(0, 3)).toHaveLength(3);
    expect(lines[0].startsWith('// 本代码通过酷爱OJ')).toBe(true);
    expect(lines[1].startsWith('// IP: ')).toBe(true);
    expect(lines[2]).toBe('int x;');
    expect(lines[3]).toBe('');
  });

  it('getLatestCode 会剥离来源注释，便于 IDE 再次打开时保持不可见', async () => {
    const stamped = buildSourceStamp('print(1)\n', 'Python3', sampleInfo);
    const get = vi.fn().mockResolvedValue({ code: stamped, language: 'Python3' });
    const service = new SubmissionService({ get } as unknown as ApiClient);
    const latest = await service.getLatestCode('A1000');
    expect(latest).toEqual({ language: 'Python3', code: 'print(1)\n' });
  });
});