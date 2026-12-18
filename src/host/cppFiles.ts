import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  CPP_TEMPLATE,
  cppFileNameError,
  defaultCppFileName,
  headerTemplate,
} from './cppTemplates';

const CPP_LANG = 'cpp';

/**
 * “文件 → 新建文件…”菜单：创建一个未保存、语言为 C++ 的新文档。
 * 之后按 Ctrl+S 时 VS Code 会自动建议 .cpp 后缀。
 */
async function newUntitled(isHeader: boolean): Promise<void> {
  const doc = await vscode.workspace.openTextDocument({
    language: CPP_LANG,
    content: isHeader ? headerTemplate('header') : CPP_TEMPLATE,
  });
  const editor = await vscode.window.showTextDocument(doc);

  if (!isHeader) {
    const text = doc.getText();
    const index = text.indexOf('std::cout');
    if (index >= 0) {
      const pos = doc.positionAt(index);
      editor.selection = new vscode.Selection(pos, pos);
      editor.revealRange(new vscode.Range(pos, pos));
    }
  }
}

/** 资源管理器右键时解析目标文件夹；没有可用文件夹则返回 undefined。 */
function resolveTargetDir(uri: vscode.Uri | undefined): string | undefined {
  if (uri?.fsPath) {
    try {
      if (fs.statSync(uri.fsPath).isDirectory()) return uri.fsPath;
      return path.dirname(uri.fsPath);
    } catch {
      return path.dirname(uri.fsPath);
    }
  }
  const folders = vscode.workspace.workspaceFolders;
  if (folders && folders.length > 0) return folders[0].uri.fsPath;
  return undefined;
}

/** 资源管理器右键或命令面板：在指定文件夹中直接创建 .cpp / .hpp 文件。 */
async function createFile(uri: vscode.Uri | undefined, isHeader: boolean): Promise<void> {
  const dir = resolveTargetDir(uri);
  if (!dir) {
    const pick = await vscode.window.showErrorMessage(
      '请先打开一个文件夹（文件 → 打开文件夹），再新建 C++ 文件。',
      '打开文件夹',
    );
    if (pick === '打开文件夹') {
      await vscode.commands.executeCommand('workbench.action.files.openFolder');
    }
    return;
  }

  const defaultName = defaultCppFileName(isHeader);
  const dot = defaultName.lastIndexOf('.');
  const name = await vscode.window.showInputBox({
    title: isHeader ? '新建 C++ 头文件' : '新建 C++ 源文件',
    prompt: `将在 ${dir} 中创建`,
    value: defaultName,
    valueSelection: [0, dot >= 0 ? dot : defaultName.length],
    validateInput: (value) => cppFileNameError(value, isHeader),
  });
  if (!name) return;

  const fileName = name.trim();
  const targetPath = path.join(dir, fileName);

  if (fs.existsSync(targetPath)) {
    const choice = await vscode.window.showWarningMessage(
      `文件已存在：${fileName}`,
      '打开它',
      '取消',
    );
    if (choice === '打开它') {
      const doc = await vscode.workspace.openTextDocument(targetPath);
      await vscode.window.showTextDocument(doc);
    }
    return;
  }

  const content = isHeader ? headerTemplate(path.basename(fileName)) : CPP_TEMPLATE;
  try {
    fs.writeFileSync(targetPath, content, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(`创建失败：${message}`);
    return;
  }

  const doc = await vscode.workspace.openTextDocument(targetPath);
  await vscode.window.showTextDocument(doc);
  vscode.window.setStatusBarMessage(`已创建 ${fileName}`, 3000);
}

export function registerCppFileCommands(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('kuaioj.newUntitledCpp', () => newUntitled(false)),
    vscode.commands.registerCommand('kuaioj.newUntitledHeader', () => newUntitled(true)),
    vscode.commands.registerCommand('kuaioj.createCppFile', (uri?: vscode.Uri) =>
      createFile(uri, false),
    ),
    vscode.commands.registerCommand('kuaioj.createCppHeader', (uri?: vscode.Uri) =>
      createFile(uri, true),
    ),
  );
}
