export const CPP_TEMPLATE = `#include <iostream>

int main() {
    std::cout << "Hello, World!" << std::endl;
    return 0;
}
`;

export function headerTemplate(basename: string): string {
  const guard = String(basename || 'header')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '_');
  return `#ifndef ${guard}
#define ${guard}

// 声明放在这里

#endif // ${guard}
`;
}

export function defaultCppFileName(isHeader: boolean): string {
  return isHeader ? 'header.hpp' : 'main.cpp';
}

export function cppFileNameError(value: string, isHeader: boolean): string | undefined {
  if (!value || !value.trim()) {
    return '文件名不能为空';
  }
  const trimmed = value.trim();
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    return '请不要包含路径分隔符，只输入文件名';
  }
  const expected = isHeader ? ['.hpp', '.h', '.hh'] : ['.cpp', '.cc', '.cxx'];
  const lower = trimmed.toLowerCase();
  if (!expected.some((ext) => lower.endsWith(ext))) {
    return `建议以 ${expected.join(' / ')} 结尾`;
  }
  return undefined;
}
