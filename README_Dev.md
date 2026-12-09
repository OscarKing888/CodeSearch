[中文](https://github.com/OscarKing888/CodeSearch/blob/main/README_Dev.md) | [English](https://github.com/OscarKing888/CodeSearch/blob/main/README_Dev_en.md)

用户向说明见 https://github.com/OscarKing888/CodeSearch/blob/main/README.md（中文）与 https://github.com/OscarKing888/CodeSearch/blob/main/README_en.md（English）。

## Development

### Windows

```bat
install.bat   REM 安装依赖（含 better-sqlite3 原生编译）
build.bat     REM 编译、测试并打包 .vsix
```

### macOS / Linux

```bash
chmod +x install.sh build.sh install-extension.sh bump-version.sh
./install.sh
./build.sh
./install-extension.sh
```

Version bump (same as `bump-version.bat`):

```bash
./bump-version.sh 0.2.1 --notes "Fix Electron ABI 146 native packaging."
```

`scripts/bump-version.js` 只校验并修改 `package.json`、`package-lock.json` 和 `CHANGELOG.md`；
`bump-version.sh` / `.bat` 随后直接用 Git 命令仅提交这三个文件（提交信息
`chore: bump version to X.Y.Z`，其他已暂存文件不会包含在提交中），在版本提交上创建附注 Tag
`vX.Y.Z`（信息为 `Release X.Y.Z`），再用 `git push --atomic origin main vX.Y.Z` 一起推送 `main`
和 Tag（两者要么都成功，要么远端都不变）。推送要求当前 checkout 在 `main`，否则在修改文件前
停止。三个版本文件已有未提交修改时，脚本会在写入前停止；Git 提交失败时保留版本修改，修复 Git
错误后可手动仅提交这三个文件。已有同名 Tag 且版本文件一致时重复执行不会新增提交或移动 Tag，
只补推送；Tag 冲突时在修改文件前停止。打 Tag 失败时保留版本提交，修复后重跑同一版本即可补建
Tag。推送失败（如远端 `main` 有新提交）保留本地提交和 Tag，把 `origin/main` 合入 `main` 后重跑
同一版本即可推送。
加 `--no-tag` 提交并推送 `main` 不打 Tag；`--no-push` 只在本地提交和打 Tag；`--no-commit` 仅修改
文件，跳过提交、Tag 和推送（也适用于没有 Git 的源码副本）。直接运行 `node scripts/bump-version.js`
或 `npm run version:bump` 只支持 `--no-commit`。推送 Tag 会触发 Release workflow；脚本本身不 build。
回归检查：`node test/bumpVersion.test.js`。

### CI 依赖下载重试

Release 的测试、Electron/Node 原生构建及打包 job 通过
`.github/actions/install-dependencies` 执行 `npm ci`。预编译包、Node 头文件或 registry 的偶发
下载失败会重试，最多三次，分别等待 5 秒、10 秒。仍使用 lockfile 并执行依赖安装脚本；连续
失败会保留最后一次退出码并终止 job，不跳过原生构建。回归检查：`node test/ciInstall.test.js`。

`npm ci` 之后 node-gyp 还会再下载头文件且自身不重试（Node 24 固定的 24.18.1 头文件不会被
`npm ci` 预先缓存）。因此测试与 Node 原生 job 先用
`node scripts/ci-retry.js -- node scripts/rebuild-node.js --prefetch-headers` 只下载头文件
（同样 5/10 秒、三次），随后编译和测试离线复用缓存、不重试，避免掩盖编译或测试失败；Electron job
的 `rebuild-electron.js all` 需要下载四套 Electron 头文件，整步失败时由 `ci-retry.js` 重试。
`ci-retry.js` 的 `--` 可省略，以兼容 Windows PowerShell 丢弃 `--` 的情况。所有 Release job 设置
`timeout-minutes: 30`（正常 1–4 分钟），避免无超时的下载卡住 runner 6 小时。回归检查：
`node test/ciRetry.test.js`。本地模拟检查不能代替各平台 runner 的实际下载、编译及原生加载验证。

### 手动命令

```bash
npm install
npm run build
npm run rebuild:node   # CLI / MCP need system Node ABI for better-sqlite3
# Press F5 in VS Code with launch.json
```

### MCP (AI Agent)

Read-only stdio MCP server over existing Ace Code Search SQLite indexes:

```bash
npm run build
npm run rebuild:node
npm run mcp -- --db /path/to/index.db
# strict registry plus an explicit client workspace scope
npm run mcp -- --registry /path/to/registry.json --workspace-root /path/to/workspace
# tolerant auto-discovery of VS Code/Cursor globalStorage registries
npm run mcp
# opt in only when cross-workspace access is intentional
npm run mcp -- --all-indexes
```

#### MCP 工具

| 工具 | 用途 |
| --- | --- |
| `list_indexes` | 列出索引、根目录、token 数、完整状态、占用空间及最近访问时间 `lastAccessedAt`（Unix 毫秒，未知为 `null`） |
| `search_code` | 全文搜索，支持索引选择、大小写、短语、模糊、松散匹配及查询过滤器 |
| `read_indexed_file` | 按行范围读取索引中的文件快照 |
| `find_header_source` | 使用索引查找 C/C++ 头文件/源文件配对 |
| `search_class_hierarchy` | 返回指定类的子类继承 DAG 与代码位置 |

`search_code` 主要参数：`caseSensitive`、`phraseSearch`、`regex`、`fuzzy`、`loose` + `looseGap`、`contextLines`、`maxResults`。`regex: true` 使用逐行 ECMAScript 正则；查询末尾连续的路径/时间过滤器仍有效，但 Phrase/Fuzzy/Loose 被忽略。查询语法支持 `ext:`、`file:`、`dir:`、`age:`、`+/-` 内容过滤及通配符。无独立严格 `wholeWord` 参数；含连字符等标点的名称可按 tokenizer 拆词搜索（如 `better sqlite3` 搜 `better-sqlite3`）。

`search_class_hierarchy` 大小写敏感；限定名唯一定位，同名短类名返回候选。`maxNodes` 为 1–5000 或 `"all"`，省略时读用户设置 `codeSearch.mcpClassHierarchyDefaultMaxNodes`（默认 20，0 表示全部）。MCP 只读，不写数据库或 registry；Primary/Secondary 与 writer lease 为编辑器侧操作。

#### 索引发现与只读保证

- 无参数启动时容错发现 VS Code/Cursor registry；损坏来源出现在 `list_indexes.warnings`
- 默认只暴露 MCP client roots 完全包含的索引；声明 roots 后空/无效 roots 清空作用域，不回退 cwd
- 显式 `--registry` 或 `--db`；多索引可见时必须传 `indexId`；跨工作区需 `--all-indexes`
- 结果来自**索引快照**；构建状态非 `complete` 时返回 `partialIndex: true`

#### Agent 集成与用户状态

命令 **Ace Code Search: Install Agent Integration (Project Guidance + User MCP)**（工具栏文档图标）写入：

- 项目 Skill：`.agents/skills/ace-code-search-mcp/SKILL.md`
- 用户启动器：`~/.ace-code-search/mcp-launcher.cjs`
- Codex / Cursor 配置：`~/.codex/config.toml`、`~/.cursor/mcp.json`
- 支持的 VS Code 通过 `ace-code-search.mcp-servers` 动态发现

Skill 仅提供用法；**未注册 MCP Server 时不会出现工具**。Codex/Cursor 需 PATH 中有可启动 launcher 的 `node`，launcher 会从 `ACE_CODE_SEARCH_NODE`、Cursor helper、版本化 PATH 命令和 macOS Homebrew 安装中选择与 VSIX 内置 Node 20/22/24 绑定匹配的 runtime；VS Code Provider 使用编辑器运行时。项目指导只保留在 `.agents`，普通安装不创建 `.codex`、`.github`、`.cursor`、`.claude` 项目文件。

搜索面板状态栏：灰色 **Waiting**、绿色 **Ready**、黄色显示脱敏动作摘要（如 `正在搜索 “xxx”`）。多 IDE 进程按工作区聚合显示，各 stdio 会话独立。Skill 建议有索引时优先 MCP，无索引/不完整/未入库时回退 `rg`/读文件。

Tools: `list_indexes`, `search_code`, `read_indexed_file`, `find_header_source`, `search_class_hierarchy`.
Results come from the **index snapshot**, not a live filesystem walk. Automatic discovery tolerates broken registries/databases and reports them through `list_indexes.warnings`; explicit `--db` and `--registry` sources remain strict. A missing legacy build-state marker is `unknown`, and every state other than `complete` returns `partialIndex: true`.

`search_class_hierarchy` resolves a case-sensitive qualified class name, or a unique short name, then returns its descendant graph as a flat DAG with indexed and mapped declaration locations. Ambiguous short names return structured candidates. Current cache declarations are reused; pending files are parsed through the shared two-worker parser with an event-loop fallback and are never persisted by MCP. `maxNodes` is 1–5000 or `"all"`; omission reads `~/.ace-code-search/settings.json`, which the application-scoped `codeSearch.mcpClassHierarchyDefaultMaxNodes` setting synchronizes for all clients (default 20, 0 means all). The settings file is not exposed as an MCP tool or result.

Default discovery is scoped to MCP client workspace roots, then explicit repeated `--workspace-root` arguments, then cwd. Every mapped index output root must be contained by a client root, so a parent index or mixed unrelated roots fail closed. Direct `--db` explicitly authorizes that database; `--all-indexes` explicitly opts into cross-workspace registry access. When multiple indexes remain visible, tools require `indexId`.

Codex/Cursor launchers and direct CLI/MCP runs use the system-Node binaries under `native-node/`. The VS Code MCP definition provider launches `process.execPath` with `ELECTRON_RUN_AS_NODE=1`, so a local Electron extension host selects the matching `native/` ABI; remote system-Node extension hosts select `native-node/`. Both paths resolve the installed extension root before loading `better-sqlite3`.

Workspace Primary/Secondary selection, `workspaceIndexBindingV2`, shared-index creation, and `<index.db>.writer.lock` are intentionally excluded from MCP: they mutate editor state or writer ownership. MCP still discovers per-editor registries (including shared/manual DB paths after an IDE registers them), supports explicit `--db`, opens databases read-only, and never acquires the writer lease.

#### Agent integration installation（实现细节）

安装行为见上文 **Agent 集成与用户状态**。实现要点：

- Launcher 每次启动发现最新已安装扩展，配置不绑定版本路径；无 resolver 的旧扩展仍可按原方式直启
- Launcher 切换 Node 时只转发脚本及其参数（不把旧 Node 可执行文件误当脚本）；新版 `dist/mcp.js` 也执行同一检查，使旧 launcher 在扩展升级后可直接恢复
- 托管文件用 owner/kind/content-hash marker；用户修改或无效 marker 保留并警告
- 可验证的 legacy 项目 `.codex`、`.cursor/skills`、`.cursor/rules`、`.claude/skills`、`.github/instructions` 会迁移/清理
- `resources/skills/ace-code-search-mcp/SKILL.md` 必须与 `.agents/skills/ace-code-search-mcp/SKILL.md` 字节一致
- `codeSearch.installVscodeCopilotInstruction` 仅为 canonical installer 别名

#### MCP runtime status

`src/mcpStatus.ts` defines the shared runtime record and editor monitor. Each stdio process writes a private atomic record under `~/.ace-code-search/status/`, refreshes its heartbeat every 2 seconds, and removes its own record on graceful shutdown. Tool wrappers store only sanitized summaries: search/class text is control-character-cleaned and truncated, file tools expose only the basename and line range, and index/database paths are never recorded.

The extension polls every 500 ms, filters sessions to overlapping workspace roots, treats heartbeats older than 6 seconds as unavailable, and deletes session files older than 60 seconds. Active or just-completed requests remain yellow for at least 2 seconds; concurrent sessions show the newest request plus a count. This cross-process aggregation is display-only: each launched stdio server retains an independent `McpIndexSession`, roots refresh generation, and response transport. Status persistence is best-effort, logs only to MCP stderr, and must never delay/fail tool responses or write to MCP stdout. Coverage: `test/mcpStatus.test.ts` and the multi-session assertions in `test/mcpTools.test.ts`.

#### MCP client workspace roots

`src/mcp/clientRoots.ts` bypasses the SDK's strict `file://` result schema for `roots/list` so Cursor versions that return an absolute Windows path in `Root.uri` remain compatible. Standard file URIs and platform-absolute raw paths are normalized per MCP process; relative and non-file values are rejected. A client that advertises roots has an authoritative scope: empty/invalid roots or a failed roots request clear the session to zero indexes rather than falling back to cwd. Clients without roots capability retain the documented `--workspace-root` / cwd compatibility fallback. `notifications/roots/list_changed` refreshes only that process, so simultaneous VS Code/Cursor windows cannot overwrite one another's scopes. Coverage: `test/mcpTools.test.ts`.

Cursor's shared MCP process may publish an initializing durable snapshot before it has requested `tools/list`, which leaves a connected user server visible with zero tools. `src/mcp/serverLifecycle.ts` sends `notifications/tools/list_changed` once the client sends `notifications/initialized`; this prompts a fresh snapshot while preserving the same five tool schemas and independent stdio session.

For local packaging, Cursor may resolve the user MCP `node` command to `Cursor/.../resources/helpers/node` rather than the system Node used by the build terminal. `build.bat` and `build.sh` therefore run `scripts/rebuild-node.js --all-detected`: it follows the installed Cursor CLI to that helper, stages every distinct detected Node 20/22/24 ABI under `native-node/`, and rebuilds the current system Node last so tests still load correctly. CI release packaging continues to merge the complete ABI 115/127/137 matrix on every supported platform, and VSIX validation requires both `scripts/mcp-node-resolver.js` and `scripts/native-matrix.js` so a package cannot advertise runtime fallback without shipping it.

#### Prefer-indexed-search guidance

- Canonical shared project Skill: installed under `.agents/skills` by the toolbar command above.
- Optional Cursor personal User Rule text: `resources/rules/cursor-user-rule.txt` via **Copy Cursor User Rule (Personal)**.

The guidance prefers indexed MCP tools for code discovery, but requires `rg`/filesystem/direct-read fallback when no matching index exists, `partialIndex` affects completeness, content may be stale, or files are excluded/unindexed. It never treats indexed snapshots as unsaved content.

`vscode:prepublish` only runs the normal `npm run build` (esbuild). Cross-platform Electron and Node native binaries are produced by the rebuild scripts and Release GitHub Actions workflow, not by `vscode:prepublish`. `npm run test:native` builds the runtime entries and runs the native matrix/VSIX/CLI smoke tests.

## Release

推送 `v*` 标签后，GitHub Actions 会自动完成跨平台原生模块编译、打包 `.vsix`、创建 GitHub Release，并发布到 VS Code Marketplace。

Linux Electron 构建保留 Ubuntu 22.04 运行库基线，并明确使用 Clang 15；GCC 11 无法解析 Electron 43 V8 头文件中的 deprecated/visibility 属性组合。本地 Linux 源码构建可安装 `clang-15` 后执行 `CC=clang-15 CXX=clang++-15 node scripts/rebuild-electron.js all`。编译器覆盖只作用于 Electron CI，Node-native 保持原工具链；测试和打包任务固定为 `ubuntu-24.04`。工具链修改必须经过实际 Linux Electron 构建验证，不能只依赖 macOS 构建。

Node 24 的原生构建仅固定**编译头文件**为 24.18.1（`scripts/native-matrix.js` → `scripts/rebuild-node.js`），运行时仍使用当前 Node 24，产物仍为 ABI 137。24.19 起的 `ObjectWrap` 头文件存在垃圾回收清理钩子回归，可能让 CLI/MCP 在运行中直接崩溃，详见 [Node #65446](https://github.com/nodejs/node/issues/65446)。本地执行 `npm run rebuild:node` / `npm run rebuild:node:detected` 即可重新生成绑定；不需要降级 Node 或更换数据库。`npm run test:native` 增加了由分配压力触发的 Statement GC 子进程测试；发布矩阵在每个平台、Node 20/22/24 产物上传前运行同一测试。Windows/Linux/Intel macOS 仍需实际 CI 验证；取消头文件固定前须验证新旧 Node 24 消费端。

### 一次性准备

下面是从 0 开始配置 VS Code Marketplace 发布权限的 SOP。只需要做一次；之后发版由 GitHub Actions 读取 `VSCE_PAT` 自动发布。

#### 0. 准备账号与权限

1. 使用同一个 Microsoft 账号登录：
   - Visual Studio Marketplace: <https://marketplace.visualstudio.com/manage>
   - Azure DevOps: <https://dev.azure.com/>
2. 如果浏览器里同时登录了多个 Microsoft/Azure 账号，建议用无痕窗口重新登录，避免 Marketplace 和 Azure DevOps 使用不同身份。
3. PAT 属于创建它的用户账号。后续该账号必须对目标 Marketplace Publisher 有发布权限，否则 token 本身正确也会发布失败。
4. 注意：VS Code 官方文档提示 Azure DevOps global PAT 会在 2026-12-01 退役；当前仍按 PAT 配置，后续需要迁移到 Microsoft Entra ID/托管身份发布方案。

#### 1. 创建 Azure DevOps 组织（如果还没有）

1. 打开 <https://dev.azure.com/>。
2. 如果提示创建组织，按向导创建一个 Azure DevOps Organization。
3. Organization 名称不需要和 Marketplace Publisher ID 一样；PAT 只需要能访问 Marketplace scope。
4. 创建完成后进入组织首页，地址通常是：

```text
https://dev.azure.com/<Your_Organization>
```

#### 2. 创建 PAT

1. 进入 Azure DevOps 组织首页后，优先直接打开 PAT 页面：

```text
https://dev.azure.com/<Your_Organization>/_usersSettings/tokens
```

2. 也可以从页面右上角进入：在蓝色顶栏点击 **User settings** 用户设置图标（通常是“人像 + 齿轮/设置”的图标，在问号帮助图标右侧、账号名或圆形头像左侧），然后选择 **Personal access tokens**。
3. 注意不要点击最右侧圆形头像或账号名弹层；那个菜单通常只显示 Microsoft 账号、切换目录、切换账号和注销。如果只看到这些选项，说明点到的是账号菜单，关闭弹层后改点它左侧的 **User settings** 图标，或者直接使用上面的 URL。
4. 点击 **+ New Token**。
5. 按以下字段填写：
   - **Name**: `ace-code-search-marketplace-publish`。
   - **Organization**: 选 **All accessible organizations**。
   - **Expiration**: 建议 90 天、180 天或团队约定的轮换周期；不要选无期限。
   - **Scopes**: 只勾选 **Marketplace → Manage**。
6. 如果看不到 Marketplace scope：
   - 点击 scope 面板底部的 **Show all scopes**。
   - 确认当前账号已进入 Marketplace Publishing Portal，并且拥有 Publisher 权限。
   - 如果公司 Azure DevOps 有 PAT policy，联系组织管理员允许创建对应 scope 的 PAT。
7. 点击 **Create**。
8. 立即复制生成的 token。PAT 只显示一次，关闭页面后无法再次查看。

#### 3. 创建或确认 Marketplace Publisher

1. 打开 [Visual Studio Marketplace Publishing Portal](https://marketplace.visualstudio.com/manage)。
2. 使用创建 PAT 的同一个 Microsoft 账号登录。
3. 如果还没有 Publisher，点击 **+ Create a publisher**。
4. 填写 Publisher 信息：
   - **ID**: 发布用的 Publisher ID；创建后不能修改。它必须和 `package.json` 的 `publisher` 完全一致。
   - **Name**: 面向用户显示的名称。
5. 本项目当前配置为：

```json
"publisher": "OscarKing888"
```

6. 如果 Portal 里实际 Publisher ID 不同，优先修改 `package.json`，并确认 Marketplace 上没有同名冲突。
7. 本地可用 `vsce login` 验证 PAT 和 Publisher 是否匹配：

```bash
npx vsce login OscarKing888
```

8. 粘贴 PAT 后，如果提示 token verification succeeded，说明 Publisher 与 PAT 权限匹配。

#### 4. 写入 GitHub Actions Secret

1. 打开 GitHub 仓库页面。
2. 进入 **Settings → Secrets and variables → Actions**。
3. 点击 **New repository secret**。
4. 填写：
   - **Name**: `VSCE_PAT`
   - **Secret**: 粘贴刚创建的 PAT
5. 保存后不要把 PAT 写入代码、日志、Issue、PR 或本地文档。

#### 5. 验证发布权限

1. 在 GitHub 打开 **Actions → Release → Run workflow**。
2. 首次验证可以取消 Marketplace 发布选项，只确认 VSIX 能正常打包。
3. 确认无误后再次运行并启用 Marketplace 发布，或推送版本 tag 触发自动发布。
4. 如果 workflow 日志出现 `VSCE_PAT not set`，说明 GitHub Secret 名称不对、未保存到当前仓库，或 workflow 运行环境没有读取到该 secret。
5. 如果 Marketplace 发布报 401/403：
   - 确认 PAT 没过期。
   - 确认 PAT scope 是 **Marketplace → Manage**。
   - 确认 `package.json` 的 `publisher` 等于 Marketplace Publisher ID。
   - 确认创建 PAT 的 Microsoft 账号对该 Publisher 有发布权限。

参考：

- Azure DevOps PAT 创建文档：<https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate>
- Marketplace Publisher 创建与发布概览：<https://learn.microsoft.com/en-us/azure/devops/extend/publish/overview>
- VS Code 扩展发布文档：<https://code.visualstudio.com/api/working-with-extensions/publishing-extension>
- 命令行发布与 PAT 说明：<https://learn.microsoft.com/en-us/azure/devops/extend/publish/command-line>

### 发版步骤

```bash
# 在检出 main 的 checkout 中：更新版本文件、提交、打 Tag，并一起推送 main 与 v0.1.8
./bump-version.sh 0.1.8 --notes "本次版本说明"
# Windows：bump-version.bat 0.1.8 --notes "本次版本说明"
```

标签版本须与 `package.json` 的 `version` 一致（如 tag `v0.1.8` 对应 version `0.1.8`）。

也可在 GitHub **Actions → Release → Run workflow** 手动触发；可勾选是否发布到 Marketplace（仍需配置 `VSCE_PAT`）。

## Configuration

See VS Code Settings → **Ace Code Search** for exclude globs, context lines, phrase search default, fuzzy default, loose gap, and more.

## Phase 3 — Multi-Index & Tabs

- **Multi-tab results**: `Ctrl+Enter` new tab, lock tabs with 🔒, close with ×
- **Shared Primary**: new non-autocreate workspaces use one deterministic DB path shared by VS Code and Cursor; `Ace Code Search: Choose Workspace Primary Index...` also supports an auto-discovered candidate or manually selected `index.db`
- **Secondary indexes**: `Ace Code Search: Open Secondary Index` opens a discovered or manually selected DB read-only by default; writable mode requires known source roots and the writer lease
- **Index management**: toolbar ⚙ or `Ace Code Search: Manage Indexes` — see **跨 IDE 索引（用户指南）** below for panel layout and delete behavior
- **Autocreate**: add `code-search.autocreate` in workspace root (optional JSON config)
- **Directory mapping**: map `\\server\share => C:\local` for shared indexes
- **CLI**: `npm run cli -- create|update|list` (see https://github.com/OscarKing888/CodeSearch/blob/main/PHASE2.md)
- **MCP**: `npm run mcp` — read-only stdio tools for AI agents (see Development → MCP above)

### 跨 IDE 索引（用户指南）

同一台机器上 VS Code 与 Cursor 打开相同目录或 workspace 时，新建工作区索引默认使用同一份、与 IDE 无关的 Primary 数据库。打开 **Manage Indexes** 可查看 workspace 根目录、Primary 来源、读写模式与共享数据库路径。

- **共享 Primary**：**Use Shared Index** 或 **Ace Code Search: Choose Workspace Primary Index...**；选择器也列出从 VS Code/Cursor registry 自动发现的同 workspace 索引
- **手动 Primary**：选择任意已有 `index.db`；已有库推荐只读，或选 **Automatic single-writer**
- **单写者保护**：自动模式通过 `<index.db>.writer.lock` 只允许一个 IDE 写入；另一 IDE 只读搜索并在管理页显示当前写入者；写入方关闭后 reader 空闲时自动接管写权限
- **崩溃恢复**：进程已失效的 writer lock 自动回收；malformed `.writer.lock` 或残留 `.writer.lock.reclaim` 需关闭所有使用该索引的 IDE 后手动删除，扩展不会自动删以免双写
- **Secondary**：**Open Secondary...** 打开自动发现或手动库；默认只读，已知源目录时可用自动单写者；已打开 Secondary 参与每次搜索
- **安全只读**：只读索引不扫描、不 watcher、不迁移 schema、不写库；无效库切换前报错，原 Primary 保持可用
- **属性层级**：Primary 为主、Secondary 从属；`Index content` 与 `This workspace` 分开；Unreal 默认排除只读展示，Additional exclusions 单独编辑
- **可用索引**采用独立卡片显示名称、数据库路径和占用空间。容量按 KB、MB 或 GB 展示，包括数据库、WAL、SHM 和回滚日志。
- **删除**适用于已关闭的本地索引。**强制删除**也支持仅登记在另一个 IDE 的索引。确认框显示数据库路径和登记它的 IDE。确认后，当前窗口会关闭引用该库的辅助索引，清除数据库及日志文件、各已知 IDE 中指向同一路径的登记和当前工作区绑定。其他进程正在占用时，关闭占用后可重试。
- **兼容旧索引**：原 `globalStorage` 索引不自动搬移，以 Legacy 继续打开；`code-search.autocreate` 仍优先

共享数据库位置：

- Windows：`%LOCALAPPDATA%\AceCodeSearch\indexes\<workspace-key>\index.db`
- macOS：`~/Library/Application Support/AceCodeSearch/indexes/<workspace-key>/index.db`
- Linux：`${XDG_DATA_HOME:-~/.local/share}/AceCodeSearch/indexes/<workspace-key>/index.db`

`workspace-key` 由规范化并排序后的 workspace 根目录生成。

### Cross-IDE Primary binding and compatibility

Startup precedence is: `code-search.autocreate` → a valid `workspaceIndexBindingV2.<workspace-hash>` Primary → matching legacy/current registry entry → the pre-shared default `{globalStorage}/code-search/<workspace-hash>/index.db` → deterministic shared path → create/choose prompt. Probing the old deterministic path preserves existing indexes even if an older `registry.json` was lost or reset. A missing, corrupt, or incompatible saved/legacy database is logged and skipped so the next distinct candidate can still open; the same failed physical path is not retried through duplicate registry metadata. If no replacement is selected, the unresolved saved Primary binding is preserved for a later retry instead of being erased. `code-search.autocreate` remains authoritative and intentionally fails startup when its configured index cannot open.

Bindings are separated by workspace hash inside editor `workspaceState` and store paths rather than registry IDs, because VS Code and Cursor maintain separate registries. The old `secondaryIndexIds` value is still written for downgrade compatibility, but it is imported only once into V2 state; afterward a keyed binding (including an empty Secondary list) is authoritative so changing workspace roots cannot inherit another root set's Secondary indexes. A keyed Secondary that is temporarily missing, invalid, or unavailable remains in the binding across routine saves and shutdown, so a later startup can retry it; explicit **Close**, **Delete** and **Force delete** actions remove that path. Writable Secondary restore opens, registers, and persists the service first, then scans in the background, so a large Secondary cannot block the management/search UI during extension activation. Interactive **Open Secondary** uses the same non-blocking behavior; explicit standalone index creation retains its progress-wait flow.

Default shared paths:

| Platform | Path |
| --- | --- |
| Windows | `%LOCALAPPDATA%\AceCodeSearch\indexes\<workspace-key>\index.db` |
| macOS | `~/Library/Application Support/AceCodeSearch/indexes/<workspace-key>/index.db` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/AceCodeSearch/indexes/<workspace-key>/index.db` |

`workspace-key` is a SHA-256 prefix over the sorted canonical workspace roots, so root ordering and Windows path casing do not split VS Code and Cursor onto different shared databases. The existing 32-bit workspace hash remains the editor initialization identity and continues to name legacy/autocreate paths, registry associations, and workspace binding entries.

Existing `globalStorage/.../code-search/<hash>/index.db` files remain in place and reopen as `legacy`; no automatic copy or deletion occurs. Candidate discovery reads both VS Code and Cursor registries, accepts exact normalized root matches or a legacy workspace-hash match, deduplicates by physical DB path, and ignores a temporarily unreadable peer registry.

Requested access modes are `readOnly` and `auto`. `auto` writes and fsyncs the owner JSON to a same-directory temporary file, then atomically publishes `<index.db>.writer.lock` with a no-replace hard link; the winner opens writable, while a contender waits briefly for first-use schema creation, then opens the same SQLite DB read-only and reports the writer label. Filesystems without hard-link support fall back to exclusive create, but a malformed/incomplete main lock is then deliberately never auto-reclaimed: close every IDE using that index before manually removing it. Read-only services use `fileMustExist` and SQLite `query_only`, validate the required schema, and never create/migrate tables, scan roots, or start a watcher. Writer locks are released only by their token owner, and a valid dead main-lock owner is reclaimed behind a second atomic-create guard. An existing `<index.db>.writer.lock.reclaim` is likewise intentionally fail-safe and is never auto-deleted because filesystem check-then-unlink cannot atomically prove that another process did not replace it; if a process dies during that very small recovery window, close every IDE using the index before manually deleting the orphan guard. When the writer exits normally, or leaves only the valid main lock, an idle automatic reader periodically acquires ownership, reopens writable, and starts indexing/watching without a reload.

Primary replacement is validated before the old Primary closes. Promoting an attached Secondary removes the duplicate service, and the active Primary path cannot also be attached as a Secondary. A writable DB with unknown roots requires explicit source-root selection. Live DB moves are rejected; only inactive catalog entries are eligible in the manager. Physical delete holds the registry writer lease from the final merged-reference check through unlink. Move validates its merged destination and commits or rolls its catalog path back while holding that same lease; after a successful `COPYFILE_EXCL`, an ambiguous failed commit leaves the destination copy for manual recovery instead of deleting a path a peer may have claimed.

Command-palette Primary/Secondary/create flows capture the current manager plus workspace identity before opening native pickers. If workspace folders change while a picker or database open is pending, the old result may still be reported but cannot update the new workspace binding, Primary source, or search service.

### Cross-IDE verification

```bash
npx ts-node test/sharedIndexStorage.test.ts
npx ts-node test/workspaceIndexBinding.test.ts
npx ts-node test/workspaceOperationGuard.test.ts
npx ts-node test/indexWriterLease.test.ts
npx ts-node test/indexDiscovery.test.ts
npx ts-node test/indexRegistry.test.ts
npx ts-node test/indexPresence.test.ts
npx ts-node test/startupPrimarySelection.test.ts
npx ts-node test/indexManager.test.ts
npx ts-node test/indexServiceDispose.test.ts
npx ts-node test/indexServiceRecovery.test.ts
npm test
npx tsc --noEmit
npm run build
```

Manual smoke test: open the same workspace in VS Code and Cursor, select the shared Primary in both, and confirm one shows writable while the other names that writer and remains read-only. Then verify manual Primary selection survives reload, Secondary attachments restore, missing/non-Ace DBs fail without replacing the working Primary, and an autocreate workspace disables panel Primary changes.

### 大型工作区性能

针对 Unreal Engine 等大型代码库（实测 UE 5.61），0.4.x 起重点解决「索引已 **Up to date** 但扩展宿主仍高 CPU、搜索体感卡顿」。实机 profile：暖索引下 `AActor` 类 FTS 查询约 **200ms** 可达 1 万条结果，瓶颈多在扩展宿主内的文件监听与 UI 推送，而非 SQLite 本身。算法细节见下文 **索引与搜索算法**。

**文件监听**

- VS Code/Cursor 使用编辑器原生 `FileSystemWatcher`，递归监听在文件服务进程执行
- CLI 保留 chokidar fallback
- include/exclude matcher 只编译一次；搜索期间暂停索引更新，结束后分批排空
- 扫描前注册监听器并暂存事件，批量写入结束后再处理，避免扫描期间删除的文件被旧读取结果写回
- 删除监听使用独立 `**`，不受文件 include 规则限制；目录删除只上报父目录时，也会清理索引中的已删除子文件，CLI 同步处理 `unlinkDir`
- 普通启动和刷新会补查扫描未遇到的旧记录，清除离线期间删除的文件；根目录暂时不可访问或出现权限/I/O 错误时保留快照，恢复访问后再核对。同路径已重建的文件不会被晚到的删除事件误删
- 大批删除先分页读取一次 FTS 的 `path/rowid`，再按 rowid 定位删除；不能逐路径执行 FTS `DELETE WHERE path = ?`，因为 `path UNINDEXED` 会反复扫描整库。兼容历史 FTS rowid 与 `files.id` 不一致、同路径重复 FTS 行；分页可暂停/取消，真正删除前再次核验磁盘。启动时在耗时的内容更新前先清理离线残留，覆盖 `test/bulkIndexCleanup.test.ts`
- `test/fileWatcher.test.ts` / `test/indexDeletion.test.ts` 覆盖删除、重建与扫描竞态；真实 VS Code/Cursor 事件投递及 Windows 文件系统仍需手工验证。MCP 继续只读共享索引，自动反映可写服务的清理结果

**流式搜索与结果面板**

- FTS 游标化边读边推：首批 **50** 条、后续每批 **500** 条
- Extension 按 **100** 行分块推送 webview 并等待 ACK
- Webview 首批轻量纯文本，后续经 `requestAnimationFrame` 合并 DOM
- **Updating** 显示「已载入 / 已发现」，避免命中数被误解为已全部渲染

**诊断日志（可选）**

- `codeSearch.profileSearch` 默认关闭；开启后搜索写入 JSONL，250ms checkpoint
- `codeSearch.openProfileLogFolder` 打开日志目录；`latest-profile.jsonl` 指向最新一轮

实机目标（索引完成后）：`AActor` 首批 ≤500ms，1 万条 ≤5s，空闲后扩展宿主 CPU 快速回落。

## 功能状态一览

✅ 已完成 · 🟡 部分实现 · ⬜ 待实现

| 类别 | 功能 | 状态 |
|------|------|------|
| **索引** | 工作区全文索引 / autocreate 指定根 | ✅ |
| | VS Code/Cursor 共用 Primary、手动 Primary、单写者 | ✅ |
| | 多根 / Secondary / 目录映射 | ✅ |
| | 增量更新（编辑器原生监听；CLI chokidar） | ✅ |
| | 低优先级后台节流（Be extra nice） | ⬜ |
| | 二进制排除 / excludeGlobs / Unreal 默认排除 | ✅ |
| | 自动 `.gitignore` | ⬜ |
| | 每索引 include/exclude | 🟡 exclude 有 Advanced UI |
| | 状态 Scanning / Indexing / Up to date | ✅ |
| | 部分索引即可搜索 / 强制刷新 | ✅ |
| | changed-only / all-files 分模式刷新 | ⬜ |
| | 索引管理面板（Primary / Secondary / Delete） | ✅ |
| | Ace Code Search CLI | ✅ |
| **AI Agent** | 只读 MCP（搜索 / 读文件 / 类层次 / 头源配对） | ✅ |
| | Skill 与 MCP 状态栏 | ✅ |
| **搜索** | 单词 / 短语 / 模糊 / Loose / 通配符 / 逐行正则 / 仅过滤 | ✅ |
| | 大小写 / 短语默认 / 上下文行 | ✅ |
| **过滤** | `ext:` / `file:` / `dir:` / `age:` / `+/-` | ✅ |
| **结果 UI** | 底部面板 / 多标签 / 锁定 / 排序 / 自动补全 / 正则字符菜单 | ✅ |
| | 语法高亮 | 🟡 规则高亮 |
| | C++ 类继承树 | ✅ |
| **导航** | Alt+= 搜索选区 / 命中跳转 / Shift+Alt+F | ✅ |
| | Alt+O 头源切换 / 唯一命中自动打开 | ✅ |

## Roadmap

See https://github.com/OscarKing888/CodeSearch/blob/main/PHASE2.md — Phase 2 & 3 complete.

---

## 架构与实现

### 架构概览

```mermaid
flowchart TB
    subgraph vscode [VS Code Extension Host]
        Ext[extension.ts]
        Cmd[Commands and Keybindings]
        Status[StatusBar]
    end

    subgraph core [Core Services]
        Idx[IndexService]
        Qry[QueryParser]
        Sch[SearchService]
        Wch[FileWatcher]
    end

    subgraph storage [Persistent Storage]
        DB["SQLite FTS5 via better-sqlite3"]
        Meta[files table metadata]
    end

    subgraph ui [Webview UI]
        Panel[SearchPanel Vanilla TS]
        HL[SyntaxHighlighter]
    end

    Ext --> Cmd
    Ext --> Idx
    Cmd --> Sch
    Idx --> DB
    Idx --> Wch
    Sch --> Qry
    Sch --> DB
    Sch --> Panel
    Panel --> HL
    Wch --> Idx
    Status --> Idx
```

**技术选型**

- **语言**: TypeScript + VS Code Extension API
- **索引引擎**: `better-sqlite3` + SQLite FTS5（持久化，BM25 排序，适合百万级命中）
- **文件监视**: VS Code/Cursor 原生 `FileSystemWatcher`；CLI/non-editor 使用 `chokidar` fallback
- **模糊搜索**: 编辑距离 + FTS5 后处理（`FuzzyMatch.ts`）
- **UI**: WebviewView + Vanilla TS 前端
- **语法高亮**: `vscode-textmate` + 当前主题 token 颜色
- **构建**: `esbuild` 打包 extension + webview

**索引存储位置**: 新工作区默认使用上文的 IDE-independent `AceCodeSearch/indexes/<workspace-key>/index.db`；`context.globalStorageUri/code-search/` 保留 registry 与 legacy DB 兼容。`code-search.autocreate` 可继续用 `indexLocation` 指定路径。

### 项目结构

```
.
├── package.json
├── tsconfig.json
├── esbuild.js
├── ess.bat / ess.sh          # CLI 入口脚本
├── src/
│   ├── extension.ts          # 激活、注册命令、生命周期
│   ├── cli/index.ts          # 独立 CLI（create / update / list）
│   ├── mcp/                  # 只读 stdio MCP（list/search/read/hierarchy/header-source）
│   │   ├── server.ts
│   │   ├── session.ts
│   │   ├── tools.ts
│   │   └── discover.ts
│   ├── index/
│   │   ├── IndexService.ts   # 建索引、增量更新、状态管理
│   │   ├── IndexManager.ts   # 多索引注册与管理
│   │   ├── IndexWriterLease.ts # 单写者锁、死进程回收
│   │   ├── sharedIndexStorage.ts # 跨 IDE 共享路径与 canonical path
│   │   ├── workspaceIndexBinding.ts # workspace Primary/Secondary 路径绑定
│   │   ├── indexDiscovery.ts # 合并 VS Code/Cursor registry 候选
│   │   ├── FileScanner.ts    # 遍历、过滤二进制/排除规则
│   │   ├── FileWatcher.ts    # 编辑器原生监听 + chokidar fallback
│   │   ├── Autocreate.ts     # code-search.autocreate 解析
│   │   └── schema.sql        # FTS5 表结构
│   ├── native/
│   │   └── betterSqlite3.ts  # native 模块加载与 Electron ABI 解析
│   ├── search/
│   │   ├── QueryParser.ts    # 解析 ext:/dir:/age:/loose: 等
│   │   ├── SearchService.ts  # FTS5 MATCH + 后处理
│   │   ├── MultiIndexSearchService.ts
│   │   ├── WildcardMatcher.ts
│   │   ├── LooseSearch.ts
│   │   └── FuzzyMatch.ts
│   ├── ui/
│   │   ├── SearchPanelProvider.ts
│   │   ├── IndexManagePanel.ts
│   │   ├── webview/main.ts
│   │   └── manage-webview/main.ts
│   └── utils/
│       └── syntaxHighlight.ts
└── media/
```

### 数据库 Schema（核心）

```sql
-- 文件元数据
CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  path TEXT UNIQUE NOT NULL,
  mtime INTEGER NOT NULL,
  size INTEGER NOT NULL,
  ext TEXT,
  dir TEXT,
  content TEXT NOT NULL DEFAULT ''
);

-- FTS5 全文索引
CREATE VIRTUAL TABLE files_fts USING fts5(
  path UNINDEXED,
  content,
  tokenize='unicode61 remove_diacritics 0'
);

-- 词频表（自动补全）
CREATE TABLE tokens (
  token TEXT PRIMARY KEY,
  freq INTEGER DEFAULT 1
);
```

索引流程：扫描文件 → 读文本 → INSERT/UPDATE `files` + 同步 `files_fts` → 提取 token 更新 `tokens`。

### 搜索查询语法

解析用户输入为结构化对象：

```
输入: myVar ext:h,cpp,inc dir:src/** -file:*.test.* age:2h
输出: { terms: ["myVar"], filters: { ext: ["h", "cpp", "inc"], dir: ["src/**"], fileExclude: ["*.test.*"], ageMax: "2h" } }
```

- **FTS5 查询**: 单词/短语直接转 FTS5 MATCH 语法
- **过滤器 token**: 仅识别引号外、由空白分隔的独立过滤器；同类 include 为 OR、不同类别为 AND、exclude 优先
- **路径 Glob**: `file:` / `dir:` 使用不区分大小写的标准 Glob，统一路径分隔符；`*` 不跨目录、`**` 跨目录、`?` 匹配单字符；`ext:` 支持逗号列表
- **内容通配符**: 单词级 `*` 转 FTS5 prefix query（`token*`）；行内/跨行通配符由 `WildcardMatcher` 后处理
- **age 过滤**: SQL `WHERE mtime > ?` 与 FTS 结果 JOIN
- **ext/dir/file 过滤**: 同时匹配索引原始路径与目录映射后的本地路径
- **仅过滤**: 无搜索词时直接 SELECT files 表
- **正则**: 原始 ECMAScript pattern 逐行匹配，不写 `/.../flags`；仅解析末尾连续的路径/时间过滤器，不支持跨行，且大型索引上可能比 FTS 慢
- **候选遍历**: 路径/内容后过滤前不截断候选；同步与流式搜索都懒遍历到实际命中上限

### 搜索面板 UI

```
┌─────────────────────────────────────────────────────────────┐
│ [搜索框: myVar ext:cpp]  [Aa] [""] [Fz] [~] [.* ▾] [⟳]    │
│  Case  Phrase Fuzzy Loose Regex/Menu Refresh                │
├─────────────────────────────────────────────────────────────┤
│ 1,234 hits in 56 files · 0.08s          Indexing: 42% ████░ │
├─────────────────────────────────────────────────────────────┤
│ ▼ src/utils/parser.ts:42                                    │
│   const myVar = parse(input);   // 语法高亮行                │
│ ▼ src/core/handler.ts:108                                   │
│   return myVar.toString();                                    │
└─────────────────────────────────────────────────────────────┘
```

- 停靠位置：Panel 底部区域（`viewsContainers` + `views`）
- 消息协议：`search` / `openFile` / `indexStatus` / `updateSettings`

### 命令与快捷键

| 命令 | 默认快捷键 | 说明 |
|------|-----------|------|
| `codeSearch.searchSelection` | `Alt+=` | 搜索光标下单词/选中文本 |
| `codeSearch.focusSearch` | `Shift+Alt+=` | 聚焦搜索框 |
| `codeSearch.quickOpenFile` | `Shift+Alt+F` | 文件过滤模式 |
| `codeSearch.nextHit` | `Ctrl+Alt+]` | 下一命中（面板内聚焦时） |
| `codeSearch.prevHit` | `Ctrl+Alt+[` | 上一命中（面板内聚焦时） |
| `codeSearch.switchHeaderSource` | `Alt+O` | 在索引中切换头/源（C/C++）；配对须已在索引 `files` 表中；优先级：同目录 stem → UE Public↔Private → 路径最近；启动时自动迁移用户 Alt+O 旧绑定并劫持 `C_Cpp.SwitchHeaderSource` / `clangd.switchheadersource` |
| `codeSearch.refreshIndex` | — | 强制重建索引 |
| `codeSearch.manageIndexes` | — | 打开 Workspace Primary / Secondary 管理页 |
| `codeSearch.selectPrimaryIndex` | — | 选择共享、自动发现或手动 `index.db` 作为 Primary |
| `codeSearch.openSecondaryIndex` | — | 打开只读或自动单写者 Secondary |
| `codeSearch.createIndex` | — | 创建并打开一个可写 Secondary |
| `codeSearch.openClassHierarchy` | — | 直接打开全部已索引 C++ class 的继承树 panel |

### Class 继承树

无需先搜索，点击搜索工具栏继承树图标，在新 panel 中查看已索引 C/C++ `class` / `struct` 继承关系；点击 class 名打开声明并定位行号。

- 继承声明缓存在可写索引库中，源码变化后失效，搜索/索引空闲时由最多两个后台线程增量更新并集中写入
- 只读旧索引兼容，缺失缓存时用内存回退解析，不写库
- 支持 UE `MODULE_API`、namespace、多行声明、`final`、多继承、访问修饰符、virtual 基类；索引外基类以灰色外部节点显示
- 超大图默认折叠，单次最多 5,000 树节点；过滤后清空过滤回到选中 class；右键可展开/折叠全部子类

### 配置项

- `codeSearch.excludeGlobs` — 全局排除模式；除常见 `node_modules`, `dist`, `bin`, `obj` 外，默认还覆盖 Unreal 的 `Binaries`, `DerivedDataCache`, `Intermediate`, `Saved` 等生成目录
- `codeSearch.includeGlobs` — 包含模式（默认 `**/*`）
- `codeSearch.contextLines` — 开启 Ctx 后每条命中上下各显示的行数（默认 1，范围 0–10）
- `codeSearch.phraseSearchDefault` — 默认短语模式
- `codeSearch.autoOpenSingleHit` — 唯一命中自动打开
- `codeSearch.maxResults` — 最大结果数（默认 10000）
- `codeSearch.indexOnStartup` — 打开工作区时自动索引

### 关键实现细节

**1. 二进制检测**: 读取文件头最多 8KB，检测 null 字节或不可打印字符比例 > 30%，或 UTF-8 替换字符过多，则跳过该文件。

**2. 索引性能**: 批量事务（每 100 文件 commit 一次）；`IndexService` 在搜索/用户输入时暂停扫描（`pauseIndexing()`）。

**3. 跨 IDE 索引所有权**: `IndexManager` 保存 requested/effective access；`IndexWriterLease` 决定唯一 writer，竞争方创建 read-only `IndexService`，并在原 writer 退出后于空闲时自动接管。Primary 切换先打开并持久化新服务再关闭旧服务；异步 dispose 会等待 lease 释放，`IndexService` generation 会终止旧扫描，防止切换后继续写库。普通删除在管理 lease 下拒绝重复 catalog 路径，并在 registry writer lease 内完成最终引用检查、提交与清理；兼容性的 DB move 是“不覆盖的 copy/repoint”（保留源文件），同时持有源/目标 lease，在同一 registry lease 内提交或回滚路径，拒绝 live WAL 与任何已有目标。

**4. Class 继承缓存**: `ClassHierarchyCacheManager` 仅在索引和搜索空闲时读取待更新源码，最多两个 Worker 只负责解析，完成后由扩展线程集中、分批提交 `class_hierarchy_*` 缓存表，并在批次间重新检查搜索/索引状态。只读或无缓存的旧 secondary index 不执行 schema 写入，打开继承树时改用一次内存解析。

**5. 语法高亮**: Webview 通过 `postMessage` 获取当前 `colorTheme`，用 `vscode-textmate` 对结果行 tokenize，映射到 CSS class。

**6. native 模块**: `better-sqlite3` 需分别针对 VS Code/Cursor 内置 Electron ABI 与系统 Node ABI 预编译。Electron 产物放在 `native/<platform>-<arch>-<abi>/`；Node 20/22/24 发布矩阵放在 `native-node/<platform>-<arch>-<abi>/`，本地 `scripts/rebuild-node.js` 仍支持当前任意 Node 20+ ABI。Electron 固定包含 37/40/42/43（ABI 136/143/146/148），保留旧 ABI 以兼容现有编辑器；缺少 ABI 148 会导致 Electron 43 扩展宿主无法启动。发布工作流按平台/ABI 分开构建、合并并验证 28 个必需条目，覆盖 Windows x64、Linux x64、macOS arm64/x64；artifact/VSIX 回归测试会拒绝缺少任一平台 ABI 148 的包。跨平台原生加载仍需 CI/对应系统验证。`vscode:prepublish` **只**跑普通 esbuild，不负责 native；使用 `npm run test:native` 做本机 native/VSIX/CLI 回归。

**7. 与 VS Code 内置搜索的关系**: 本插件是**补充**而非替代——提供预索引全文搜索体验；不修改内置 Search 面板。

## 索引与搜索算法

本扩展采用 **SQLite FTS5 倒排全文索引**，不是向量/语义搜索，也不是自研搜索引擎。整体可概括为：预建索引 + FTS5 检索 + 自定义过滤与后处理。

### 数据流概览

```mermaid
flowchart LR
    Files[工作区文件] --> Scan[FileScanner 扫描过滤]
    Scan --> Read[并发读文件内容]
    Read --> DB[(SQLite)]
    DB --> Meta[files 元数据表]
    DB --> FTS[files_fts FTS5 倒排索引]
    DB --> Tokens[tokens 词频表]
    Watcher[Editor FileSystemWatcher / CLI chokidar] --> Incremental[增量更新单文件]
    Incremental --> DB
    Query[用户查询] --> Parser[QueryParser]
    Parser --> FTS
    Parser --> Post[Loose / Fuzzy / Wildcard 后处理]
    FTS --> Results[搜索结果]
    Post --> Results
```

### 索引阶段（建库）

实现位于 `src/index/IndexService.ts`、`FileScanner.ts`、`FileWatcher.ts`。

**存储结构**（见 `src/index/schema.sql`）：

| 表 | 作用 |
|----|------|
| `files` | 路径、mtime、大小、扩展名、目录、完整文件内容 |
| `files_fts` | FTS5 虚拟表，对 `content` 建倒排索引 |
| `tokens` | 词频统计，供搜索框自动补全 |

FTS5 分词器（实际代码）：

```sql
tokenize='unicode61 remove_diacritics 0'
```

即 SQLite 内置 **unicode61** 按 Unicode 规则切词，不做 Porter 英文词干化。

**扫描与过滤**（`FileScanner.ts`）：

1. 递归遍历工作区（栈式 DFS）
2. 按 `excludeGlobs`、目录名、文件大小等排除
3. 扩展名白名单 + 二进制检测：
   - 已知二进制扩展名直接跳过
   - 读取文件头最多 8KB：null 字节 >30%、不可打印字符 >30%、UTF-8 替换字符过多 → 视为二进制
4. 文本文件整文件读入，写入数据库

**写入流程**（`IndexService.ts`）：

1. **全量/增量**：对比 `mtime`，未变化文件跳过
2. **批量事务**：每 100 个文件 commit 一次
3. 每个文件：`INSERT/UPDATE files` → 更新 `files_fts`（先删后插）→ 用正则 `/[a-zA-Z_][a-zA-Z0-9_]*/g` 提取标识符写入 `tokens`（每文件最多 500 个，长度 ≥2）
4. **并发读盘**：可配置 `codeSearch.indexThreads`；搜索时 `pause()` 索引以降低 IO 争抢
5. **增量更新**：编辑器原生监听（CLI 为 `chokidar`）处理文件增删改；文件和目录删除先核对磁盘，再事务删除 `files` / `files_fts` 记录

数据库使用 WAL 模式（`journal_mode = WAL`），默认路径见上文「索引存储位置」。

### 搜索阶段（查询）

实现位于 `src/search/SearchService.ts`、`QueryParser.ts`。

**标准搜索：FTS5 + BM25**

1. `QueryParser` 解析查询词及 `ext:` / `dir:` / `file:` / `age:` 等过滤
2. 将搜索词转为 FTS5 `MATCH` 语法（支持 `*` 前缀通配）
3. 执行 `files_fts MATCH ?` 并与 `files` 表 JOIN
4. FTS5 默认以 **BM25** 排序相关性
5. 再按路径、扩展名、mtime、`+/-` 内容过滤等做 SQL 或内存过滤

**高级模式**（FTS 之外的补充算法）：

| 模式 | 做法 |
|------|------|
| **Loose 松散短语** | FTS 先筛候选文件，再用 token 间距算法在内存中找词距 ≤ N 的命中（`LooseSearch.ts`） |
| **Fuzzy 模糊** | FTS 结果不足时，对候选内容做编辑距离匹配（`FuzzyMatch.ts`） |
| **行内/跨行通配符** | FTS 粗筛 + `WildcardMatcher` 在内容上做模式匹配 |
| **仅过滤** | 无搜索词时直接查 `files` 表，按路径/扩展名过滤 |

**流式推送与索引协同**（大型工作区详见 **大型工作区性能**）：搜索期间暂停文件监听与索引；结果首批 50 条快速上屏，后续分批推送并配合 webview ACK 背压；可配置 `codeSearch.indexThreads` 多线程读盘加快首次建库。

### 与 VS Code 内置搜索的对比

| | Ace Code Search | VS Code 内置搜索 |
|--|-----------------|------------------|
| 方式 | 预先索引（后台建库） | 实时 ripgrep 扫盘 |
| 引擎 | SQLite FTS5 倒排索引 | ripgrep 正则 |
| 大仓库 | 索引完成后查询通常更快 | 每次搜索扫文件 |
| 存储 | 本地 `.db` 占磁盘 | 无持久索引 |

### 一句话总结

> 文件扫描过滤 → 全文存入 SQLite → **FTS5 unicode61 倒排索引（BM25 排序）** → 查询时 FTS MATCH + 元数据过滤 → 必要时 Loose / Fuzzy / Wildcard 内存后处理。

### 风险与缓解

| 风险 | 缓解 |
|------|------|
| `better-sqlite3` 原生编译在不同 VS Code 版本失败 | 预编译 binary + GitHub Actions 多平台构建；文档说明 Node 版本 |
| 超大仓库首次索引耗时长 | 边索引边搜索 + 进度条 + 可配置排除 |
| FTS5 不支持全部复杂通配符语义 | 复杂通配符走 SQL 过滤 + 内存后匹配 |
| F8 / Shift+Alt+方向键 与内置快捷键冲突 | 默认 `Ctrl+Alt+]` / `Ctrl+Alt+[`；仅面板 webview 聚焦时生效；可自定义 |
| `Alt+O` 与其它扩展头/源切换冲突 | 扩展默认解绑旧命令；启动时自动迁移用户 `keybindings.json` 中的 Alt+O 旧绑定，并持续劫持 `C_Cpp.SwitchHeaderSource` / `clangd.switchheadersource` |

### 参考

- [SQLite FTS5](https://www.sqlite.org/fts5.html)
