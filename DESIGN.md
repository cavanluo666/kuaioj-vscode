> **最终实现说明（v0.6.0）**：题库、题面、评测结果、提交记录与关于都在 **VS Code 侧边栏** 中，以“题库 / 题面 / 结果 / 记录 / 关于”五个页签呈现；代码不在侧边栏里自绘编辑器，而是把站点代码写入系统临时目录中的真实文件并交给 **VS Code 原生编辑器**，因此可直接使用原生的编译、运行与调试，退出登录时清理临时目录；初始代码来自站点的“最近提交代码”。同时整合了原“新建 C++ 文件”插件的未保存/落盘新建 C++ 源文件与头文件命令。v0.1 设计稿中的侧边栏页签和接口调研仍可参考，具体布局与流程以本文档顶部说明及 [README.md](README.md) 为准。
>
> 实现取舍：活动栏视图直接承载页面，避免终端面板最大化时挤压题面；侧边栏宽度有限，因此题面/结果/记录/关于改为页签切换，代码编辑移到原生编辑器。
>
> 图标与官网：插件使用原创图标（云 + 代码括号 + AC 对勾），界面内站点标识使用 KUAIOJ 真实图标；插件“关于”页签与官网（https://vscode-kuai.246644.xyz/ ，源码在 `docs/`）同步展示作者、站点与各平台真实图标入口。源码同时托管在 GitHub 与 Gitee 镜像（https://gitee.com/cavanlch/kuaioj-vscode）。
>
> ---

# 酷爱 OJ VS Code 插件设计稿

版本：v0.1（设计阶段，尚未写实现代码）  
目标站点：https://kuaioj.com  
工作区：`/home/cavan/酷爱vscode插件`

## 1. 目标与范围

### v1 必须完成

1. **显示题面**：在 VS Code 侧边栏显示当前题目的题面、输入输出说明、样例、提示、限制、图片与公式。
2. **一键提交**：把当前编辑器里的代码提交到当前题目，自动识别语言，也允许手动切换。
3. **显示结果**：提交后自动低频查询评测状态，显示 AC / WA / TLE 等结果、耗时、内存、编译信息与评测详情。

### v1 不做

- 比赛、团队、模拟测试、远程题（Codeforces / AtCoder 等）的提交。
- 题单、榜单、讨论、代码收藏、提交历史列表。
- 后台自动同步、批量抓题、离线题库。
- 自动破解或自动完成滑动验证码。

## 2. 站点接口调研结论

以下结论来自站点公开前端脚本和极少量探测请求；实现前需要登录后再做一次小规模字段校准。

### 2.1 认证

- 登录：`POST /api/auth/login`
  - 请求体：`username`、`password`，被要求验证时附加 `captchaId`、`captchaX`、`captchaY`、`captchaPath`、`captchaDurationMs`。
  - 用测试账号直接请求会返回 `400 {"message":"请先完成滑动验证"}`。
  - **结论：插件必须提供内嵌的滑动验证登录界面，不能只做用户名密码表单。**
- 滑块验证码：`GET /api/auth/slider-captcha`
  - 返回：`id`、`background`（data URL）、`piece`（data URL）、`width`、`height`、`pieceSize`、`startX`、`startY`。
  - 当前实测尺寸为 300×150、拼图块 44。
- 刷新令牌：`POST /api/auth/refresh`，带 `Authorization: Bearer <token>`，返回新的 `token` 和可选的 `user`。
- 当前用户：`GET /api/auth/me`。
- 站点用 JWT，前端从 `exp` 判断过期时间，并在过期前刷新；普通业务接口统一带 `Authorization: Bearer <token>`。

### 2.2 题目

- 题目页面路由：`/problems/<题目编号>`（前端是 Vue SPA，不能直接抓 HTML 得到题面）。
- 接口返回题面所需数据，但题目接口要求登录；未登录访问 `GET /api/problems` 返回 401。
- **待校准**：登录后确认题面接口路径、编号格式、字段名、样例结构、图片 URL 是否需要鉴权。设计中用适配层隔离这些差异。

### 2.3 提交与评测

- 提交：`POST /api/submissions`
  - 请求体字段：`problemId`、`language`、`code`，可选 `optimize`、`contestId`、`mockTestId`、`mountToken`。
  - 返回里至少有 `id`，可能还有 `seq`（站内提交编号）。
- 结果：`GET /api/submissions/<id>`（也支持 `/api/submissions/seq/<seq>`）。
  - 进行中状态：`PENDING`、`JUDGING`。
  - 结果字段：`status`、`timeUsed`、`memoryUsed`、`compileMessage`、`judgeInfo`、`hideResult`、`seq` 等。
- 最近代码：`GET /api/submissions/latest-code?problemId=...`；v1 不依赖。
- 前端路由：`/submissions/<id或seq>`，可用于"在浏览器中打开"。
- 语言字段是字符串。站点前端出现 C++、C++14、C++17、Python3、Java 等显示名；**具体提交值需校准后用映射表固化**。

### 2.4 站点限制

- 首页响应头有 CSP `frame-ancestors 'self'`，所以 **不能在 VS Code webview 里用 iframe 嵌站点页面**，题面与登录界面必须自绘。
- 站点有 429 限流；接口可能返回中文 `message`，客户端要原样展示。

## 3. 总体架构

```
VS Code 编辑器
  ├─ 命令 / 快捷键 / 编辑器标题按钮 / 状态栏
  └─ 侧边栏 WebviewView（题面 | 结果）
             │  postMessage（仅业务数据，不传 token）
             ▼
Extension Host（Node / TypeScript）
  ├─ AuthService       登录、滑块验证、令牌刷新、SecretStorage
  ├─ ApiClient         统一 /api、鉴权、超时、限流、错误映射
  ├─ ProblemService    获取并规范化题面
  ├─ SubmissionService 提交去重、评测轮询
  ├─ KuaiojStore       工作区当前题目、语言偏好、短期缓存
  ├─ OJViewProvider    侧边栏题面/结果
  └─ LoginPanel        滑块验证登录
             │  HTTPS，仅必要请求
             ▼
        https://kuaioj.com/api
```

### 关键原则

- **所有网络请求和令牌都留在 Extension Host**；webview 只做展示，拿不到 token。
- **不自绘编辑器**：提交内容直接取 VS Code 当前文档缓冲区，保留用户自己的编辑体验。
- **不做 iframe 嵌入**：站点 CSP 不允许，且自动登录态、样式和交互不可控。
- **接口适配层**：题面、语言标识、状态值都先经过 `normalize`，站点字段变化只改适配层。

## 4. 功能设计

### 4.1 登录

入口：首次点击"登录酷爱OJ"、侧边栏未登录提示、或接口返回 401 时。

流程：

1. 在 webview 中打开登录页，只有"用户名 + 密码"两个输入框，密码不落盘。
2. 打开页面时请求一次 `/api/auth/slider-captcha`，显示背景图和拼图块。背景图与拼图块按接口返回的原始宽高比缩放。
3. 用户拖动拼图，插件记录：
   - 最终坐标：从显示坐标按 `width/背景显示宽度`、`height/背景显示高度` 换算回原图坐标；
   - 拖动路径与耗时：结构对齐站点前端的 `captchaPath` / `captchaDurationMs`。
4. 点击登录，发送 `/api/auth/login`。验证失败时显示服务端消息并**由用户点击刷新验证码后再试**，不自动连点。
5. 成功后：
   - access token 写入 VS Code `SecretStorage`（按站点 URL 分 key）；
   - 用户信息（id、uid、username、nickname、role、avatarExt）写入内存与 `globalState`；
   - 关闭登录页，刷新侧边栏与状态栏。
6. 登出：删除令牌与缓存用户，取消轮询，清空当前结果。

鉴权细节：

- 请求前解码 JWT 的 `exp`，距过期不足 60 秒时先刷新。
- 刷新使用 single-flight，同一时刻只发一个刷新请求；新版 token 写回 SecretStorage。
- 普通 GET 请求收到 401 时刷新一次后重试一次。
- **提交请求收到 401 时不自动重发**，提示重新登录后由用户再次点击提交，避免重复提交。
- 提供"在浏览器打开酷爱OJ"按钮作为登录态异常时的兜底入口。

安全约束：

- 用户名默认只留在内存；"记住用户名"可选，密码永不写入 settings、globalState、日志。
- 登录请求、验证码响应和令牌不打印到 Output Channel。
- 滑块数据不持久化，登录结束即释放。

### 4.2 显示题面

入口：

- 命令面板：`酷爱OJ: 打开题目`
- 侧边栏"打开题目"按钮
- 历史/最近题目 QuickPick（来自 workspaceState）

步骤：

1. 用户输入题号（例如 `A1000` 或站点使用的编号格式），或从最近题目中选择。
2. 对每个工作区保存"当前题目编号"；同一工作区切换文件不改变当前题目。
3. `ProblemService` 请求题面并通过适配层转换为统一 DTO。
4. 侧边栏切换到"题面"页，显示：
   - 标题、题号、难度/标签、时间限制、内存限制；
   - 题面正文、输入格式、输出格式、提示；
   - 样例：每组输入/输出独立卡片，带复制按钮；
   - 公式（KaTeX）、代码块（highlight.js）、表格、图片；
   - 题目来源与"在浏览器打开"链接。
5. 失败状态：未登录（给登录按钮）、题目不存在、网络失败（给重试按钮）、题面字段无法识别（给"在浏览器打开"+ 简短错误，不显示空白页）。
6. 手动刷新题面才重新请求；打开同一题在当前会话内直接使用内存缓存。

题面适配 DTO（示意）：

```ts
interface Problem {
  code: string;                 // 站内题号，如 A1000
  title: string;
  timeLimitMs?: number;
  memoryLimitKb?: number;
  difficulty?: string;
  tags?: string[];
  statement: string;            // 统一后的 Markdown
  input?: string;
  output?: string;
  samples: Array<{ input: string; output: string; note?: string }>;
  hint?: string;
  source?: string;
  url: string;
}
```

渲染策略：

- 优先走 Markdown 渲染，再用 DOMPurify 清洗 HTML；保留 KaTeX 输出所需的 MathML。
- 不直接把未清洗的服务端 HTML 注入 webview。
- 图片远程地址在 CSP 白名单内可直接加载；需要鉴权的图片由 Extension Host 拉取为 blob 后交给 webview，避免把 token 放进图片 URL。
- 外部链接通过 `vscode.env.openExternal` 打开，不在 webview 内跳转。

### 4.3 一键提交

入口（三处等价）：

1. 编辑器标题栏按钮（仅在支持的语言文件上显示）；
2. 状态栏当前题目区域的"提交"按钮；
3. 命令 `酷爱OJ: 提交当前代码`，快捷键 `Ctrl+Alt+Enter`（macOS 为 `Cmd+Alt+Enter`）。

流程：

1. 检查登录态、当前题目、活动编辑器。
2. 语言映射：
   - 读取活动文档的 `languageId` / 扩展名；
   - 查表得到站点的 `language` 值，例如 C++ 系文件默认 C++17（最终值以校准为准）；
   - 识别不了则弹 QuickPick 手动选；
   - 记住用户在该工作区对该语言的偏好。
3. 取 `editor.document.getText()` 作为 `code`（不需要先保存到磁盘）。
4. 防重复：
   - 提交按钮在请求进行中置灰；
   - 上一次提交仍为 `PENDING` / `JUDGING` 时禁止再次提交，或提示选择"继续等待 / 取消并重新提交"；
   - 同一文档版本 + 同一语言 + 同一题目的重复点击做 1 秒级去抖。
5. 发送 `POST /api/submissions`。成功后取 `id` / `seq`，清空旧结果，切换到"结果"页并开始轮询。
6. 超时或网络错误：
   - **不自动重发 POST**，因为服务端可能已经受理；
   - 显示"提交结果未知，请到网站确认"，给"在浏览器查看提交记录"链接。
7. 429：显示服务端消息，遵守 `Retry-After` 冷却，不排队自动重发。

不做"自动保存全部文件"，只取当前编辑器缓冲区，避免意外改动用户工作区。

### 4.4 显示结果

轮询策略（控制对站点的压力）：

| 阶段 | 间隔 | 说明 |
| --- | --- | --- |
| 提交成功后首次查询 | 1.0 秒 | 等待评测启动 |
| 第 2 次 | 1.5 秒 | |
| 第 3 次起 | 2.0 秒 | 固定间隔，不再加快 |
| 自动轮询上限 | 60 秒 | 到点仍为进行中则停止，显示"继续查询"按钮 |
| 手动继续 | 每次一次 GET | 用户点击才发，不后台续轮询 |

补充规则：

- 同一时刻最多一个查询请求在途，收到响应后再排下一次。
- 终态（非 PENDING / JUDGING）立即停止轮询。
- 新提交开始、登出、扩展停用、取消等待时中止旧轮询。
- 遇到 5xx / 断网：不做快速重试；显示错误后由用户点"继续查询"，或按 2s 后最多重试 1 次。
- 429：停止轮询，按 `Retry-After` 显示倒计时，用户可手动继续。

结果页内容：

- 结论徽标：AC / WA / TLE / MLE / RE / CE / OLE / PE / SE / UKE / UNK，未知状态原样显示。
- 进行中：进度动画 + 已等待秒数 + 取消按钮。
- 终态：耗时、内存、评测信息 `judgeInfo`、编译输出 `compileMessage`、隐藏结果提示。
- 若服务端返回逐测试点数据，按测试点表格显示；**没有返回就只显示服务端给出的信息，不编造测试点。**
- 显示提交编号 `#seq` 与"在浏览器打开提交"链接。

## 5. 界面布局

```
┌─ 酷爱OJ ────────────────────────┐
│ [题号 A1000 · 两数之和]  [⟳] [⋯] │
│ 登录: cavan            [退出]    │
├──────────────────────────────────┤
│  题面        │      结果         │   ← 两个页签
├──────────────────────────────────┤
│ 题目正文（Markdown + 公式 + 图）  │
│                                  │
│ 样例 #1                  [复制]  │
│ ┌ 输入 ──────────┐ ┌ 输出 ─────┐ │
│ │ ...            │ │ ...       │ │
│ └────────────────┘ └───────────┘ │
│                                  │
│ [刷新题面]       [提交当前代码]   │
└──────────────────────────────────┘
```

设计要点：

- 采用 **Activity Bar 容器 + WebviewView**，常驻侧边栏，不抢编辑器标签页。
- "题面 / 结果"两个页签，不新增第二个面板；提交成功后自动切到结果页。
- 空状态区分：未登录、未选择题、已登录未选题、加载失败。
- 状态栏：`酷爱OJ` / 当前题号 / 评测中旋转图标 / 最终结论；点击可聚焦侧边栏。
- 视觉沿用 VS Code 主题变量（`--vscode-*`），不硬编码黑白，自动适配浅色/深色/高对比主题。
- 窄侧边栏下样例卡片自动堆叠。

## 6. 状态与存储

| 数据 | 位置 | 说明 |
| --- | --- | --- |
| access token | `context.secrets`（按站点 URL 生成 key） | 唯一持久化的敏感数据 |
| 用户名、昵称、uid | `globalState` | 只用于显示，可随时从 `/auth/me` 恢复 |
| 每个工作区的当前题号、最近题目 | `workspaceState` | 不同项目互不干扰 |
| 语言偏好 | `workspaceState` | 记录用户选过的语言 |
| 题面缓存 | Extension Host 内存 | 仅当前会话，打开同题复用，手动刷新覆盖 |
| 当前提交与轮询定时器 | 内存 | 重启 VS Code 后不恢复轮询 |
| 密码、滑块验证码数据 | 不持久化 | 登录结束即丢弃 |

配置项（v1 保持最少）：

- `kuaioj.serverUrl`：默认 `https://kuaioj.com`；只允许 https，调试时可显式允许 localhost http。
- `kuaioj.autoPoll`：默认开启（1s→1.5s→2s，60 秒上限），关闭后只做一次查询并显示"继续查询"。

## 7. 网络请求与站点压力控制

明确约束，实现时按此验收：

1. **打开插件不预取任何数据**；只有用户打开题目、提交、点击刷新/继续查询时才发请求。
2. 题面每个题目只取一次，会话内缓存；不后台刷新、不批量拉取题面或图片。
3. 结果轮询只在"本插件刚提交且未出终态"时运行，间隔不低于 1 秒，稳定后 2 秒，最多 60 秒自动轮询。
4. 全局最多一个请求在途；轮询绝不重叠。
5. 提交 POST 不自动重试；超时按"结果未知"处理。
6. GET 只有在用户手动操作时才可能重试；5xx/断网最多延迟重试 1 次。
7. 429 一律停发，尊重 `Retry-After`，不循环重试。
8. 不扫接口、不拉全站列表、不下载无关脚本，不做任何压测。
9. 测试阶段只做必要的少量真实请求：一次登录、一次题面读取、一次低成本提交与结果查询即可；其余用本地 mock 载荷测试。

## 8. 安全设计

- Webview 使用严格 CSP：脚本 nonce、禁止远程脚本、`img-src` 只允许 data/blob 和酷爱 OJ 域名。
- 题面 HTML 先经 DOMPurify 清洗；链接只允许 http/https，并用系统浏览器打开。
- Token 不进入 webview；webview 发来的消息按类型白名单校验参数。
- 日志只记方法、路径、状态码、耗时；不记用户名密码、请求体、token、题面私有内容。
- 所有请求固定发往配置的酷爱 OJ 源，避免题面内容诱导 webview 向第三方发请求。
- 不执行题面中的脚本、iframe、事件属性。

## 9. 代码结构（计划）

```
package.json                    # 扩展清单、命令、菜单、快捷键、配置
esbuild.mjs                     # 构建 extension host 与 webview 脚本
src/
  extension.ts                  # 激活、注册命令、销毁资源
  shared/
    types.ts                    # Problem / Submission / 消息协议
    protocol.ts                 # webview 消息类型定义
  host/
    apiClient.ts                # fetch 封装、超时、401 刷新、错误映射
    authService.ts              # 登录、滑块验证、refresh、SecretStorage
    problemService.ts           # 题面获取、适配、缓存
    submissionService.ts        # 提交、结果映射、轮询调度
    stateStore.ts               # workspaceState / globalState
  views/
    ojViewProvider.ts           # 侧边栏题面 + 结果
    loginPanel.ts               # 滑块验证登录 webview
  webview/
    main.ts                     # 题面/结果页交互
    login.ts                    # 登录与滑块轨迹采集
    renderMarkdown.ts           # markdown-it + KaTeX + highlight.js + DOMPurify
    styles.css
test/
  apiClient.test.ts
  poller.test.ts
  problemAdapter.test.ts
  renderSanitize.test.ts
  fixtures/                     # 脱敏后的接口样本
```

技术选型：

- TypeScript，`esbuild` 打包；Webview 端保持原生 DOM/TS，不引入前端框架，减少体积。
- 运行环境要求 VS Code `^1.90`（Node 20，可直接用全局 `fetch`）。
- 单元测试用 Vitest；网络层用本地 mock server，不访问真实站点。
- 打包用 `@vscode/vsce`。

## 10. 实施步骤

1. **接口小样校准（只发必要请求）**
   - 用测试账号在登录页人工完成滑块，确认登录与 token 刷新生效；
   - 读取一个题目的详情 JSON，固化题面字段适配；
   - 选一道简单题提交一次固定代码，确认 `language` 取值与结果字段；
   - 样本脱敏后放入 `test/fixtures/`。
2. **骨架与登录**：扩展清单、命令、侧边栏空态、滑块登录、SecretStorage、刷新逻辑。
3. **题面**：题目切换、适配、Markdown/公式/样例渲染、错误态。
4. **提交与轮询**：语言映射、防重复提交、轮询调度、结果页、状态栏。
5. **打磨与验证**：单元测试、mock 端到端、真实账号少量验证、打包 `.vsix`。

## 11. 验收清单

- [ ] 用测试账号在插件内完成滑块登录，重启 VS Code 后登录态仍在。
- [ ] 访问令牌临近过期能自动刷新；刷新失败会提示重新登录。
- [ ] 输入/选择题号后题面完整显示，公式、代码块、图片、样例正常；窄侧边栏不溢出。
- [ ] 未登录、无当前题目、题面加载失败都有明确引导。
- [ ] 编辑器标题按钮、状态栏、快捷键都能触发提交。
- [ ] C++ 与 Python 文件能自动映射语言；识别失败可手动选。
- [ ] 连续点击提交只产生一次有效提交。
- [ ] 提交后 2 秒级频率内看到最终结果，含耗时、内存、编译信息与 judgeInfo。
- [ ] 60 秒未出结果时自动停止轮询，点击"继续查询"只发一次请求。
- [ ] 429 时停止请求并显示服务端消息；不会自动重试提交。
- [ ] 题面中的恶意 HTML/脚本不会执行，token 不出现在 webview 与日志中。
- [ ] 结束时没有遗留定时器和未结束的轮询。

## 12. 待确认的默认决策

以下按推荐方案设计，若无调整就照此实现：

- 以侧边栏活动视图承载题面和结果两个页签，结果不单独开编辑器页。
- 一键提交同时支持编辑器标题按钮、状态栏按钮、`Ctrl+Alt+Enter`。
- v1 只支持普通公开题，不接比赛/团队/远程题。
- 登录必须经过插件内滑动验证；不提供跳过验证码的自动化。
- 结果自动轮询上限 60 秒，之后手动"继续查询"。