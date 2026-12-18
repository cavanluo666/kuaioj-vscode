export const SOURCE_STAMP_WEBSITE = 'https://vscode-kuai.246644.xyz/';
// 零宽不可见字符：ZWSP + ZWNJ + ZWJ + WORD JOINER，作为来源注释的识别标记。
export const SOURCE_STAMP_MARKER = '\u200B\u200C\u200D\u2060';

const HEADER_PREFIX = '本代码通过酷爱OJ VS Code 插件提交 - 官网: ';

function sanitizeSite(value: string): string {
  return value
    .replace(/[\r\n\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function firstLine(code: string): string {
  const index = code.indexOf('\n');
  return (index >= 0 ? code.slice(0, index) : code).replace(/\r$/, '');
}

function dropFirstLine(code: string): string {
  const index = code.indexOf('\n');
  return index >= 0 ? code.slice(index + 1) : '';
}

function isMarkedHeader(line: string): boolean {
  const normalized = line.replace(/^\uFEFF/, '');
  return (
    /^(?:\/\/|#)[ \t]*本代码通过酷爱OJ VS Code 插件提交[ \t]*-[ \t]*官网[:：]/.test(normalized) &&
    normalized.includes(SOURCE_STAMP_MARKER)
  );
}

// 0.4.3 / 0.4.4 的旧格式没有不可见标记，仅精确匹配我们当时生成的文本，兼容清理旧注释。
function isLegacyHeader(line: string): boolean {
  return /^(?:\/\/|#)[ \t]*本代码通过酷爱OJ VS Code 插件提交[ \t]*-[ \t]*官网[:：][ \t]*https:\/\/vscode-kuai\.246644\.xyz\/[ \t]*$/.test(
    line,
  );
}

function isLegacyDetail(line: string): boolean {
  return /^(?:\/\/|#)[ \t]*IP:[^\r\n]*(?:\(公网\)|\(本机\)|未知)[^\r\n]*\|[ \t]*MAC:[^\r\n]*$/.test(
    line,
  );
}

/**
 * 只剥离真正的插件来源注释：
 * - 新格式：必须有零宽不可见标记，形状再像但缺标记的普通注释会保留。
 * - 旧格式：精确匹配旧版中文头（及旧版 IP/MAC 行），用于清理历史提交。
 * 兼容 C++ / Python 注释符、CRLF 与重复块；只处理代码开头。
 */
export function stripSourceStamp(code: string): string {
  let result = code;
  for (;;) {
    const line = firstLine(result);
    if (isMarkedHeader(line)) {
      result = dropFirstLine(result);
      continue;
    }
    if (isLegacyHeader(line)) {
      result = dropFirstLine(result);
      const detail = firstLine(result);
      if (isLegacyDetail(detail)) result = dropFirstLine(result);
      continue;
    }
    break;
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
  const header = `${marker} ${HEADER_PREFIX}${site}${SOURCE_STAMP_MARKER}`;
  return header + '\n' + stripSourceStamp(code);
}
