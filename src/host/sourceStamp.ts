export const SOURCE_STAMP_WEBSITE = 'https://vscode-kuai.246644.xyz/';

const STAMP_HEADER_PATTERN = /^(?:\/\/|#)[ \t]*本代码通过酷爱OJ VS Code 插件提交[ \t]*-[ \t]*官网[:：][^\r\n]*(?:\r?\n)/;
// 0.4.3 及更早版本的第二行曾是 IP / MAC，读取旧提交或再次提交时需要把它一并剥掉。
const LEGACY_STAMP_DETAIL_PATTERN = /^(?:\/\/|#)[ \t]*IP:[^\r\n]*(?:\(公网\)|\(本机\)|未知)[^\r\n]*\|[ \t]*MAC:[^\r\n]*(?:\r?\n|$)/;

function sanitizeSite(value: string): string {
  return value
    .replace(/[\r\n\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/**
 * 去掉云端代码开头的来源注释（兼容 C++ / Python 注释符、CRLF、重复注释块与旧版 IP/MAC 行）。
 * 读取 latest-code 以及再次提交前都会调用，保证 IDE 中看不到该注释且不会重复叠加。
 */
export function stripSourceStamp(code: string): string {
  let result = code;
  for (;;) {
    const header = result.match(STAMP_HEADER_PATTERN);
    if (!header) break;
    let rest = result.slice(header[0].length);
    const legacyDetail = rest.match(LEGACY_STAMP_DETAIL_PATTERN);
    if (legacyDetail) rest = rest.slice(legacyDetail[0].length);
    result = rest;
  }
  return result;
}

/**
 * 生成只在提交 payload 中出现的来源注释。
 * 不修改编辑器文档、草稿或虚拟文件系统中的代码，也不收集 IP / MAC 信息。
 */
export function buildSourceStamp(
  code: string,
  language: string,
  website = SOURCE_STAMP_WEBSITE,
): string {
  const marker = language === 'Python3' ? '#' : '//';
  const site = sanitizeSite(website) || SOURCE_STAMP_WEBSITE;
  const header = `${marker} 本代码通过酷爱OJ VS Code 插件提交 - 官网: ${site}`;
  return header + '\n' + stripSourceStamp(code);
}
