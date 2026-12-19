# 酷爱OJ for VS Code

在 VS Code 侧边栏里完成 **搜题库 → 看题面 → 写云端代码 → 提交评测 → 看结果与提交记录** 的刷题流程；代码编辑使用 VS Code 原生编辑器，云端代码会写入本地临时目录，方便直接编译、运行和调试，退出登录时清理。

本插件使用原创图标；界面中的站点标识使用 KUAIOJ 真实图标。插件内“关于”页签与[官网](https://vscode-kuai.246644.xyz/#about)同步展示作者、站点和平台入口，并使用各平台真实图标。项目使用 **GPLv3** 许可证，源码托管在 GitHub 和 Gitee。

- 站点：[kuaioj.com](https://kuaioj.com)
- VS Code Marketplace：[cavanluo.kuaioj-vscode](https://marketplace.visualstudio.com/items?itemName=cavanluo.kuaioj-vscode)
- 官网：[vscode-kuai.246644.xyz](https://vscode-kuai.246644.xyz/)
- GitHub 仓库：[cavanluo666/kuaioj-vscode](https://github.com/cavanluo666/kuaioj-vscode)
- Gitee 镜像：[cavanlch/kuaioj-vscode](https://gitee.com/cavanlch/kuaioj-vscode)
- 扩展 ID：`cavanluo.kuaioj-vscode`
- 最低 VS Code 版本：1.90

## 界面设计

- **题库与题面在侧边栏**：点击活动栏的“酷爱OJ”图标，直接在侧边栏打开“题库 / 题面 / 结果 / 记录 / 关于”五个页签。终端面板最大化时也不会挤压题库和题面。
- **代码在 VS Code 原生编辑器**：打开题目时，会把站点代码写入系统临时目录中的真实文件（例如 `/tmp/kuaioj-vscode-xxxx/A1000/cpp17/Main.cpp`）并在编辑器区域打开。语法高亮、查找、撤销、格式化以及 C++/Python 的编译、运行与调试都使用 VS Code 原生能力；不会读取工作区里的本地代码，退出登录时清理临时目录。
- **代码数据来自酷爱OJ**：打开题目时通过站点 `/api/submissions/latest-code` 读取最近一次提交的代码作为初始内容；没有最近提交时使用语言模板。

## 功能

### 1. 题库与搜索（侧边栏“题库”页签）

- 直接显示题库列表，每页 20 题。
- 按题目名称搜索（输入后自动搜索，也支持回车/搜索按钮），支持清空搜索。
- 显示题号、标题、难度、通过率和标签，匹配的关键词会高亮。
- 支持“加载更多”；点击题目后自动切到“题面”页签，并在编辑器区域打开对应云代码文档。
- 支持“按题号打开”直接输入类似 `A1000` 的题号。

### 2. 题面（侧边栏“题面”页签）

- 展示题目背景、描述、输入格式、输出格式、样例、说明与提示、来源、时间/内存限制。
- 支持 Markdown、KaTeX 公式、代码高亮、表格、图片和外链。
- 样例可一键复制。
- 题面图片加载失败时自动回退到宿主代理抓取（单张上限 5 MB，串行抓取并缓存）。
- 页签顶部有“打开代码”“语言：…”“提交代码”“刷新”按钮。

### 3. 原生编辑器中的云端代码

- 云代码文件标题形如 `Main.cpp` / `Main.py`，使用 VS Code 自带的 C++ / Python 语法高亮和编辑体验。
- 文件位于系统临时目录，`Ctrl+S` 保存到该临时文件，不会覆盖工作区里的本地代码。
- 打开新题时优先读取站点最近一次提交代码及其语言；没有则使用默认模板（C++14/17/23、Python3）。
- 切换语言会保留各语言在临时目录中的代码草稿，并打开对应语言的云代码文件。
- 因为是真实的本地临时文件，可以直接使用 VS Code 的编译、运行与调试：
  - C++：已安装 C/C++ 扩展时，使用 **Run C/C++ File** / **Debug C/C++ File**（本机需要 g++ / gdb）。
  - Python：需要 Python 扩展与 Python Debugger，或在终端使用 `python3 -m pdb`。
- 支持的操作：
  - 云代码编辑器标题栏的云上传图标：提交到酷爱OJ（只在酷爱OJ云代码文件中显示）。
  - 云代码编辑器右键菜单：提交到酷爱OJ / 选择提交语言。
  - 快捷键 `Ctrl+Alt+Enter`（macOS `Cmd+Alt+Enter`）：仅在云代码编辑器中生效。
  - 侧边栏题面页签的“打开代码”“语言：…”“提交代码”按钮。

### 4. 提交与评测（侧边栏“结果”页签）

- “提交代码”会读取当前题目云代码文件的最新缓冲区内容（包括未保存的编辑）。
- 是否开启 O2 优化可在题面页签的“语言”选择菜单中直接切换，按钮上会显示当前 O2 状态；默认开启，也会同步到设置 `kuaioj.optimize`。
- 自动低频查询结果：首次 1 秒、第二次 1.5 秒、之后每 2 秒；最多自动查询 60 秒。
- 支持 AC / PC / WA / TLE / MLE / OLE / ILE / RE / CE / CME / PRT / DLK / SE / UKE / UNK 等结果。
- 显示耗时、内存、编译信息、评测信息、测试点详情。
- 超时仍未出结果时停止自动查询，可点“继续查询”（每次只发一个请求）或“取消等待”。

#### 提交来源注释

- 每次提交时，只在发送给酷爱OJ的请求代码头部加入一条中文来源注释，写明通过酷爱OJ VS Code 插件提交，并附上官网页 `https://vscode-kuai.246644.xyz/`。注释不包含 IP、MAC 或任何网络信息。
- 这条注释不会写回 VS Code 编辑器、本地临时代码文件或代码草稿，IDE 中始终只看到原始代码。
- 再次读取站点 `latest-code` 时会自动剥离这条注释（包括旧版本带 IP/MAC 的注释）；再次提交前也会先剥离旧注释再加新注释，因此不会重复累加。
- 新格式来源注释末尾带零宽不可见标记（U+200B、U+200C、U+200D、U+2060）；剥离时以该标记识别，普通注释即使文字相似也不会被误删。旧版无标记的精确来源格式仅用于兼容清理历史提交。

### 5. 提交记录（侧边栏“记录”页签）

- 显示当前题目最近的提交：结果、语言、耗时、内存、用户和时间。
- 点击某条记录可以查看对应提交详情；如果记录还在评测中，会继续低频查询直到出结果。
- 提交成功后下一次打开“记录”页签会重新加载。

### 6. 关于（侧边栏“关于”页签）

- 展示作者 **蛋小蓝（lch）** 的头像与别名。
- 使用各平台真实图标提供个人网站、KUAIOJ、洛谷、哔哩哔哩和 GitHub 入口。
- 展示插件版本与官网入口。
- 相同信息也展示在官网的“关于作者与 KUAIOJ”区域。

### 7. 登录

- 插件内登录页带滑动验证码；按站点当前登录流程人工拖动拼图完成验证。
- 密码只用于本次登录请求，不保存。
- 访问令牌保存在 VS Code `SecretStorage`，到期前自动刷新。
- 登录失效时会关闭并清空云代码页签，回到未登录状态，避免不同账号共用草稿。

### 8. 新建 C++ 文件

- `文件 → 新建文件…` 菜单新增 **C++ 源文件 (.cpp)** 与 **C++ 头文件 (.hpp)**，创建未保存文档，`Ctrl+S` 时自动建议扩展名。
- 资源管理器右键文件夹，可执行 **新建 C++ 源文件（保存到文件夹）** / **新建 C++ 头文件（保存到文件夹）**，输入文件名后直接落盘。
- 源文件模板使用 `#include <iostream>` 的 Hello World，光标定位到 `std::cout` 所在行；头文件模板自动生成 `#ifndef / #define / #endif` 保护宏。
- 文件名检查：源文件要求 `.cpp / .cc / .cxx`，头文件要求 `.hpp / .h / .hh`，并且不允许路径分隔符；已存在同名文件时可选择“打开它”。

## 安装

### 从 Marketplace 安装

在 VS Code 扩展面板搜索 **酷爱OJ** 并点击安装，或在终端执行：

```bash
code --install-extension cavanluo.kuaioj-vscode
```

Marketplace 页面：<https://marketplace.visualstudio.com/items?itemName=cavanluo.kuaioj-vscode>

### 手动安装 VSIX

```bash
npm install
npm run package
code --install-extension kuaioj-vscode-0.6.2.vsix --force
```

也可以在 VS Code 扩展面板右上角菜单选择 **Install from VSIX...**，选中生成的 `.vsix` 文件。安装后重新加载 VS Code 窗口。

### 从源码运行

```bash
npm install
npm run build
```

用 VS Code 打开本目录，按 `F5` 启动 Extension Development Host（已提供 `.vscode/launch.json`）。

## 使用步骤

1. 点击活动栏的“酷爱OJ”图标，侧边栏打开“题库”页签。
2. 点击“登录”，输入酷爱OJ账号密码，拖动拼图完成滑动验证。
3. 在“题库”页签浏览或搜索题目名称；也可以点“按题号打开”输入 `A1000`。
4. 点击题目后，侧边栏切到“题面”页签，编辑器区域自动打开对应的云代码原生编辑器（内容来自站点最近提交或语言模板）。
5. 在原生编辑器中修改代码，点击侧边栏“提交代码”，或在云代码编辑器里按 `Ctrl+Alt+Enter`。
6. 侧边栏切到“结果”页签；可查看最终评测，也可切到“记录”页签查看历史提交。

## 配置

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `kuaioj.serverUrl` | `https://kuaioj.com` | 站点地址；只接受 https（localhost 调试可用 http）。修改后重新加载窗口生效。 |
| `kuaioj.autoPoll` | `true` | 提交后自动低频查询评测结果；关闭后只查询一次，之后靠“继续查询”。 |
| `kuaioj.optimize` | `true` | 提交时是否开启 O2 优化；也可以在题面页签的“语言”菜单里切换，关闭后提交参数 `optimize` 为 `false`。 |

## 对站点的请求控制

- 打开侧边栏不会预取全站数据；只有切到“题库”或登录后才加载第一页。
- 题库按页加载，每页 20 题；搜索有 380ms 防抖，清空或重复提交相同关键词不会重复发请求。
- 同一题在当前会话内缓存题面与已加载的题库页；只有手动“刷新”或重新搜索才重新请求。
- 所有 API 请求串行发送；同一时刻最多一个请求在途。
- 评测轮询间隔不低于 1 秒，自动查询上限 60 秒，到终态立即停止。
- 提交 `POST /api/submissions` 不自动重试；超时或断网时提示“提交结果未知”，请到网站确认。
- 429 时停止自动查询并显示服务端消息，不循环重试。
- 题面图片按需回退抓取，串行进行，缓存 30 张、单张上限 5 MB。

## 隐私与安全

- 密码不会写入设置、工作区状态、SecretStorage 或日志。
- 访问令牌只保存在 `SecretStorage`。
- 用户名、昵称、最近题目和语言偏好保存在 VS Code 状态中，仅用于显示和恢复。
- 令牌不传进 Webview；所有需要鉴权的请求都在扩展宿主机中完成。
- 题面 Markdown 渲染后用 DOMPurify 清洗，脚本、事件属性、iframe、javascript: 链接会被移除。
- 提交时附加的来源注释只包含插件名称与官网地址，不包含 IP、MAC 等网络信息；该注释不会写回编辑器，并且在再次读取云端代码时自动移除。
- 题面链接只允许 http/https，并用系统浏览器打开。

## 许可证

本项目采用 **GNU General Public License v3.0（GPLv3）**，SPDX 标识：`GPL-3.0-only`。完整条款见 [LICENSE](LICENSE)。

## 官网

官网地址：<https://vscode-kuai.246644.xyz/>，源码在 `docs/` 目录。

官网包含功能说明、界面预览、安装步骤，以及与插件“关于”页签同步的作者与 KUAIOJ 信息；个人网站、KUAIOJ、洛谷、哔哩哔哩和 GitHub 入口使用各平台真实图标。源码同时托管在 GitHub 与 Gitee。

## 已知边界

- 已接通题库（分页/名称搜索）、题面、云代码原生编辑器、提交、评测结果与提交记录。
- 站点外围模块（比赛、题单、团队、专栏、站内信、个人中心、排行榜等）尚未接入。
- 只展示站点返回的评测信息；站点不返回逐测试点详情时不会编造数据。
- 交互题或纯图片题如果没有 Markdown 题面，会给出“在浏览器中打开”的提示。
- 会话内草稿只保存在本地临时目录里；VS Code 重载或退出登录后会清理临时文件，重新从站点读取最近一次提交代码。

## 开发

```bash
npm run typecheck   # TypeScript 类型检查
npm test            # Vitest 单元测试
npm run build       # 生产构建
npm run watch       # 监听构建
npm run package     # 构建并生成 VSIX
```

目录：

```text
src/
  extension.ts                     扩展入口与命令注册
  host/
    apiClient.ts                   API 客户端（串行、限速、401 刷新）
    authService.ts                 登录、滑块验证、令牌刷新
    codeWorkspace.ts               云端代码临时文件与原生编辑器打开逻辑
    cppFiles.ts                    新建 C++ 源文件/头文件命令
    cppTemplates.ts                C++ 源文件/头文件模板与文件名校验
    controller.ts                  业务流程编排
    problemService.ts              题库列表、搜索、题面适配
    submissionService.ts           提交、评测结果、提交记录、最近代码
    poller.ts                      评测轮询
  shared/                          共享类型、语言映射
  views/
    ojViewProvider.ts              侧边栏视图（题库/题面/结果/记录/关于）
    loginPanel.ts                  滑块登录面板
  webview/
    main.ts                        侧边栏页面脚本
    login.ts                       登录滑块脚本
    markdown.ts                    Markdown + KaTeX + DOMPurify 渲染
media/                             样式、原创插件图标与 KUAIOJ 站点标识
docs/                              官网静态站点（GitHub Pages）
test/                              单元测试
DESIGN.md                          设计稿
```