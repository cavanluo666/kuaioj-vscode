import { Language, SUPPORTED_LANGUAGES } from './types';

export type LanguageFamily = 'cpp' | 'python';

const CPP_EXTENSIONS = new Set(['cpp', 'cc', 'cxx', 'c++', 'c', 'hpp', 'hh', 'hxx']);
const CPP_LANGUAGE_IDS = new Set(['cpp', 'c', 'cuda-cpp']);
const PYTHON_EXTENSIONS = new Set(['py', 'pyw']);
const PYTHON_LANGUAGE_IDS = new Set(['python']);

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && SUPPORTED_LANGUAGES.some((item) => item.id === value);
}

export function detectLanguageFamily(languageId: string | undefined, fileName: string | undefined): LanguageFamily | null {
  const id = String(languageId || '').toLowerCase();
  if (CPP_LANGUAGE_IDS.has(id)) return 'cpp';
  if (PYTHON_LANGUAGE_IDS.has(id)) return 'python';

  const name = String(fileName || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1) : '';
  if (CPP_EXTENSIONS.has(ext)) return 'cpp';
  if (PYTHON_EXTENSIONS.has(ext)) return 'python';
  return null;
}

/**
 * 自动从编辑器语言推断站点提交语言。
 * C++ 默认 C++17，除非用户已明确选过 C++14 / C++23。
 */
export function resolveLanguageForDocument(
  languageId: string | undefined,
  fileName: string | undefined,
  preferred: string | undefined,
): Language | null {
  const family = detectLanguageFamily(languageId, fileName);
  if (family === 'python') return 'Python3';
  if (family === 'cpp') {
    if (isLanguage(preferred) && preferred.startsWith('C++')) return preferred;
    return 'C++17';
  }
  return null;
}
