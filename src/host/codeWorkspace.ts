import * as vscode from 'vscode';
import { Language, LatestCode } from '../shared/types';
import { isLanguage } from '../shared/languages';

export const CODE_SCHEME = 'kuaioj';

const LANGUAGE_SLUGS: Record<Language, string> = {
  'C++14': 'cpp14',
  'C++17': 'cpp17',
  'C++23': 'cpp23',
  Python3: 'python3',
};

const LANGUAGE_FILES: Record<Language, string> = {
  'C++14': 'Main.cpp',
  'C++17': 'Main.cpp',
  'C++23': 'Main.cpp',
  Python3: 'Main.py',
};

const LANGUAGE_IDS: Record<Language, string> = {
  'C++14': 'cpp',
  'C++17': 'cpp',
  'C++23': 'cpp',
  Python3: 'python',
};

export function languageSlug(language: Language): string {
  return LANGUAGE_SLUGS[language];
}

export function languageFromSlug(slug: string): Language | undefined {
  for (const language of Object.keys(LANGUAGE_SLUGS) as Language[]) {
    if (LANGUAGE_SLUGS[language] === slug) return language;
  }
  return undefined;
}

export function codeUriFor(problemCode: string, language: Language): vscode.Uri {
  return vscode.Uri.from({
    scheme: CODE_SCHEME,
    path: '/' + problemCode + '/' + LANGUAGE_SLUGS[language] + '/' + LANGUAGE_FILES[language],
  });
}

export function parseCodeUri(uri: vscode.Uri): { code: string; language: Language } | undefined {
  if (uri.scheme !== CODE_SCHEME) return undefined;
  const parts = uri.path.split('/').filter(Boolean);
  if (parts.length !== 3) return undefined;
  const [code, slug, fileName] = parts;
  const language = languageFromSlug(slug);
  if (!language) return undefined;
  if (fileName !== LANGUAGE_FILES[language]) return undefined;
  return { code, language };
}

export function codeTemplate(language: Language): string {
  if (language === 'Python3') {
    return [
      'import sys',
      '',
      '',
      'def main():',
      '    input = sys.stdin.readline',
      '    ',
      '',
      '',
      'if __name__ == "__main__":',
      '    main()',
      '',
    ].join('\n');
  }
  return [
    '#include <bits/stdc++.h>',
    'using namespace std;',
    '',
    'int main() {',
    '    ios::sync_with_stdio(false);',
    '    cin.tie(nullptr);',
    '',
    '    ',
    '',
    '    return 0;',
    '}',
    '',
  ].join('\n');
}

interface MemoryFile {
  data: Uint8Array;
  ctime: number;
  mtime: number;
}

class MemoryFileSystem implements vscode.FileSystemProvider, vscode.Disposable {
  private readonly files = new Map<string, MemoryFile>();
  private readonly emitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.emitter.event;

  watch(): vscode.Disposable {
    return new vscode.Disposable(() => undefined);
  }

  private fire(type: vscode.FileChangeType, uri: vscode.Uri): void {
    this.emitter.fire([{ type, uri }]);
  }

  private directoryChildren(directoryPath: string): Map<string, vscode.FileType> {
    const prefix = directoryPath.endsWith('/') ? directoryPath : `${directoryPath}/`;
    const result = new Map<string, vscode.FileType>();
    for (const path of this.files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash < 0) result.set(rest, vscode.FileType.File);
      else {
        const name = rest.slice(0, slash);
        if (!result.has(name)) result.set(name, vscode.FileType.Directory);
      }
    }
    return result;
  }

  stat(uri: vscode.Uri): vscode.FileStat {
    const file = this.files.get(uri.path);
    if (file) {
      return {
        type: vscode.FileType.File,
        ctime: file.ctime,
        mtime: file.mtime,
        size: file.data.byteLength,
      };
    }
    if (this.directoryChildren(uri.path).size) {
      return { type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 };
    }
    throw vscode.FileSystemError.FileNotFound(uri);
  }

  readDirectory(uri: vscode.Uri): [string, vscode.FileType][] {
    return [...this.directoryChildren(uri.path).entries()];
  }

  createDirectory(uri: vscode.Uri): void {
    const existing = this.files.get(uri.path);
    if (existing) throw vscode.FileSystemError.FileExists(uri);
  }

  readFile(uri: vscode.Uri): Uint8Array {
    const file = this.files.get(uri.path);
    if (!file) throw vscode.FileSystemError.FileNotFound(uri);
    return file.data;
  }

  writeFile(uri: vscode.Uri, content: Uint8Array, options: { create: boolean; overwrite: boolean }): void {
    const existing = this.files.get(uri.path);
    if (!existing && !options.create) throw vscode.FileSystemError.FileNotFound(uri);
    if (existing && options.create && !options.overwrite) throw vscode.FileSystemError.FileExists(uri);
    const now = Date.now();
    this.files.set(uri.path, {
      data: new Uint8Array(content),
      ctime: existing?.ctime ?? now,
      mtime: now,
    });
    this.fire(existing ? vscode.FileChangeType.Changed : vscode.FileChangeType.Created, uri);
  }

  delete(uri: vscode.Uri): void {
    if (!this.files.delete(uri.path)) throw vscode.FileSystemError.FileNotFound(uri);
    this.fire(vscode.FileChangeType.Deleted, uri);
  }

  rename(oldUri: vscode.Uri, newUri: vscode.Uri, options: { overwrite: boolean }): void {
    const file = this.files.get(oldUri.path);
    if (!file) throw vscode.FileSystemError.FileNotFound(oldUri);
    if (this.files.has(newUri.path) && !options.overwrite) {
      throw vscode.FileSystemError.FileExists(newUri);
    }
    this.files.set(newUri.path, file);
    this.files.delete(oldUri.path);
    this.fire(vscode.FileChangeType.Deleted, oldUri);
    this.fire(vscode.FileChangeType.Created, newUri);
  }

  has(path: string): boolean {
    return this.files.has(path);
  }

  getText(uri: vscode.Uri): string | undefined {
    const file = this.files.get(uri.path);
    if (!file) return undefined;
    return new TextDecoder().decode(file.data);
  }

  setText(uri: vscode.Uri, text: string): void {
    const data = new TextEncoder().encode(text);
    const existing = this.files.get(uri.path);
    this.writeFile(uri, data, { create: !existing, overwrite: true });
  }

  paths(): string[] {
    return [...this.files.keys()];
  }

  clear(): void {
    this.files.clear();
  }

  dispose(): void {
    this.emitter.dispose();
    this.files.clear();
  }
}

/**
 * 云端代码工作区：
 * - 通过虚拟文件系统 kuaioj:/<题号>/<语言>/Main.cpp 把站点代码放进 VS Code 原生编辑器；
 * - 不读写本地磁盘；保存只是写入内存；
 * - 保留会话内草稿，打开新题时优先使用站点“最近提交代码”，没有则给模板。
 */
export class CodeWorkspace implements vscode.Disposable {
  private readonly fs = new MemoryFileSystem();
  private readonly registration: vscode.Disposable;
  private readonly lastLanguage = new Map<string, Language>();
  private readonly latest = new Map<string, LatestCode>();

  constructor() {
    this.registration = vscode.workspace.registerFileSystemProvider(CODE_SCHEME, this.fs, {
      isCaseSensitive: true,
      isReadonly: false,
    });
  }

  dispose(): void {
    this.registration.dispose();
    this.fs.dispose();
  }

  private rememberLatest(problemCode: string, latest?: LatestCode): void {
    if (latest && isLanguage(latest.language) && latest.code) {
      this.latest.set(problemCode, latest);
    }
  }

  private languagesForProblem(problemCode: string): Language[] {
    const found: Language[] = [];
    for (const path of this.fs.paths()) {
      const parts = path.split('/').filter(Boolean);
      if (parts.length !== 3 || parts[0] !== problemCode) continue;
      const language = languageFromSlug(parts[1]);
      if (language && !found.includes(language)) found.push(language);
    }
    return found;
  }

  private ensureFile(problemCode: string, language: Language): void {
    const uri = codeUriFor(problemCode, language);
    if (this.fs.has(uri.path)) return;
    const latest = this.latest.get(problemCode);
    const content = latest && latest.language === language ? latest.code : codeTemplate(language);
    this.fs.setText(uri, content);
  }

  /**
   * 打开题目时准备代码文件并返回当前要编辑的语言。
   * 已有会话草稿时优先保留草稿；否则优先使用站点最近提交代码及其语言。
   */
  prepareProblem(problemCode: string, latest: LatestCode | undefined, preferred: Language | undefined): Language {
    this.rememberLatest(problemCode, latest);

    const existing = this.languagesForProblem(problemCode);
    if (existing.length) {
      const remembered = this.lastLanguage.get(problemCode);
      let language: Language | undefined;
      if (remembered && existing.includes(remembered)) language = remembered;
      else if (preferred && existing.includes(preferred)) language = preferred;
      else if (latest && isLanguage(latest.language) && existing.includes(latest.language)) language = latest.language;
      else language = existing[0];
      this.lastLanguage.set(problemCode, language);
      return language;
    }

    let language: Language;
    if (latest && isLanguage(latest.language) && latest.code) {
      language = latest.language;
      this.fs.setText(codeUriFor(problemCode, language), latest.code);
    } else {
      language = preferred ?? 'C++17';
      this.fs.setText(codeUriFor(problemCode, language), codeTemplate(language));
    }
    this.lastLanguage.set(problemCode, language);
    return language;
  }

  selectLanguage(problemCode: string, language: Language): void {
    this.ensureFile(problemCode, language);
    this.lastLanguage.set(problemCode, language);
  }

  getCurrentLanguage(problemCode: string): Language | undefined {
    return this.lastLanguage.get(problemCode);
  }

  getText(problemCode: string, language: Language): string | undefined {
    const uri = codeUriFor(problemCode, language);
    const open = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
    if (open) return open.getText();
    return this.fs.getText(uri);
  }

  findVisibleEditor(problemCode: string, language: Language): vscode.TextEditor | undefined {
    const uri = codeUriFor(problemCode, language);
    return vscode.window.visibleTextEditors.find((editor) => editor.document.uri.toString() === uri.toString());
  }

  /** 在原生编辑器中打开或聚焦题目代码（不写入本地磁盘）。 */
  async open(problemCode: string, language: Language): Promise<void> {
    this.ensureFile(problemCode, language);
    const uri = codeUriFor(problemCode, language);
    this.lastLanguage.set(problemCode, language);

    let document = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
    if (!document) document = await vscode.workspace.openTextDocument(uri);

    const wantedLanguageId = LANGUAGE_IDS[language];
    if (document.languageId !== wantedLanguageId) {
      try {
        document = await vscode.languages.setTextDocumentLanguage(document, wantedLanguageId);
      } catch {
        // 语言扩展未安装时保持默认纯文本。
      }
    }

    const sameEditor = vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.toString() === uri.toString(),
    );
    const anyCodeEditor = vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.scheme === CODE_SCHEME,
    );
    const column = sameEditor?.viewColumn ?? anyCodeEditor?.viewColumn ?? vscode.ViewColumn.Active;

    await vscode.window.showTextDocument(document, {
      viewColumn: column,
      preview: false,
      preserveFocus: false,
    });
  }

  /** 退出登录时关闭并清空酷爱OJ云代码页签，避免不同账号共用草稿。 */
  async reset(): Promise<void> {
    const documents = vscode.workspace.textDocuments.filter((doc) => doc.uri.scheme === CODE_SCHEME);
    for (const doc of documents) {
      if (doc.isDirty) {
        try {
          await doc.save();
        } catch {
          // 忽略保存失败，继续关闭。
        }
      }
    }

    // 关闭所有组里的酷爱OJ虚拟文档页签（包括当前不可见的标签页）。
    const tabs = vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter(
        (tab) =>
          tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === CODE_SCHEME,
      );
    if (tabs.length) {
      try {
        await vscode.window.tabGroups.close([...tabs], true);
      } catch {
        // 忽略关闭失败。
      }
    }

    this.lastLanguage.clear();
    this.latest.clear();
    this.fs.clear();
  }
}