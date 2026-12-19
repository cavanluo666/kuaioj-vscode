import * as vscode from 'vscode';
import { KuaiojController, normalizeServerUrl } from './host/controller';
import { OJViewProvider } from './views/ojViewProvider';
import { registerCppFileCommands } from './host/cppFiles';

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('酷爱OJ');
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  const serverUrl = normalizeServerUrl(vscode.workspace.getConfiguration('kuaioj').get<string>('serverUrl'));
  const extensionVersion = String(context.extension.packageJSON.version || '0.4.0');
  const view = new OJViewProvider(context.extensionUri, serverUrl, extensionVersion);

  context.subscriptions.push(
    output,
    statusBar,
    vscode.window.registerWebviewViewProvider(OJViewProvider.viewType, view, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );

  const controller = new KuaiojController(context, view, statusBar, output);
  context.subscriptions.push(controller);
  registerCppFileCommands(context);

  const ready = controller.initialize().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    output.appendLine(`[activate] initialize failed: ${message}`);
    void vscode.window.showErrorMessage(`酷爱OJ 初始化失败：${message}`);
  });

  const run = (task: () => unknown) => async () => {
    await ready;
    return task();
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('kuaioj.openPage', run(() => controller.openPage())),
    vscode.commands.registerCommand('kuaioj.openProblem', run(() => controller.openProblem())),
    vscode.commands.registerCommand('kuaioj.login', run(() => controller.login())),
    vscode.commands.registerCommand('kuaioj.logout', run(() => controller.logout())),
    vscode.commands.registerCommand('kuaioj.submit', run(() => controller.submitFromEditor())),
    vscode.commands.registerCommand('kuaioj.selectLanguage', run(() => controller.selectLanguage())),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('kuaioj.autoPoll') || event.affectsConfiguration('kuaioj.optimize')) {
        controller.refreshSettings();
      }
      if (event.affectsConfiguration('kuaioj.serverUrl')) {
        void vscode.window
          .showInformationMessage('修改酷爱OJ服务器地址后需要重新加载 VS Code 窗口才能生效。', '重新加载窗口')
          .then((choice) => {
            if (choice) void vscode.commands.executeCommand('workbench.action.reloadWindow');
          });
      }
    }),
  );
}

export function deactivate(): void {
  // 资源通过 context.subscriptions 释放。
}