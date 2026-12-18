import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Language, LatestCode } from '../shared/types';
import { isLanguage } from '../shared/languages';

export const CLOUD_EDITOR_CONTEXT = 'kuaioj.cloudEditor';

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

/** 题号会进入本地路径，编码后避免路径分隔符与 . / .. 等特殊名称。 */
function encodeProblemSegment(code: string): string {
  return encodeURIComponent(code).replace(/[!'()*.]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

function decodeProblemSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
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

export interface ParsedCodeUri {
  code: string;
  language: Language;
}

/**
 * 云端代码工作区：
 * - 把站点代码写入系统临时目录中的真实文件，例如 /tmp/kuaioj-vscode-xxxx/A1000/cpp17/Main.cpp；
 * - 因为文件是真实本地文件，VS Code 自带的 C/C++ 编译、运行、断点调试可以直接使用；
 * - 不读取工作区里的本地代码；退出登录时关闭页签并清理临时目录。
 */
export class CodeWorkspace implements vscode.Disposable {
  private readonly root: string;
  private readonly lastLanguage = new Map<string, Language>();
  private readonly latest = new Map<string, LatestCode>();
  private readonly contextSubscription: vscode.Disposable;

  constructor() {
    this.root = fs.mkdtempSync(path.join(os.tmpdir(), 'kuaioj-vscode-'));
    this.contextSubscription = vscode.window.onDidChangeActiveTextEditor(() => this.updateContext());
    this.updateContext();
  }

  private updateContext(): void {
    const editor = vscode.window.activeTextEditor;
    const active = !!editor && this.isCodeUri(editor.document.uri);
    void vscode.commands.executeCommand('setContext', CLOUD_EDITOR_CONTEXT, active);
  }

  codeUriFor(problemCode: string, language: Language): vscode.Uri {
    return vscode.Uri.file(this.filePath(problemCode, language));
  }

  private filePath(problemCode: string, language: Language): string {
    return path.join(
      this.root,
      encodeProblemSegment(problemCode),
      LANGUAGE_SLUGS[language],
      LANGUAGE_FILES[language],
    );
  }

  parseCodeUri(uri: vscode.Uri): ParsedCodeUri | undefined {
    if (uri.scheme !== 'file') return undefined;
    const relative = path.relative(this.root, uri.fsPath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
    const parts = relative.split(path.sep);
    if (parts.length !== 3) return undefined;
    const code = decodeProblemSegment(parts[0]);
    if (!code) return undefined;
    const language = languageFromSlug(parts[1]);
    if (!language) return undefined;
    if (parts[2] !== LANGUAGE_FILES[language]) return undefined;
    return { code, language };
  }

  isCodeUri(uri: vscode.Uri): boolean {
    return this.parseCodeUri(uri) !== undefined;
  }

  private rememberLatest(problemCode: string, latest?: LatestCode): void {
    if (latest && isLanguage(latest.language) && latest.code) {
      this.latest.set(problemCode, latest);
    }
  }

  private languagesForProblem(problemCode: string): Language[] {
    const found: Language[] = [];
    for (const language of Object.keys(LANGUAGE_SLUGS) as Language[]) {
      if (fs.existsSync(this.filePath(problemCode, language))) found.push(language);
    }
    return found;
  }

  private ensureFile(problemCode: string, language: Language): void {
    const file = this.filePath(problemCode, language);
    if (fs.existsSync(file)) return;
    const latest = this.latest.get(problemCode);
    const content = latest && latest.language === language ? latest.code : codeTemplate(language);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, 'utf8');
  }

  /**
   * 打开题目时准备代码文件并返回当前要编辑的语言。
   * 已有临时草稿时优先保留草稿；否则优先使用站点最近提交代码及其语言。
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
    } else {
      language = preferred ?? 'C++17';
    }
    this.ensureFile(problemCode, language);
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
    const uri = this.codeUriFor(problemCode, language);
    const open = vscode.workspace.textDocuments.find((doc) => doc.uri.fsPath === uri.fsPath);
    if (open) return open.getText();
    try {
      return fs.readFileSync(uri.fsPath, 'utf8');
    } catch {
      return undefined;
    }
  }

  findVisibleEditor(problemCode: string, language: Language): vscode.TextEditor | undefined {
    const uri = this.codeUriFor(problemCode, language);
    return vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.fsPath === uri.fsPath,
    );
  }

  /** 在原生编辑器中打开或聚焦题目代码（真实本地临时文件，可编译与调试）。 */
  async open(problemCode: string, language: Language): Promise<void> {
    this.ensureFile(problemCode, language);
    const uri = this.codeUriFor(problemCode, language);
    this.lastLanguage.set(problemCode, language);

    let document = vscode.workspace.textDocuments.find((doc) => doc.uri.fsPath === uri.fsPath);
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
      (editor) => editor.document.uri.fsPath === uri.fsPath,
    );
    const anyCodeEditor = vscode.window.visibleTextEditors.find((editor) =>
      this.isCodeUri(editor.document.uri),
    );
    const column = sameEditor?.viewColumn ?? anyCodeEditor?.viewColumn ?? vscode.ViewColumn.Active;

    await vscode.window.showTextDocument(document, {
      viewColumn: column,
      preview: false,
      preserveFocus: false,
    });
    this.updateContext();
  }

  /** 退出登录时关闭并清理酷爱OJ临时代码文件，避免不同账号共用草稿。 */
  async reset(): Promise<void> {
    const documents = vscode.workspace.textDocuments.filter((doc) => this.isCodeUri(doc.uri));
    for (const doc of documents) {
      if (doc.isDirty) {
        try {
          await doc.save();
        } catch {
          // 忽略保存失败，继续关闭。
        }
      }
    }

    // 关闭所有组里的酷爱OJ代码页签（包括当前不可见的标签页）。
    const tabs = vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter(
        (tab) =>
          tab.input instanceof vscode.TabInputText && this.isCodeUri(tab.input.uri),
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
    try {
      fs.rmSync(this.root, { recursive: true, force: true });
    } catch {
      // 清理失败时忽略，下一次打开题目会重新创建临时文件。
    }
    this.updateContext();
  }

  dispose(): void {
    this.contextSubscription.dispose();
    void vscode.commands.executeCommand('setContext', CLOUD_EDITOR_CONTEXT, false);
    try {
      fs.rmSync(this.root, { recursive: true, force: true });
    } catch {
      // 忽略临时目录清理失败。
    }
  }
}
