# ons — One 的 Rust + NSH 复刻

面向并行运行多个 CLI Coding Agent 开发者的统一控制面与收件箱（Agent UX & Control Plane）：
接入本机 **herdr** 运行时，直接读取 Claude Code / Codex 本地会话文件，提供键盘优先 Inbox、
1.5 秒 `Esc` 撤回、Chat/Terminal 双视图、Visual Recap、常驻 Bots 与 Edge Toolbar。

完整产品拆解、herdr 协议说明与里程碑状态见 [docs/ANALYSIS.md](docs/ANALYSIS.md)。

## 架构

```text
App.tsx                  NSH Window（隐藏系统标题栏）
src/                     TSX UI 与状态（Inbox / Agent / Sidebar / Settings / store）
ext/ons-native/          纯 Rust 后端（#[native_module("ons-native")]）
  src/herdr.rs           herdr Unix Socket RPC + events.subscribe 后台 watcher
  src/session.rs         Claude Code / Codex / 通用 JSONL 会话解析
  src/redact.rs          本地 Secrets Redaction
  src/recap.rs           1,500 字符截断 + Recap / Next Steps
  src/store.rs           ~/.config/nsh-one/state.json 原子持久化
  src/llm.rs             BYOK LLM（OpenAI/Anthropic/OpenRouter/claude CLI）+ AI Recap + Router
  src/platform.rs        M3 macOS：CGEventTap ⌥⌥、权限探针、screencapture、STT 助手
  swift/ons-stt.swift    内嵌 Swift Speech + AVAudioEngine 本地语音识别
  src/security.rs        Ed25519 / X25519 / HKDF / AES-256-GCM / 配对码 / 签名命令与防重放
  src/remote.rs          设备信任链、内容密钥分发与轮换、E2EE 演示、分段文件加密
  src/ws.rs              轻量 WebSocket 客户端/服务端（支持 ws:// 与 wss:// 经 openssl）
  src/bin/ons-relay.rs   自托管 Relay：单端口 HTTP + WebSocket + 内置响应式 Web/Mobile UI
  src/bin/ons-connector.rs  Linux/远端纯出站 WebSocket 连接器（状态推送 + 会话/终端读取与回复）
```

Rust 通过 `One` 模块向 TSX 暴露：`snapshot / refresh / readAgent / readPane / sendPrompt /
sendKeys / explain / focusAgent / startAgent / session / recap / redact / loadState /
saveState / info`。

运行时会同时合并两个 Herdr 数据源（`ext/ons-native/src/herdr.rs`）：
- **herdr CLI 运行时**：`~/.config/herdr/herdr.sock`（支持 `HERDR_SOCKET`、`HERDR_CONFIG_PATH`）
- **Herdr.app（spaces/tabs/panes GUI）**：通过 `hc ls --json` / `hc get` / `hc read` / `hc send` / `hc keys`
  发现并控制 herdr-core 中的实时终端；`hc` 默认取 `~/.local/bin/hc`，可用 `HC_BIN` 覆盖。
  仅在 Herdr.app 的 IPC socket（`~/.config/herdr-app/herdr-app.sock`）可连接时合并 `hc` 终端，避免退出 App 后
  herdr-core 中遗留的旧 `hc` 会话混入当前 herdr CLI 会话；herdr CLI 的 agent 记录缺少 `name` 时会按
  `<项目目录>-<agent 类型>`（重复时追加 pane id）自动生成稳定名称。调试时可设 `NSH_ONE_DISABLE_HC=1` 只保留 CLI 运行时。

Herdr.app 终端映射为 `pane_id = hc:<address>`，状态取 `hc` 的 `blocked/working/done/idle`；
当终端没有会话 ID 时，Claude Code / Codex 会话文件按 cwd 匹配最新本地 jsonl。
状态保存在 `~/.config/nsh-one/state.json`。

## 功能

- **Inbox**：`J/K` 移动、`1/2/3` 回复、`E` 归档；选项由 `pane.read` 终端尾部解析。
- **1.5s Take it back**：所有回复先进入缓冲，`Esc` 取消，超时才写入 herdr。
- **Chat / Terminal**：Chat 读本地 session 文件；Terminal 读 `pane.read recent_unwrapped`。
- **Visual Recap**：本地脱敏 + 截断后提取摘要、指标与最多 2 个可点击 Next Steps；
  配置 BYOK provider 后自动升级为结构化 AI Recap（保留本地 fallback 与失败原因）。
- **Router（M2）**：`⌘⇧R` / Router 按钮打开；一次请求只派发给一个 Agent 或建议新建，
  支持 OpenAI / Anthropic / OpenRouter / 本地 `claude -p`，未配置时使用本地规则路由。
- **Bots**：`Make permanent` 将 Agent 固定为 Bot（Pin / 离线状态展示）。
- **Shell 确认**：`!` 开头的消息弹出高危确认后再进入撤回缓冲。
- **M3 macOS 原生**：
  - 全局双击 `⌥⌥` 打开 Router（CGEventTap，需要 Accessibility 权限）
  - 独立置顶透明 Edge HUD 悬浮窗，按屏幕右侧贴边；显示状态数字计数（无圆点），hover 数字展开
    agent 面板（Claude Code / Codex / Pi 等 kind、状态、最新会话标题与摘要），点击条目或再次点击同一数字进入会话
  - `Point at it`：`screencapture -i` 框选屏幕区域，Router 中预览并附带意图（需要 Screen Recording 权限）
  - `Voice · 5s`：内嵌 Swift Speech + AVAudioEngine 本地转写（首次按需 `swiftc` 编译，需 Microphone + Speech Recognition 权限）
  - Settings → `MACOS NATIVE EXPERIENCE · M3` 查看权限状态、重试热键监听、跳转系统设置页
- **M4 跨端与自托管 Remote**：
  - 设备双密钥：Ed25519 命令签名密钥 + X25519 内容密钥封装密钥；私钥仅存 `~/.config/nsh-one/device.json`（0600）
  - 每台 host 独立 AES-256-GCM Content Key，X25519 ECDH + HKDF-SHA256 逐设备封装
  - 16 位配对码 + Ed25519 信任证书；移除设备立即轮换 Content Key 并重封装剩余设备
  - 命令带签名 + 时间戳 + 唯一 Command ID，目标机校验设备、签名、±5 分钟时间窗与重放
  - `ons-relay` 自托管中继（参考 alma-relay 的单端口 HTTP+WS 架构）+ 内置响应式 Web/Mobile UI
  - `ons-connector` 纯出站 WebSocket 连接器：主动外连 Relay、每 2 秒推送 Agent 状态，不开放入站端口
  - 浏览器/手机浏览器打开 Relay 地址即可：按 Needs you / Finished / Working / Quiet 查看 Agent 状态、
    阅读 Chat 会话与 Terminal 输出、点击编号选项或输入回复，命令经 Relay → Connector → herdr / Herdr.app 执行
  - 支持 `--token` 访问密钥鉴权；生产可置于 TLS 反向代理后（浏览器自动用 wss://），Connector 可用 `wss://`
- **会话内容与 CLI/Chat 表现（借鉴 `herdr-over9k` 的 `chat.py` / Chat 视图）**：
  - 会话解析不再只是 `role + text`：Claude Code 的 `thinking`、`text`、`tool_use`、`tool_result`、
    排队消息 `queued_command`、slash command 包装、`compact_boundary`、`permission-mode`、`ai-title`、
    `gitBranch`、`model`/`usage` context、`/model` `/effort` 本地输出都会解析成统一结构
  - 工具调用转为自然语言行（`Read main.js`、`Edited app.tsx`、`Ran a command`、`Searched for “…”`），
    带可展开的 detail / body / result / error / pending 和文件卡片（Markdown/代码/diff 红绿行）
  - `CLI | Chat` 切换：Chat 右侧用户气泡、Markdown 回复（标题/列表/引用/行内代码/代码块）、
    折叠 `Thought`、`N steps · 最新步骤` 折叠工具组、文件卡片、Copy、底部工作状态行
  - Composer：`/` 斜杠命令菜单（内置 + `~/.claude/commands` + 项目命令 + skills/plugins）、
    `@` 项目文件菜单（`git ls-files` / walk 回退）、模型/effort/mode 标签与切换菜单、
    context 用量、cache 剩余时间、cwd/branch；远程 Relay 同样支持 `commands` / `files`
  - Slash command 细节：命令参数提示（`[model]`、`[PR]`、`argument-hint`）、`↑/↓` 选择、
    `Tab/Enter` 补全、`Esc` 关闭、无匹配/加载中状态、`/model` `/effort` 参数菜单与当前值勾选、
    `@` 文件名优先/路径包含/模糊子序列排序；`/` 命令 Enter 后立即发送（不等 1.5s 撤回缓冲），
    完整命令名 Tab 补空格，部分命令名 Enter 先补全再发送；`!` 仍走 shell 确认流
- **图片 / 媒体卡片**：
  - Claude 会话中的 base64 图片（用户消息、工具结果、图片文件 Read/Write）会提取到本地
    `~/.config/nsh-one/media/` 并按 SHA-1 去重，解析 PNG/GIF/WebP/JPEG/SVG 尺寸
  - Chat 中按比例渲染媒体卡片与文件名/尺寸说明；远程 Relay 模式通过 Connector `media`
    动作按需拉取为 data URI，并在客户端缓存；失败时显示 `Image unavailable`
  - 文件卡片中的图片文件直接预览；SVG 写入也可生成预览
- **Timeline 面板**：
  - Agent 头部新增 `Timeline` 开关，右侧（移动端底部）显示按 prompt 划分的时间线，最新在上
  - 每张卡片展示 `#N`、时间、prompt、排队消息 `+N more messages`、完成时间/耗时/tokens/文件数/命令数、
    回复摘要；点击展开完整 Markdown 回复与 Changed 文件列表
  - 工作中的最新轮次实时读取 CLI spinner 的耗时与 ↓ tokens；头部显示总 tokens 与 context
  - 后端 `One.timeline` / Connector `timeline` 动作解析 Claude（`queued_command`、工具调用、token 去重、
    context）及 Codex/generic 回退，并缓存相同文件大小/前缀的结果
- **Full session 增量缓存读取**：
  - Claude 解析器改为有状态 `ClaudeState`（消息、当前 assistant、tool id、meta、context）
  - `read_session` 使用文件前缀 + 字节偏移缓存：未变化返回 `cache:"hit"`，追加内容只读新增完整行并
    返回 `cache:"append"`，重写/截断回到 `cache:"miss"`；响应新增 `total` / `earlier` / `cache` / `appendedBytes`
  - Chat 顶部显示 `M of N messages · cache hit/append/miss` 与 `Show full session · N` /
    `Full session · N messages` / `Collapse to latest`；后台每 5 次轮询增量刷新消息
- **命令 / 选项菜单键盘选择**：
  - Slash、`@` 文件、`/model` `/effort` 参数菜单支持 `↑/↓` 循环选择、`Tab/Enter` 补全、
    `Esc` 关闭；超过 10 项时自动滚动窗口，选中项始终可见，并显示上下剩余数量
  - Model / Effort / Mode 选项菜单同样支持 `↑/↓`、`Enter`、`Esc`，高亮当前键盘选中项
- **多端 Relay 客户端（原生 App 端）**：
  - Machines 页面新增 `Remote Relay · Web & Mobile client` 卡片：填写 Relay URL / Access Key 即可连接，
    支持多 host 切换、自动重连、离线状态提示
  - 原生桌面端与 NSH iOS 移动伴侣端共用该远程模式：通过 NSH `WebSocket`（wss:// 原生支持）接收 hosts/status，
    选中 Agent 时远程请求 `messages` / `read`，回复走 `prompt` / `send_keys`，Focus 走 `focus`
  - 连接配置保存到本地 `state.json`；未连接 Relay 时仍使用本机 herdr/hc 数据源
  - `nsh.json` 已声明 `capabilities.network.hosts: ["*"]`
- **桌面端/移动端内置 Connector（Share this device）**：
  - Machines 页面新增 `Share this device · Desktop connector` 卡片：填写 host id / display name 后一键
    `Share this device` / `Stop sharing`，应用自身通过 `/agent` 主动连接 relay（与查看端的 `/ws` 连接独立）
  - 查看端始终保留本机数据源：relay 连接后 host 切换包含 `This device`（`__local__`），默认显示本机
    herdr agents；只有显式选择远端 host 才切换到远端快照，避免空 relay/无 connector 时桌面端 agents 消失
  - 发布模式复用本地 Rust 控制面：每 2 秒推送本机 herdr/Herdr.app 快照；响应 Web/远端客户端命令
    `snapshot / list / messages / read / timeline / commands / files / media / prompt / send_keys / focus / start_agent`
  - 与 `ons-connector` 同协议，兼容 Rust `ons-relay` 和 Cloudflare Worker；支持 token、自动重连、配置持久化与
    启动自动恢复共享；断开查看端不会关闭共享（共享开启时保留 relay 配置）
- **Cloudflare Workers + Durable Objects 版 Relay**（`cloudflare/`）：
  - 与 Rust `ons-relay` 同协议（`/agent`、`/ws?token=...`、`/api/hosts`、`/healthz`、内置 Web/Mobile UI），
    现有 `ons-connector` 和浏览器/原生 Relay 客户端无需修改
  - 单全局 SQLite-backed Durable Object `RelayDO` + WebSocket Hibernation API；host 元数据与 pending 请求
    存于 DO storage，connector 每 2 秒 status 维持最新快照
  - 部署：`cd cloudflare && npm install && npx wrangler deploy`；访问密钥用
    `npx wrangler secret put ONS_RELAY_TOKEN` 设置
  - 本地验证：`npm test`（Node 协议单测）+ `npm run dev`；已用真实 `ons-connector` 冒烟通过
  - 详见 `cloudflare/README.md`

  - Settings → `REMOTE & E2EE · M4`：配对 demo 设备、E2EE 往返回路、签名命令验证、移除并轮换
  - 分段文件传输：≤ 5 MB 内联 E2EE；> 5 MB 一次性密钥 + 24 小时临时密文，拉取即销毁
  - iOS/移动端：`App.tsx` 在 `platform.desktop` 为 false 时渲染 `MobileApp`（同一异 store/Inbox/Agent/Router/Settings），桌面端额外保留悬浮 Edge HUD 窗口
- **主题 / 显示风格**：设置页 `Appearance` 支持 **Default（默认石墨实色）/ Frosted（磨砂半透明 + backdrop 模糊）/
  Glass（系统 Liquid Glass + 更强模糊与高光描边）** 三种风格；选择持久化到 `settings.displayStyle`，
  窗口背景、环境光晕、标题栏、侧栏、卡片、浮层、输入框、终端、Timeline、Edge HUD 同步切换。
- **通知闭环**：`Notifications` 接入桌面 / iOS / Web；Agent 从任意状态进入 `blocked` / `done` 时弹出系统通知
  （标题 + 摘要/问题，静音跟随 Sound 开关），点击通知自动切到对应 host 与 Agent；Dock/主屏 badge 显示阻塞数；
  设置页新增 Notifications 开关与系统权限状态；内置 Relay Web UI 同步支持浏览器通知与点击定位。
- **附件发送**：Composer 新增文件按钮、粘贴与拖拽上传（支持图片文件）、附件 chip（名称/大小/移除）；本机保存到
  `~/.config/nsh-one/attachments/<agent>/`，远端 Connector 保存到 `~/.cache/one-node/attachments/<agent>/`
  并在 24 小时后清理；提示词自动附带本地附件路径；单文件 8 MB、总计 12 MB、最多 12 个；Web UI 同步支持。
- **Stop / Kill Agent**：Agent 头部新增 Stop（Escape）与 Kill（关闭 herdr pane / `hc kill` / 远端
  `pane.close`）按钮，Kill 前显示高风险确认弹窗；本机与远端/Connector/桌面 publisher 全链路支持。
- **Connector 安装运维**：`ons-connector pair/status/doctor/unpair/update/install-service/uninstall-service/run`，
  配置持久化到 `connector.json`（0600）；启动时自动拉起未运行的 herdr server（不重启已有 server）；
  systemd user unit 带 `MemoryMax=200M`、`CPUQuota=25%`、`NoNewPrivileges=true`；
  `ons-relay` 提供 `/install.sh`、`/i/<invite>`、`/v1/connector`、`/v1/connector.sha256` 一键安装并校验 SHA-256。
- **目录新建 Agent / Bots 唤醒 / Omp**：Router 新增目录浏览器（本机与远端 `folders`），可在指定目录
  `pane.split` + `agent.start` 创建新 Agent；Bots 离线卡片支持点击唤醒（本机或远端 `start_agent`）；
  Omp 会话沿用 Pi 兼容 JSONL 解析，写入 `~/.omp/agent/sessions/<project>/`。
- **Pi 会话实时 Chat**：`ons-native` 新增 Pi JSONL 解析器，定位 `~/.pi/agent/sessions/--<cwd>--/*.jsonl`，
  支持 `thinking` / `toolCall` / `toolResult` 富块、`edit` diff 文件卡、token/context 元数据与增量缓存
  （`hit/append/miss`）；Chat 视图每 1.4s 读取增量更新，Pi 会话无需等待即可实时出现。
- **终端 ANSI 颜色**：`One.readPane()` 请求 `pane.read` 的 `format:"ansi"` 并同时返回纯文本 `text` 与 `ansi`；
  CLI 使用 `src/ansi.ts` 渲染 16/256/24-bit 颜色、粗体/暗淡/斜体/下划线/删除线/反显，自动清理行尾空格；
  Remote `read`/`pane_read` 协议同步携带 `ansi`。
- **品牌与文案**：窗口标题、Web `<title>`、侧栏/标题栏/Mobile 品牌统一为 **Ons**；
  `One Memory` 统一改为 **Memory**。
- **Lucide 图标**：引入已安装的 `nsh-icon` + `nsh-icon-lucide`，通过 `src/icons.tsx` 统一封装 `<Icon>`
  并跟随文本颜色；替换齿轮、星标、关闭、返回、发送、语音、展开箭头、状态图标、导航按钮与 Web 发送图标。
- **程序图标与品牌 logo**：`nsh.json` 配置 `"icon": "resources/icon.png"`（由 `logo.jpeg` 生成的
  1024×1024 PNG，用于 macOS/Windows/Linux/iOS/Android/Web 打包图标）；Sidebar、移动端头部和 Edge HUD
  使用 `resources/logo.png`（128×128）替换原字母 O；Relay Web UI（`ext/ons-native/web/index.html` 与
  `cloudflare/index.html`）头部 logo 与 favicon 使用内嵌的 96×96 JPEG data URI，不依赖额外静态资源。
- **Edge Pill / HUD**：右上角悬浮 Pill（Logo + `blocked/working/done/idle` 数字计数 + Inbox 入口），置顶透明无任务栏；
  支持按住拖动到任意屏幕位置（位置持久化到 state，限制在可见区域内，支持多显示器）；悬停展开面板时
  快捷条本体保持屏幕位置不动（按空间自动向左/右扩展，必要时向上翻转）；
  hover 数字时窗口向左扩展为快捷预览面板，列出对应状态的 coding agents、kind 标签、最新会话标题/摘要；
  当快捷条位于屏幕偏下方、下方空间不足时，预览面板自动翻转到快捷条上方显示；
  点击 Agent 行或再次点击同一数字进入对应 Chat 会话并聚焦主窗口，窗口高度随列表动态调整；
  **Needs you 自动展开**：Agent 进入 `blocked` 状态时，Edge HUD 自动打开 blocked 分组，将新阻塞 Agent 卡片
  排到首位并高亮（amber 边框 + NEW），12 秒后自动收起；鼠标移入取消计时，点击卡片直接进入会话；
  面板与状态栏无缝衔接，鼠标移入面板会取消离开计时，移出后延迟 260ms 收起，避免鼠标跨区域时闪烁；
  程序化 `setBounds` 与用户拖动通过 requested bounds 区分，避免窗口状态回写造成的 hover 抖动循环。
- **信息架构对齐 One v0.5.4**：侧栏 `Inbox / Agents / Machines / Memory`，Agents 按项目分组显示 Recap 线程标题；
  Inbox 问题卡带问题正文、`Recommended` 选项与推荐理由，完成卡按 `done/info/question/action/warning/error/waiting`
  渲染 typed lines、完成概率条与 `NEXT STEPS`；Settings 分为 General / Recaps & AI / Native / Machines & Security；
  支持 ⌘D Talk 快捷键、文本缩放 100%/120%/System、Sound 开关与 Memory 编辑同步。
- **Sample Inbox**：Inbox 空态或 Settings 中可开启预览，体验阻塞审批与完成 Recap 流程。

### 仍待补齐（详见 `docs/ANALYSIS.md` §19）

- **移动端语音**：NSH 当前未提供移动端录音/转写 API；仅 macOS 本地 Swift STT 可用。
- **真正一次性邀请 / QR 配对 / 设备审批**：已有 Relay token + E2EE 密码学与演示配对，缺服务端 30 分钟邀请、
  真实扫码 Permit、逐设备 Allow 与 Secure Enclave / Keychain 接入。
- **后台/锁屏推送**：应用运行中的系统通知与 Web 通知已完成；APNs / Web Push、通知 token、应用关闭后的提醒未接入。
- **多运行时适配**：Rex / Orca / CMUX、普通 Terminal / iTerm / Ghostty 探测与 `Move to herdr` 尚未实现。
- **更多 Harness**：OpenCode（SQLite/CLI 导出）、Grok、Antigravity 的专门解析/控制仍不完整。
- **大附件与端到端临时存储**：当前单文件 8 MB / 总计 12 MB；官网 >5 MB 的一次性密钥临时存储、Cloudflare 帧分片、
  UI 侧 24h 清理与各 Agent 原生附件注入待补。
- **Bots 完整形态**：命名/头像/启动参数持久化、Server 重启恢复策略；当前支持 Make permanent、Pin、移除与离线唤醒。
- **Notch 形态**：按用户要求暂不考虑；仅保留 Edge HUD 形态。
- **Router / Connector 增强**：远端 Router context 走 relay、Receipt 历史、新建 Agent 参数、邀请脚本的 SSH/Agent 安装、
  登录状态探测、签名发布审批式自更新。
- **多 Mac 主设备切换、账号/订阅/计费**：自托管模式可暂缓；主 Mac 故障转移与官方商业账号体系未复刻。
- **Cloudflare Worker**：Web UI 已同步；`/install.sh` 与 connector 二进制下载由原生 `ons-relay` 提供，Worker 暂仅提供
  Web/Relay 协议能力，大附件帧分片与 Web Push 未实现。

## 运行与测试

```sh
nsh run      # 启动桌面应用（需要 herdr 运行以显示实时 Agent）
nsh check    # Rust 声明生成 + TSX 类型检查
nsh test     # Rust 38 项 + NSH headless UI 18 项（含 iOS 伴侣端、对齐页面、通知/附件/Stop-Kill）
cargo build --manifest-path ext/ons-native/Cargo.toml --bins   # ons-relay / ons-connector
```

## 自托管 Relay + Web / 手机浏览器

```sh
# 1. 启动 Relay（单端口同时提供 Web UI、/healthz、/ws 和 /agent）
ons-relay --listen 0.0.0.0:8787 --token <access-key>

# 2. 在运行 Agent 的机器上启动纯出站 Connector（不需要任何入站端口）
ons-connector --relay ws://relay.example.com:8787 --token <access-key> \
  --host-id linux-vps --name "Linux VPS"

# 3. 桌面或手机浏览器打开：http://relay.example.com:8787
#    （若启用 --token，页面会要求输入访问密钥）
```

Relay 端点：

| 端点 | 作用 |
| --- | --- |
| `GET /` | 响应式 Web/Mobile UI（状态分组、Chat/Terminal、快捷选项与回复框） |
| `GET /healthz` | `{ok, edition:"ons-relay", version, protocol, hosts}`，含在线机器与最新 Agent 快照 |
| `GET /api/hosts` | 机器列表 + 最新快照 JSON |
| `WS /agent` | Connector 注册（`register`）与命令/响应路由 |
| `WS /ws?token=…` | Web/手机客户端订阅 hosts / status，并发送 command |

WebSocket 消息：`register → registered`，`hosts`，`status`，`subscribe`，`command → response`，
`auth / auth_required`，`ping / pong`。普通 Web 会话由 Relay token + TLS 保护；原生的
Ed25519 签名 + AES-256-GCM 密文 command envelope 仍可经同一 Relay 转发（Connector 同时支持两条路径）。
Relay 不持久化任何状态，只保存内存中的在线连接与最新快照。

## 里程碑

- **M1**：完成（herdr 协议、本地会话解析、持久化、键盘 Inbox、双视图、Edge Rail）。
- **M2**：已完成 — BYOK LLM（OpenAI / Anthropic / OpenRouter / Claude CLI）、结构化 AI Recap、
  Next Steps、本地 fallback、Router 面板与一次派发。API Key 仅存于 `~/.config/nsh-one/llm.json`（0600）。
- **M3**：已完成 — 全局 `⌥⌥` 热键、置顶 Edge HUD 浮窗、Point at it 框选截图、本地 STT、
  权限探针与系统设置深链。需在系统设置中授予对应隐私权限后才能使用敏感能力。
- **M4**：已完成 — 设备双密钥 / AES-256-GCM E2EE、配对与密钥轮换、签名命令防重放、
  自托管 `ons-relay` + 纯出站 `ons-connector`、分段文件加密、iOS/移动伴侣端界面。
  生产部署请把 Relay 放在 TLS 反向代理或内网后。
