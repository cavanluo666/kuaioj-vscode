// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/webview/markdown';

describe('renderMarkdown', () => {
  it('渲染标题、代码高亮与公式', () => {
    const html = renderMarkdown(
      [
        '## 题目描述',
        '',
        '计算 $x^2$ 的值。',
        '',
        '$$',
        '\\sum_{i=1}^{n} i',
        '$$',
        '',
        '```cpp',
        'int main() { return 0; }',
        '```',
      ].join('\n'),
    );

    expect(html).toContain('<h2>题目描述</h2>');
    expect(html).toContain('katex');
    expect(html).toContain('hljs');
    expect(html).not.toContain('<script');
  });

  it('移除脚本、事件属性、javascript 链接与 iframe', () => {
    const html = renderMarkdown(
      [
        '<script>alert(1)</script>',
        '<img src="x" onerror="alert(2)">',
        '<a href="javascript:alert(3)">bad</a>',
        '[bad](javascript:alert(4))',
        '<iframe src="https://evil.example"></iframe>',
        '<div onclick="alert(5)">safe</div>',
      ].join('\n'),
    );

    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/onerror/i);
    expect(html).not.toMatch(/onclick/i);
    // markdown-it 会把 javascript: 链接降级为纯文本；关键是不存在可执行的 href/src 属性。
    expect(html).not.toMatch(/href\s*=\s*["']?\s*javascript:/i);
    expect(html).not.toMatch(/src\s*=\s*["']?\s*javascript:/i);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).toContain('safe');
  });

  it('保留正常链接与图片标签，空输入返回空字符串', () => {
    const html = renderMarkdown('[题解](https://kuaioj.com/problems/A1000)\n\n![图](https://kuaioj.com/a.png)');
    expect(html).toContain('href="https://kuaioj.com/problems/A1000"');
    expect(html).toContain('src="https://kuaioj.com/a.png"');
    expect(renderMarkdown('')).toBe('');
  });
});