# One 产品与技术拆解（getone.one）+ Rust/NSH 复刻说明

## 1. 定位：不是 Coding Agent，也不是 IDE

One 是面向“并行运行多个 CLI Coding Agent”开发者的 **Agent UX & Control Plane**：
它不替代 Claude Code / Codex / OpenCode，而是把所有终端里的 Agent 收敛成统一的
**状态面 + 收件箱 + 跨端控制通道**。核心痛点是吞吐瓶颈不在模型，而在人：
多个终端窗口之间切换、寻找“哪个 Agent 正卡在等待审批/回答”。

### 三层解耦架构

| 层级 | 职责 | One 的实现 |
| --- | --- | --- |
| 交互与调度层（One） | 状态聚合、键盘/语音收件箱、Visual Recap、跨端同步 | macOS 桌面端（Edge Toolbar / Notch 态）、iOS/iPadOS、手机浏览器 Remote、Linux Headless Connector |
| 终端运行时层（Runtime） | 持久 PTY、Agent 状态机 `working/blocked/done/idle/unknown`、键入与读屏 | 默认绑定 Rust 单二进制 **herdr**（UDS JSON 协议）；兼容 Rex / Orca / CMUX，普通终端可一键迁移 |
| 底层执行层（Agents） | 实际读写代码、跑测试 | 直接沿用用户的 Claude Code、Codex、OpenCode、Pi、Omp、Amp、Grok、Antigravity 与订阅，不魔改 |

### 关键工程决策

- **状态来自运行时**：`herdr` 通过官方 hook（`pane.report_agent`）与
  agent detection manifest（终端底部缓冲区规则）严格区分 `blocked` 与 `idle`，
  并把状态逐级汇总到 pane → tab → workspace。
- **对话内容来自 Agent 本地会话文件**：不解析 ANSI 流，直接读取
  `~/.claude/projects/**/*.jsonl`、`~/.codex/sessions/**/*.jsonl` 等；
  回复则通过运行时把文本/按键写入目标 PTY。
- **绝不自主循环**：一次路由只执行一次派发并返回 Receipt，然后停止。

## 2. 六大功能模块与复刻映射

### 2.1 Edge Toolbar 与 Notch 态
- 产品：贴边浮窗，每个活跃 Agent 一个颜色圆点：蓝 `working`、琥珀 `blocked`、
  绿 `done`、灰 `idle/unknown`；点击直接切换 Agent。
- 复刻：`src/OneApp.tsx` 右侧 Edge Rail，读取 `One.snapshot()`，
  颜色由 `STATUS_COLORS` 映射，点击 `selectAgent`。桌面窗口采用自定义隐藏标题栏。

### 2.2 键盘优先 Inbox + Visual Recaps
- 产品：权限审批、选择题、完成汇报统一队列；`1/2/3` 回复、`J/K` 切换、`E` 归档；
  每次回复先进入 **1.5 秒缓冲**，`Esc` 撤回（Take it back）。
- 产品：Recap 把冗长操作压缩为高密度卡片（如 `2,400 ms → 310 ms · ↓87%`），
  附最多 2 个可点击 Next Steps；Claude Code / Codex 可自带 Recap，其它 Agent 后台摘要。
- 复刻：
  - `src/store.ts` 中的 `queue()` 过滤 `blocked/done`，按阻塞优先排序；
  - `pending` 状态 + `setTimeout(1500)` 实现撤回缓冲，`Esc` 调用 `cancelPending()`；
  - `parseOptions()` 从 `pane.read` 输出识别 `1. Yes / 2. Always / 3. No`；
  - Rust `recap.rs` 在本地做 1,500 字符截断、Secrets Redaction、指标与 Next Steps 提取，
    结果持久化到 `~/.config/nsh-one/state.json`；`InboxView` 渲染 ReCap 卡片与可点击 Next Steps。

### 2.3 Chat 与 Terminal 双视图
- 产品：Chat 读 Agent 本地持久化会话；Terminal 读 `herdr pane.read`；两视图都能回复。
- 复刻：`AgentView.tsx` 顶部 Chat/Terminal 切换：
  - Chat：Rust `One.session(kind, id, cwd, 120)` 解析 Claude Code / Codex / 通用 JSONL；
  - Terminal：Rust `One.readPane(paneId, 180)` → `pane.read source=recent_unwrapped`；
  - 底部 composer 统一走 `agent.prompt`（`!` 开头的 shell 命令强制二次确认弹窗）。

### 2.4 常驻化 Bots
- 产品：任意 Agent 点击 Make permanent 变为 Bot，独立名字/头像，固定在 Bots 分组可 Pin；
  终端退出甚至远端 Linux 重启后仍保留并可重新唤醒。
- 复刻：`state.bots` 持久化于 `~/.config/nsh-one/state.json`；Sidebar 的 Bots 分组
  显示在线/睡眠状态，支持 Pin 切换与移除；在线 Bot 可继续接收回复。

### 2.5 语音/文本 Router 与 Point at it
- 产品：全局双击 `⌥⌥` 唤起，拖拽框选屏幕区域后语音/文本下达意图；
  路由模型结合截图 + 各 Agent 近期状态与终端尾部，决定发给已有 Agent 或新建。
- 复刻状态：键盘/文本路由与 `!` 危险命令确认已实现；全局热键、框选截图、本地 STT
  与 BYOK 模型路由属于 M3/M2 后续接入点（NSH 目前未暴露全局热键/截图原语，
  需 macOS 平台层 Rust 扩展）。

### 2.6 Remote 与 Linux Connector
- 产品：Mac 生成二维码配对 iPhone/iPad/手机浏览器；Linux Connector 主动向外连接 Relay，
  无需开放入站端口，Mac 休眠/关机仍可操控 Linux 上 herdr 中的 Agent（最多 8 台）。
- 复刻状态：本地单机控制面已完整；出站 Connector 与 Relay 协议属于 M4。

## 3. 安全、加密与本地存储设计

- **设备双密钥信任链**：每台设备（Mac/iPhone/浏览器/Linux）各生成一对命令签名密钥
  和一对内容密钥封装密钥；Apple 设备私钥锁定 Secure Enclave，不可导出。
  新设备必须由已信任 Mac 展示含公钥的 QR 或比对 16 位校验码并手动 Allow 签名批准，
  Relay 无法伪造设备。
- **E2EE 与密钥轮换**：每台运行 Agent 的机器维护独立 **AES-256-GCM Content Key**，
  逐一加密分发给已批准设备；设备被移除后立即轮换。每条远程命令携带
  设备签名 + 时间戳 + 唯一 Command ID，目标机三项校验通过才执行。
- **高危命令二次确认**：`!` 开头的消息直接作为 shell 输入；移动端强制弹窗确认，
  未确认目标机拒收。本复刻在桌面端也加入了确认弹窗 + 1.5 秒撤回缓冲。
- **外发脱敏（Secrets Redaction）**：本地先替换 API Key、Token、私钥块、URL 密码、
  `key=value` 凭据为 `••••••••`；Recap 远端上下文上限 1,500 字符。
  实现见 `ext/ons-native/src/redact.rs`。
- **文件传输**：≤ 5 MB 走 E2EE 消息体；> 5 MB 使用一次性密钥加密上传临时存储，
  目标机拉取后立即销毁（最长保留 24 小时）。
- **本地存储**：One 使用 `~/.config/one`（早期 `~/.config/agentpill`）；
  本复刻使用 `~/.config/nsh-one/state.json`（原子写入：临时文件 + rename）。

## 4. herdr Socket API 协议（实际对接）

- 入口：Unix Domain Socket，默认 `~/.config/herdr/herdr.sock`；
  支持环境变量 `HERDR_SOCKET` / `HERDR_CONFIG_PATH`（同目录 `herdr.sock`）。
- 线协议：newline-delimited JSON。
  - 请求：`{"id":"ons-1","method":"session.snapshot","params":{}}`
  - 成功：`{"id":"ons-1","result":{...}}`
  - 失败：`{"id":"ons-1","error":{"code":"invalid_request","message":"..."}}`
  - 关键实测语义：**普通请求连接是一次性的**（服务端回复后关闭连接），
    因此每个 RPC 使用独立连接；`events.subscribe` 使用长连接单独接收事件流。
- 全量同步与断线恢复（Rust `herdr.rs`）：
  1. 启动时 `session.snapshot` 建立权威缓存；
  2. 后台线程建立独立连接发送 `events.subscribe`；
  3. 订阅 `workspace.*`、`tab.*`、`pane.created/closed/updated/exited`、
     `pane.agent_detected`、`layout.updated`，以及按当前每个 pane 的
     `pane.agent_status_changed`（该类型必须带 `pane_id`）；
  4. 任意事件到达即刷新 `session.snapshot` 缓存；出现 `events_lost` 时重连并重订阅；
  5. UI 每 1.4s 读取缓存，保持低开销与最终一致。
- **Herdr.app 双数据源**：Herdr.app 使用独立的 `~/.config/herdr-app/herdr-app.sock` 与 `hc` 管理的 herdr-core
  终端（`spaces/tabs/panes/terminals`），而不是 `~/.config/herdr/herdr.sock`。复刻同时读取
  `hc ls --json` 与 `hc get <address>`，把 `app:"claude-code"` 等终端按其 `status` 合并进 `session.snapshot`
   的 `agents/panes`（`pane_id = hc:<address>`、`source = herdr-app`），并通过 `hc read/send/keys` 实现终端读取与回复；
   会话文件缺失 ID 时按 cwd 匹配最新 Claude Code 会话；`hc` 缺失或禁用（`NSH_ONE_DISABLE_HC=1`）时自动退回单 herdr 源。
- 使用到的控制原语：
  - `agent.list` / `agent.get` / `agent.explain`
  - `agent.prompt {target,text}`：Agent 处于 `blocked` 时 herdr 返回 `agent_blocked`，防止错发；
  - `agent.send_keys {target,keys:[...]}`：逻辑按键 `1/2/3/enter/esc`；
  - `agent.start {name,kind,pane_id,args}`；
  - `agent.focus {target}`；
  - `pane.read {pane_id,source:"recent_unwrapped",lines}`：终端尾部，用于卡片预览与选项提取；
  - `session.snapshot`：agents/tabs/workspaces/panes/layout 全量状态。

## 5. Rust + NSH（Mixed 模式）实现

```text
App.tsx                     NSH Window 入口
src/
  OneApp.tsx                TitleBar / 布局 / Edge Rail / 1.5s 撤回 Toast / 全局快捷键
  Sidebar.tsx               Inbox 入口、Bots 分组、Agents 列表、连接状态
  InboxView.tsx             键盘优先队列卡片、审批选项、Visual Recap & Next Steps
  AgentView.tsx             Chat/Terminal 双视图、Composer、shell 确认
  SettingsPanel.tsx         运行时诊断、BYOK AI 设置、安全姿态、快捷键、Rust 原生接口清单
  RouterPanel.tsx           文本 Router：意图输入、路由决策、一次派发 / 新 Agent
  store.ts                  信号状态、轮询、撤回缓冲、Bots、归档、持久化
  model.ts                  类型、状态色、选项解析、路径/Recap 辅助
  components.tsx            基础 UI 组件
ext/ons-native/
  Cargo.toml
  src/lib.rs                #[native_module("ons-native")] 导出 One 模块
  src/herdr.rs              herdr UDS RPC + events.subscribe 后台 watcher
  src/session.rs            Claude Code / Codex / 通用 JSONL 会话解析
  src/redact.rs             本地 Secrets Redaction（密钥/Token/私钥/URL 密码/kv）
  src/recap.rs              1500 字符截断 + 指标/Next Steps 启发式 Recap
  src/store.rs              ~/.config/nsh-one/state.json 原子持久化
```

### 关键数据流
1. UI 启动调用 `One.loadState()` / `One.info()` / `One.refresh()`；
2. `One.snapshot()` 返回 watcher 缓存（`ok/connected/version/protocol/events/snapshot`）；
3. Inbox 对队首 `blocked` Agent 调 `One.readPane()` 获取尾部并解析选项；
4. 按键 `1/2/3` → `pending`（1.5s）→ 超时后 `One.sendKeys(name, ["1"])`；
   Chat 回复 → `pending` → `One.sendPrompt(name, text)`；
5. 回复成功后写入 `history/archived`，刷新 snapshot 与会话/终端数据；
6. Done 卡片调用 `One.recap(agent,cwd,tail)` 立即生成脱敏本地 Recap；若已配置 BYOK provider，
   后台异步调用 `One.aiRecap()` 生成结构化 Recap（标题/摘要/指标/Next Steps）并回写 `state.recaps`，
   失败时保留本地 fallback 并把原因显示在卡片上；
7. Router 面板由 `⌘⇧R` 或按钮打开：`One.routeIntent(intent, context)` 将脱敏后的意图与每个
   Agent 的状态/cwd/终端尾部（每台最多 600 字符）交给模型或本地规则，只返回一次
   `send / new_agent / ignore` 决策；Dispatch 进入 1.5s 撤回缓冲后由 herdr 派发，
   `new_agent` 通过 `One.freePane()` 找到空闲 pane 并 `One.startAgent()`；
8. M3 原生体验：
   - `One.startHotkey()` 启动后台 CGEventTap 监听 flagsChanged，两次 Option 按下间隔 <=380ms
     推入 `hotkey_double_option` 事件；UI 每 500ms `One.pollPlatformEvents()` 收到后打开 Router；
   - `One.platformStatus()` 返回 Accessibility / Screen Recording / hotkey / STT 状态；
     `One.openPermissionSettings(kind)` 打开对应 System Settings 隐私面板；
   - `One.captureRegion()` 调用 `screencapture -i -x` 框选截图到 `captures/point-<ts>.png`，
     Router 面板显示本地预览并作为 Point at it 上下文；
   - `One.sttPrepare()` 首次按需用 `swiftc` 编译 `~/.config/nsh-one/bin/ons-stt`，
     `One.speechListen(5)` 录音并用 macOS Speech 本地转写后写入 Router 输入框；
   - 独立 `<Window id="edge" kind="overlay" level="floating" transparent taskbar={false}>`
     渲染 `EdgeBar`，按显示器可见区域贴在屏幕右侧，颜色圆点与主窗口同步，点击可选中并聚焦主窗口；
9. M4 跨端与自托管 Remote：
   - `security.rs`：每设备生成 Ed25519 命令签名密钥 + X25519 内容密钥封装密钥；
     host 维护独立 AES-256-GCM Content Key；用 X25519 ECDH + HKDF-SHA256 派生密钥逐设备封装；
   - 配对：两端公钥参与计算 16 位配对码（4 组 4 位），已信任 Mac 校验配对码后用
     Ed25519 签出信任证书并分发 wrapped content key；
   - 轮换：`One.remoteRemoveDevice()` 移除设备后递增密钥版本、生成新 Content Key，
     并对剩余已批准设备重新封装；
   - 远程命令 envelope：`{commandId, deviceId, timestamp, payload, signature}`，
     payload 为 AES-256-GCM 密文；目标机校验设备批准列表、签名、±5 分钟时钟窗、Command ID 防重放；
   - `ons-relay` 维护 connector 注册表与 requestId 回程路由；`ons-connector` 只主动外连
     Relay，收到 command 后验签解密，通过本地 herdr UDS 执行 `snapshot/list/prompt/send_keys/
     read/pane_read/start_agent/focus`，再把响应加密回传；不开放任何入站端口；
       - `MobileApp.tsx`：同一套 store/Inbox/Agent/Router/Settings/Overlays 在 iOS 上以
     全屏 + 底部 Tab + Agents 抽屉运行；`App.tsx` 根据 `platform.desktop` 在桌面双窗口与移动端之间切换。

## 6. 里程碑完成情况

| 里程碑 | 范围 | 本仓库状态 |
| --- | --- | --- |
| **M1 核心底座** | herdr 客户端（snapshot/subscribe/send_keys/prompt/pane.read）、本地会话解析、持久化、键盘 Inbox、双视图、Edge Toolbar | **已完成并测试**（含 mock 无关的真实 herdr 联调与本机 headless UI 测试） |
| **M2 智能路由与 Recap** | 本地脱敏器、Recap 引擎、Next Steps、BYOK LLM 客户端与路由 | **已完成**：支持 OpenAI / Anthropic / OpenRouter / 本地 `claude -p`；API Key 存 `~/.config/nsh-one/llm.json`（0600，不回传 UI）；结构化 AI Recap + 本地 fallback；Router 面板一次派发并带 receipt；密钥脱敏与上下文上限贯穿全部出站 Prompt |
| **M3 macOS 原生体验** | 全局双击 ⌥⌥、边缘置顶浮窗、框选截图 Point at it、本地 STT | **已完成**：CGEventTap 监听双击 Option；NSH overlay 独立浮窗（置顶/透明/无任务栏）；`screencapture -i` 框选截图；内嵌 Swift Speech + AVAudioEngine 本地识别；权限探测与系统设置深链 + 设置页状态面板 |
| **M4 跨端与自托管 Remote** | 设备双密钥 + AES-256-GCM E2EE、Linux 出站 `ons-connector`、iOS 伴侣端 | **已完成**：Ed25519 签名 + X25519 密钥封装 + AES-256-GCM 内容密钥；16 位配对码 + 信任证书；设备移除即轮换内容密钥并重封装；签名/时间戳/Command ID 防重放；`ons-relay` 自托管中继 + `ons-connector` 纯出站连接器；iOS/移动端同一套 TSX 伴侣界面；分段文件加密传输 |

## 7. 验证结果

```sh
nsh check   # Rust 声明生成 + TSX 类型检查通过
nsh test    # Rust 23 个单测 + 1 个 Relay/Connector 端到端集成测试 + NSH headless UI 6 个流程 = 30 passed
swiftc -O -o /tmp/ons-stt ext/ons-native/swift/ons-stt.swift && /tmp/ons-stt --check
cargo build --manifest-path ext/ons-native/Cargo.toml --bins   # ons-relay + ons-connector
```

已验证行为：herdr 实时连接与版本/协议读取、Inbox 队列与选项解析、
`1` 触发 1.5s 撤回缓冲、`Esc` 取消发送、`J` 切换 Done 卡片、`E` 归档、
Visual Recap/Next Steps 展示、`!` shell 二次确认、Settings 诊断面板、状态持久化、
BYOK 设置界面（不泄露 Key）、Router 意图路由（本地规则）与一次派发 / 撤销流程、
M3 权限设置页（Accessibility / Screen Recording / Speech / Microphone）、Edge HUD 悬浮窗口、
Point at it 与 Voice 控件、Swift STT 助手 `--check` 编译与运行、
M4 密码学单测（密钥派生/封装/AES-GCM 篡改/配对码/证书/签名/时间窗/重放拒绝）、
Relay+Connector 端到端往返与重放拒绝、Remote 设置界面设备配对/E2EE 往返/签名命令/轮换、
iOS 伴侣端界面测试。

> 开发进度（2026）：M1、M2、M3、M4 均已实现并提交。M3 敏感能力需要用户授予 Accessibility / Screen Recording / Microphone + Speech Recognition 权限；M4 的 Relay 为裸 TCP 换行 JSON，生产部署请置于 TLS 反向代理或 Tailscale 内网，并在两端保持时钟同步。


## 8. 与已安装 One（v0.5.4 / build 489）的对齐记录

通过检查 `/Applications/One.app` 资源、`~/.config/one`（`agents.json` / `recaps.json` / `memory.md` / `activity.json`）、
`~/Library/Preferences/com.kyzo.one` 默认设置与 App 二进制文案，对齐了以下功能与 UI/UX：

- **窗口与 Pill**：One 主 Inbox 窗口历史尺寸为 980×680；Pill 原点在屏幕右上角（`OnePillOriginV4 = {x:1615,y:10.5}`）。
  复刻将主窗口调整为 1040×720 起、最小 860×560，并把 Edge HUD 改为右上角水平 Pill（Logo + 状态圆点 + 摘要 + Inbox 入口）。
- **信息架构**：侧栏新增 One 同款导航 `Inbox / Agents / Machines / Memory`，Agents 按项目/文件夹分组并显示
  Recap 线程标题（如 `General Assistance`）、搜索框 `Find agents or folders`、Bots 分组；新增独立 Agents 看板、
  Machines 页面、Memory 页面（`~/.config/nsh-one/memory.md`，可编辑 User / Projects / Agent aliases / Learnings /
  Agent map，并支持 `Sync from agents`）。
- **Inbox 卡片**：对齐 One 的卡片语义：问题卡显示 Agent 待确认问题、带 `Recommended` 标注与推荐理由的选项；
  完成卡按 Recap schema 渲染 typed lines（`done/info/question/action/warning/error/waiting` + 图标）、指标、完成概率条、
  `NEXT STEPS` 建议按钮。空态文案对齐 One：`All clear, for now.` / `Inbox zero, without lifting a finger.` /
  `Agents that need you wait here.` 等。
- **Settings**：重构为 One 风格的分类标签：`General`（Appearance 文本缩放 100%/120%/System、Sound 开关、Talk ⌘D、
  herdr 运行时、快捷键）、`Recaps & AI`、`Native`、`Machines & Security`；底部保留全局操作条。
- **Agent 页**：Bots 支持 `Back to ordinary agent`（对齐 One 文案），主标题使用 Recap 线程标题，Agent 名作为标签；
  新增 ⌘D 应用内 Talk 快捷键（与全局双击 ⌥⌥ 并存）。
- **Recap 后端**：`recap.rs` 与 `llm.rs` 输出对齐 One recap schema 的 `items[{kind,text}]` 与
  `completionProbability`，UI 与演示数据同步使用。
- **移动端**：`MobileApp` 对齐为 `Inbox / Agents / Talk / Settings` 触控 Tab，复用同一套 Inbox、Agents、Machines、
  Memory、Router、Settings 与 Overlays。
- **未完全对齐项**：One 的完整 AppKit 主题/浅色外观、Travel postcard 像素头像库、原生 onboarding 流程、账号/订阅与
  One Cloud、CMUX/Rex/Orca 专有适配、Voice Realtime 与 Electron/AppKit 级动效暂未逐像素复刻。


### 与 One 对话详情截图对齐（第二批）
- 配色由蓝色控制台转为 One 的中性石墨灰体系：主背景 `#1C1C1E`、侧栏 `#252527`、卡片 `#2B2B2E`、
  边框 `#3A3A3D`、主按钮浅色反白；状态色只用于圆点/图标与语义提示。
- 侧栏改为 One 的状态分组收件箱：`Needs you / Finished / Working / Quiet`，行内包含 Agent 图标、
  状态角标、Recap 线程标题、摘要、项目名与状态；底部保留 `⚙ Settings · ⌘,`。
- 对话详情页：全宽圆角消息块（等宽字体、可选中复制）、时间戳、Recap 卡（用户提问 Pill、圆形语义图标
  `done/question/info/action/warning/error/waiting`、Next steps 全宽编号行、`Focus terminal` /
  `Back to Inbox` 操作行）、圆角 Composer（`＋`、输入框、`🎙`、圆形发送箭头）及底部元数据行
  `项目 | 类型 | Herdr app/herdr 来源`。
- Inbox 完成卡同步改为圆形 Recap 图标与全宽 Next steps 行；`Done` 状态文案对齐为 `Finished`。


## 9. ons-relay v2：参考 alma-relay 的 Web/Mobile 远程控制

对照 `/Users/sternelee/Downloads/alma-relay-main` 的架构（单端口、桌面/Connector 主动外连、客户端经 HTTP/WS 访问、
无落盘、`/healthz`、注册令牌、内存路由）实现：

```text
ons-connector (Claude/Codex/Herdr.app machine) ──outbound WSS /agent──▶ ons-relay
                                                                         ▲
                                       HTTPS/WSS /ws + GET / (Web UI) ───┘ desktop / phone browser
```

### Relay 能力
- 单端口同时服务 `GET /`（内置 HTML/CSS/JS，无外部依赖）、`GET /healthz`、`GET /api/hosts`、`WS /agent`、`WS /ws`。
- `--token` / `ONS_RELAY_TOKEN` 访问密钥：Connector 在 `register` 帧提交，Web 客户端用 `?token=` 或
  `{t:"auth"}` 登录；错误返回 `auth_required` / `4401`。
- 内存中保存每台机器的 `online`、`lastSeen`、最新 `snapshot`、客户端订阅过滤和 `requestId → client` 路由；
  不写磁盘。Connector 断线保留最后快照并在重连后替换旧连接（close 4000）。
- 同时路由两类命令：
  1. Web/手机明文 command（Relay token + TLS 保护）：`snapshot / messages / read / prompt / send_keys / focus / list`；
  2. 原生设备 E2EE envelope：Connector 校验 Ed25519 签名、±5 分钟时间窗、Command ID 防重放，AES-256-GCM 解密后执行并加密回包。

### Connector 能力
- 以 WebSocket 客户端主动连接 `ws://` 或 `wss://`（`wss://` 通过系统 `openssl s_client` 隧道，避免打包 TLS 栈）；
  也接受 `http(s)://host:port` 归一化。断线自动重连。
- 注册后立即启动状态推送线程，每 2 秒调用 `herdr::snapshot()`（同时合并 herdr CLI 与 Herdr.app/hc 终端）发送
  `{t:"status", hostId, snapshot}`。
- 新增 `messages` 动作：解析当前 Agent 的 Claude Code / Codex 本地会话 JSONL 返回真实对话（按 cwd 回退最新会话）；
  `read` 同时支持 herdr `pane.read` 与 `hc read`；`prompt/send_keys/focus` 自动按 `hc:<address>` 路由到 Herdr.app。

### Web / Mobile UI
- 响应式深色 One 风格界面：顶部机器选择器 + 连接状态；左侧按 `Needs you / Finished / Working / Quiet` 分组的 Agent 列表；
  右侧 Chat / Terminal 双视图、可选中文本、阻塞时解析终端编号选项作为快捷按钮、底部圆角 Composer 回复框。
- 直接打开即用：手机浏览器无需安装 App；桌面宽屏为双栏，`@media (max-width:780px)` 自动切换为上下布局和触控尺寸。
- 验证：`tests/m4_remote.rs` 端到端覆盖 Web UI / `/healthz`、Connector 注册、明文 `echo/snapshot/read/prompt`、
  签名加密命令解密以及重放拒绝；本机冒烟验证 Relay 在线列出 `nanoterm-93 / test-t5r / haha-t5s / rpi-extension-t104`。


## 10. 多端适配（原生桌面 / iOS 伴侣 / Web / 手机浏览器）

- **统一 Relay 数据面**：浏览器、手机浏览器、NSH 原生桌面端与 NSH iOS 移动伴侣端都可连接到同一个
  `ons-relay`；Connector 只需主动外连一次，所有客户端共享在线状态与最新快照。
- **原生端远程模式**（`src/store.ts` + `src/MachinesView.tsx`）：
  - 新增 `relayUrl / relayToken / relayHosts / relayHostId / relayState / relayError` 信号；
  - 使用标准 `WebSocket` 连接 `ws(s)://relay/ws?token=…`，自动重订阅、2 秒重连、host 切换；
  - 收到 `hosts/status` 后转换为与本地 herdr 相同的 `SnapshotEnvelope`，因此 Inbox、侧栏状态分组、
    Agents 看板、Agent 对话页、Recap/Next Steps 与 1.5 秒撤回缓冲全部复用同一套 UI；
  - 远程动作：`messages`（本地会话 JSONL）、`read`（终端尾部/阻塞选项解析）、`prompt`、`send_keys`、
    `focus`；远程状态下不再调用本机 herdr/Rust 数据接口；
  - Machines 页 `Remote Relay · Web & Mobile client` 卡片支持 URL / Access Key 输入、连接/断开、
    多 host 切换、状态与错误展示；配置持久化到本地 state。
- **移动端布局**：iOS 伴侣端保留底部 `Inbox / Agents / Talk / Settings` 触控 Tab 与安全区适配，
  远程模式下头部显示 `relay · <host> · N agents`；Machines 页面经由 Agents 顶部入口进入。
- **验证**：NSH headless 测试覆盖 Relay 卡片；使用真实 `ons-relay + ons-connector` 与 `network: "live"`
  的临时测试确认原生端可连上 Relay 并看到远程主机 `Local Smoke` 及 `nanoterm-93` 等远程 Agent。


## 11. 会话内容与 CLI/Chat（借鉴 herdr-over9k）

参考 `herdr-over9k` 的 `over9k-chat/chat.py`、`main.js` 与 `prompts.py`，将 One 的会话解析和呈现
从“终端 ANSI 抓取 + 平面消息”升级为“结构化会话 + 富 Chat”：

- **Rich session**（`ext/ons-native/src/session.rs`）：
  - 统一输出 `{ ok, source, harness, path, size, earlier, context, meta, controls, messages }`；
  - 消息保留兼容字段 `role/text/ts`，并新增 `blocks`：`text` / `thinking` / `note` / `tool`；
  - Claude Code：跳过 sidechain/isMeta/synthetic，把 `tool_result` 回填到对应 tool block 的
    `result/error/pending`，支持 `queued_command`、`<command-name>` slash 包装、`<hc>` 去掉包装、
    `compact_boundary`、`permission-mode`、`ai-title`、`gitBranch`、`model`、`usage` context、
    `/model` `/effort` 输出更新元数据；
  - 工具自然语言化与文件卡片：Bash/Read/Edit/MultiEdit/Write/Grep/Glob/WebFetch/WebSearch/
    Agent/Task/TodoWrite/ExitPlanMode/AskUserQuestion/Skill/ToolSearch/SendUserFile/mcp__*，
    文件卡片包含 path/name/kind/lang/lines/text/diff；
  - `meta` 包含 model/model_id/effort/mode/branch/cwd/version/title/cache_at/cache_ttl_secs/context；
    `controls` 提供模型（优先读取 Claude model catalog）、effort、mode（Shift+Tab 循环）；
  - Codex 也支持文本、reasoning、function_call/function_call_output 工具块与模型/cwd 元数据；
  - 新增 `chat_commands(kind, cwd)`（内置命令 + 项目/个人 commands + skills + plugins）与
    `project_files(cwd)`（git ls-files，回退 walk）；Connector 增加 `commands`/`files` 远程动作。
- **CLI | Chat UI**（`src/ChatView.tsx`、`src/AgentView.tsx`）：
  - 用户消息右对齐气泡，assistant 回复按 Markdown 渲染（标题、列表、有序列表、引用、粗体、
    行内代码、fenced code），整段 parent `View selectable` 保持可复制；
  - `Thought` 折叠、连续工具调用合并为 `N steps · 最新步骤` 折叠组，文件卡片展示 diff 红绿行与代码；
  - 底部解析终端工作行（`✻ Thinking… (2m 5s · ↓ tokens)`、Tip 行）显示 WorkingRow；
  - Composer 展示 model/effort/mode 可点击标签菜单、context token、cache 倒计时、cwd/branch；
    `/` 命令与 `@` 文件补全菜单；模型/effort 直接发送 `/model {}` `/effort {}`，mode 按选项差
    发送对应次数 Shift+Tab，并可通过 Relay 远程执行。
- **Slash command 支持细节**（`src/composer.ts` + `ChatView.tsx` + `store.ts`）：
  - 后端命令目录带 `args` / `kind`：Claude 内置命令参数提示、frontmatter `argument-hint`/`args`、
    skill/plugin/command 来源分类，Codex 也给出内置命令；
  - 纯函数匹配器：命令按前缀 → 子串/描述/参数匹配；文件按 basename 前缀 → 路径包含 → 模糊子序列；
  - 菜单支持 `↑/↓` 循环选择、`Tab/Enter` 补全、`Esc` 关闭、悬停/点击选择、加载中与无匹配提示；
  - `/model ` `/effort ` 打开参数菜单并勾选当前值；完整命令名 Tab 补空格，Enter 直接执行；
  - 斜杠命令跳过 1.5s 撤回缓冲立即发送，普通回复仍保留撤回；远程 Relay 走 `prompt` 动作；
  - UI 测试覆盖菜单展示、`/mo` Enter 补全、`/model` 参数方向键选择、`/clear` Tab 补全、`@src/A`
    匹配与 Esc 关闭。
- **验证**：Rust 单测覆盖 rich Claude 工具/思考/结果/context、Edit diff 文件卡片、命令参数与项目文件；
  `nsh test` 覆盖 CLI/Chat 切换、工具步骤折叠、文件卡片、模型/context 元数据、slash/@ 交互与原有体验。


## 12. 图片/媒体卡片、Timeline 与 Full session 增量缓存

- **媒体提取与卡片**（`session.rs` + `ChatView.tsx`）：
  - `extract_prompt_content` 收集用户消息中的 image block（base64 解码、MIME→扩展名、尺寸解析、
    SHA-1 去重、7 天清理），并写入配置目录 `media/`；发布 `src=file://…` + `path/name/mime/w/h/bytes`；
  - `tool_result` 中的图片块进入 tool block `images`；`file_card` 对图片文件/ SVG 写入生成 `image` 预览；
  - 前端新增 `MediaCard` / `MediaGrid`：按宽高比限制在 420×300，加载失败显示 `Image unavailable`，
    用户消息图片右对齐，工具结果与文件卡片内嵌预览；
  - Relay 远程模式通过 `resolveMediaPaths` 发送 `media` 动作，Connector 读取并返回 data URI（≤10MB），
    客户端 `mediaUrls` 缓存、`mediaErrors` 记录失败、切换 host/断开时清空。
- **Timeline**（`read_timeline` + `TimelineView.tsx`）：
  - Claude 时间线独立解析：按用户 prompt（及转发的 `queued_command`）划分轮次，记录
    `at/done/text/also/reply/edits/cmds/tools/tokens` 和最后 context；`output_tokens` 按 message.id 取最大
    后求和；Codex/generic 从 rich messages 回退生成；
  - 输出带 size/prefix 缓存；Connector 增加 `timeline` 动作，原生端增加 `One.timeline`；
  - 面板最新在上，竖线+圆点、working 高亮、点击展开 Markdown 回复和 Changed 列表；实时
    `parseLiveStats` 读取 CLI `(Xm Ys · ↓ N tokens)`，头部显示总 tokens/context；桌面右侧 332px，
    移动端底部紧凑展开，Agent 头部 `Timeline / Hide timeline` 切换。
- **Full session 增量缓存**（`ClaudeState` + `SESSION_CACHE`）：
  - 解析器重构为有状态 `feed_line`，追加时从 `offset` 读取新完整行；缓存键 `source:path`，
    用前 4096 字节前缀 + `size >= entry.size` 判定追加，否则重解析回退；
  - 返回 `total/earlier/cache/appendedBytes`，`limit=0` 返回全量；LRU 限制 64 个会话；
  - 前端 Full session 开关请求全量并显示 `Full session · N messages` 与缓存状态，可折叠回最近 120 条；
    后台轮询利用增量缓存定期刷新消息。
- **命令菜单键盘选择**：slash/@/参数菜单窗口化选中项（10 行 + 上下剩余计数），
  `↑/↓` 循环、`Tab/Enter` 补全、`Esc` 关闭；Model/Effort/Mode 选项菜单也支持 `↑/↓/Enter/Esc` 与高亮。
- **验证**：Rust 测试覆盖 `media_dims_and_data_uri`、`full_session_cache_reads_incrementally`、
  `timeline_tracks_turns_tokens_edits_and_queued_messages`；Relay 集成测试覆盖远程 `media`
  data URI；UI 测试覆盖媒体卡片说明、Full session 切换、Timeline 展开/关闭、slash 参数选择与
  Model 菜单键盘选择。`nsh test`: 44 tests, 43 passed, 1 skipped。


## 13. 系统侧边快捷面板（Edge HUD）

- 去掉原有 Agent 状态圆点，改为 4 个状态数字计数（blocked / working / done / idle，颜色区分，
  0 计数降低不透明度），保留 Logo 与 Inbox 入口。
- 独立置顶透明窗口按右侧贴边；hover 任一数字时：
  - 窗口宽度 232 → 304、高度 42 → 42 + 6 + 面板高度（48 + N×70，最大 356）向左扩展，右边缘固定；
  - 面板标题显示状态名与数量，列表按 focused → 状态优先级 → 名称排序；
  - 每行展示 coding agent kind（Claude Code / Codex / OpenCode / Pi / Antigravity / Cursor / Kimi Code）、
    Agent 名称、状态文字、最新会话标题与摘要（来自 Recap，缺失时给出 working/blocked/无 recap 回退）、
    项目名与 session id 前缀；
  - 点击 Agent 行进入对应 Chat 会话并聚焦主窗口；点击数字固定面板，再次点击同一数字进入该组第一个会话；
  - 点击 × / Inbox 或在未固定时移出窗口关闭面板。
- `src/model.ts` 提供 `codingAgentKindLabel`、`edgeStatusCounts`、`edgeAgentsForStatus`、
  `latestSessionInfo` 纯函数并有测试覆盖；UI 测试验证 edge 窗口存在且初始为 232×42。


## 14. Cloudflare Workers + Durable Objects 版 ons-relay

- 目录 `cloudflare/`：
  - `relay-core.mjs`：纯 JS 协议核心，与 Rust `ons-relay` v2 对齐：
    - 客户端 `/ws`：query token 鉴权 / `auth` 消息、`auth_required`、`invalid_access_key` 关闭 4401；
      `hosts` 推送、`subscribe` host 过滤、`command` 转发、`ping/pong`、`response` 回程（含 `__snapshot__`）；
    - Connector `/agent`：首帧 `register` 校验 token/清洗 hostId/替换旧连接（close 4000）、`registered`、
      主动发送 `__snapshot__` snapshot 命令、处理 `status` 与 `response`、断线标记 host 离线并让 pending 请求
      返回 `host_offline`；
    - host 元数据持久化到 DO storage（`host:<id>`），pending 请求可跨 DO 休眠恢复（`pending:<id>`），
      快照保留在内存并由 connector 2 秒心跳刷新；
    - HTTP `/healthz`（`edition:"ons-relay", runtime:"cloudflare"`）、`/api/hosts`、CORS OPTIONS。
  - `worker.mjs`：Worker 入口提供内置响应式 Web/Mobile UI（HTML Text module），其余路由转发到单一全局
    Durable Object `RelayDO`；`RelayDO extends DurableObject` 使用 `ctx.acceptWebSocket`（Hibernation API）
    和 `webSocketMessage/Close/Error` 事件。
  - `wrangler.jsonc`：`new_sqlite_classes: ["RelayDO"]`、HTML 规则、`RELAY` binding；token 通过
    `wrangler secret put ONS_RELAY_TOKEN` 配置。
  - `scripts/sync-ui.mjs`：从 `ext/ons-native/web/index.html` 同步 UI；`test/relay-core.test.mjs` 使用
    fake WebSocket/DO context 覆盖鉴权、注册、快照、命令回程、订阅过滤、重连替换、离线 pending 失败。
- 验证：`node --test` 4 项通过；`wrangler deploy --dry-run` 打包通过；本地 `wrangler dev` + 真实
  `ons-connector` 注册并推送快照，`/healthz` 与 `/api/hosts` 正常。


## 15. 桌面端/移动端内置 Connector（Share this device）

- Store 新增 `publishState / publishError / publishHostId / publishName` 与 `startPublish / stopPublish /
  togglePublish`；设置持久化 `publishEnabled / publishHostId / publishName`，应用启动时若开启则自动恢复共享。
- 应用内发布连接：把 Relay URL 规范化到 `ws(s)://.../agent`（支持 `/ws` 自动替换），发送
  `{t:"register", hostId, name, token, proto:2, capabilities}`；收到 `registered` 后每 2 秒发送本机 `status`
  快照，并响应 relay 的 `__snapshot__` 命令；断线 2 秒自动重连，token 错误停止重连。
- 命令处理直接调用本地 Rust 控制面（`One.snapshot/refresh/session/readPane/timeline/chatCommands/projectFiles/
  mediaUrl/sendPrompt/sendKeys/focusAgent/startAgent`），动作与 Rust `ons-connector` 对齐：
  snapshot/list/echo/media/commands/files/pane_read/messages/timeline/read/prompt/send_keys/focus/start_agent；
  未知动作与 E2EE envelope 返回明确错误。新增 Rust 导出 `One.mediaUrl(path)`。
- 本地数据源保护：新增 `localSnap` 独立记录本机快照，`showLocalSource / remoteMode` 区分数据源；
  relay 连接始终保留 `This device`（持久化 `relayHostId:"__local__"`）host chip，默认不覆盖本机 agents，
  仅在用户显式选择远端 host 后 `applyRemoteSnapshot` 才覆盖 `snap`，且命令/媒体/Timeline 路由按 `remoteMode`
  选择本地 Rust 或 relay 路径；断开查看端时恢复本机快照与本地默认源。
- UI：Machines 新增 `Share this device · Desktop connector` 卡片（host id、display name、状态 pill、
  Share this device / Stop sharing、发布说明与错误提示）；RelayClientCard 文案更新为查看端并指向下方共享卡片。
- 验证：UI 测试覆盖发布卡片与空 URL 错误；本地 `wrangler dev` + headless 桌面 App 联调确认桌面作为
  connector 注册成功、`/api/hosts` 出现 `desktop-smoke` 与本地 agent 快照，远端 `/ws` 发 `snapshot` 与
  `commands` 得到 `ok:true` 且返回 agent 数与 114 条命令。


## 16. Recap 卡片显示修复

- 终端尾部 Recap 会混入 Claude Code 启动横幅（`▐▛███▜▌` 等 ASCII logo、`Claude Code v2.1.348`、
  `auto · routing group · API Usage Billing`、cwd 行），合并成一句话后在卡片里表现为 logo 上下拆分乱码。
- `recap.rs` 新增 `is_terminal_chrome` 过滤 block glyph 行、Claude Code 横幅行和裸 cwd 行，并新增 Rust 测试。
- 前端 `buildRecap` 在本机模式下优先读取会话最后一条 assistant 文本再交给 `One.recap`，仅在无会话文本时回退
  清理后的 pane 输出；检测旧版已保存 Recap 是否含 banner/block 字符并自动重建。
- Recap 卡片底部来源行改为 flex + minWidth:0 + numberOfLines:1，并只显示源文件名，避免长 JSONL 路径溢出卡片。


## 17. Herdr 双数据源与 CLI agent 名称修复

- 显示风格（本轮）：
  - `src/theme.ts`：`DisplayStyle = "default" | "frosted" | "glass"`，响应式 `C` token getters
    （高度/背景/面板/卡片/边框/输入框/终端/气泡/浮层/Edge/阴影/模糊/glassEffect/ambient 光晕）。
  - `settings.displayStyle` 持久化（兼容旧 state，默认 `default`），`store.setDisplayStyle()` 即时切换并持久化。
  - Settings → Appearance 新增三个风格选择卡（Default / Frosted / Glass，带图标与说明），选中高亮；
    `App.test.tsx` 覆盖 token 差异与 UI 切换。
  - 视觉：`OneApp` / `MobileApp` 使用主题渐变背景与环境光晕；标题栏、Sidebar、Card、Overlays、
    Settings/Router 浮层、Edge HUD、Chat composer、Timeline 等应用 `backdropFilter` / `glassEffect` /
    `glassTintColor` / 主题阴影；原本硬编码的输入框、代码块、卡片、scrim 等统一改为主题 token。
- Pi Chat / ANSI 终端 / 品牌与图标（本轮）：
  - `ext/ons-native/src/session.rs` 新增 `PiState` + `pi_root()` / `pi_pick_latest()`，按 cwd slug
    定位 `~/.pi/agent/sessions/--<cwd>--/*.jsonl`；解析 `session` / `model_change` /
    `thinking_level_change` / `message(user/assistant/toolResult)`，映射 `toolCall` → 统一
    `build_tool`（含 lowercase pi 工具名、`oldText/newText` diff、文件卡、thinking/text 块、
    usage → context）；`CacheEntry.pi` 支持增量 append；`read_timeline`/`chat_commands` 支持 pi。
  - `src/store.ts` Chat 视图本地每 1.4s 重新读取 session（增量缓存 hit/append），远端每 2 tick（2.8s）；
    新增 `terminalAnsi` signal，`One.readPane()` 返回 `{text, ansi}`，Connector 的 `read`/`pane_read` 透传 `ansi`。
  - `src/ansi.ts` 实现 SGR ANSI 解析（16/256/24-bit、粗体/暗淡/斜体/下划线/删除线/反显、重置、OSC/CSI 清理、
    行尾去空格）；`TerminalText` 在 CLI 视图渲染彩色终端。
  - 品牌：窗口标题 `Ons` / `Ons Edge`，侧栏与标题栏 `Ons`，Web 标题 `Ons Relay`，`One Memory` → `Memory`。
  - 图标：`src/icons.tsx` 基于 `nsh-icon` + `nsh-icon-lucide`，替换所有字符/emoji 图标并扩展 `Btn icon`。
  - 测试：Rust pi 解析/增量/路径定位单测；`App.test.tsx` 更新品牌与 Memory 断言并新增 ANSI 解析测试，
    14/14 通过。
- 现象：退出 Herdr.app 后在 herdr CLI 新开的 `pi`（pi-bunny）/ `claude`（ons）未显示，ons 仍显示旧的
  nanoterm `hc` 终端。原因是 `hc` 终端存活于 herdr-core，不受 App 退出影响，`merge_hc` 仍把它们并入；
  同时 herdr CLI 的 `session.snapshot` agent 记录没有 `name`，前端 `normalizeAgents` 会跳过无名 agent。
- 修复 `herdr.rs`：
  - 新增 `herdr_app_socket_path / unix_socket_live / herdr_app_running`，`hc_snapshot()` 在
    Herdr.app IPC socket 无法连接时直接跳过，避免合并遗留 hc 终端；
  - 新增 `ensure_agent_names`：对缺少 `name` 的 herdr CLI agent，按 `foreground_cwd/cwd` 项目目录 +
    agent 类型生成名称（如 `pi-bunny-pi`、`ons-claude`），冲突时追加 `pane_id` 或序号；已有名称不变；
  - `snapshot()` 在合并 hc 前调用 `ensure_agent_names`，herdr 失败回退分支同样处理；
  - `hc_focus` 复用统一 socket 路径 helper；新增 Rust 单测 `derives_names_for_herdr_cli_agents`、
    `socket_liveness_checks_listener`。
- 文档同步说明 Herdr.app 关闭时不再合并 hc 终端；调试仍可用 `NSH_ONE_DISABLE_HC=1`。


### Edge HUD 自动显示 Needs you 卡片

- `src/store.ts` 新增 `edgeAlert` signal：`observeAgentStatus` 检测到 Agent 从其它状态进入 `blocked`
  且通知未关闭时递增 alert id 并写入 `{ agent, status, at }`；不依赖系统通知权限是否 granted。
- `EdgeBar.tsx` 通过 effect 监听 `edgeAlert`，自动切到 `blocked` 分组并打开面板，无需手动 hover；
  `prioritizeEdgeAgent()` 将最新阻塞 Agent 排到列表首位，卡片以 amber 边/底高亮并显示 `NEW` 标记。
- 自动展开后 12 秒自动收起；鼠标移入面板会取消计时，移出后按原 260ms 延迟关闭；手动点击数字仍可固定，
  点击卡片进入对应 Chat 会话。Windows/多显示器 bounds 逻辑复用原有 anchor/翻转逻辑，不改变用户拖动位置。

## 18. Edge HUD 拖动与上下翻转

- `EdgeBar` 使用 NSH `desktop={{ windowDrag: true }}` 让快捷条支持原生窗口拖动；通过 `WindowRef.on("boundsChange")`
  将窗口位置映射回折叠态快捷条锚点，保存至 `state.settings.edgeX / edgeY`（`OneStore.setEdgePosition`），
  下次启动恢复，并限制在当前显示器 visibleBounds 内；`activeDisplay()` 优先按锚点所在显示器，支持跨屏拖动。
- 悬停展开时保持快捷条锚点不动，窗口向左扩展并向右对齐；新增 `edgePanelFitsAbove(barY, barHeight, panelHeight,
  areaTop, areaBottom)`：当下方空间不足且上方有足够空间时，窗口原点移到快捷条上方、根容器使用
  `flexDirection: column-reverse`，面板显示在快捷条上方；面板固定/关闭后仍以快捷条锚点定位。
- 修复 hover 抖动：`activeDisplay()` 不再在定位 effect 内读取 `win.state()`（移除 window state 回写反馈环），
  并用 `lastBoundsKey / requestedBounds` 区分程序化扩展与用户拖动，程序化 setBounds 触发的 boundsChange
  不再回写 anchor；空间不足时根据左右空间选择扩展方向（保持快捷条屏幕位置固定）。
- UI 测试补充 `edgePanelFitsAbove` 上/下翻转断言。


## 9. 与官网对齐 P0 实现（2026-12）

- **通知闭环**：`src/store.ts` 接入 NSH `Notifications`，按 `host:agent` 跟踪状态变化，
  仅在 `blocked` / `done` 转移时通知；点击 `agent:<scope>:<name>` 通知切换 relay host 并选中 Agent；
  设置持久化 `settings.notificationsEnabled`，badge 显示阻塞数；Web UI 使用浏览器 Notification API。
- **附件**：`ext/ons-native/src/attachments.rs` 解码 base64、校验 8 MB/12 MB/12 个限制、0600 写入并保留
  24h 清理；`One.sendPromptWithAttachments` 与 Connector `prompt.attachments` 把路径追加到提示词；
  Composer 提供统一文件按钮（Picker `pickFiles`，支持图片文件）、粘贴、拖拽与附件 chip；`read_file_attachment` 读取拖入的 `file:` URL。
- **Stop / Kill**：`One.stopAgent`（Escape）与 `One.killAgent`（herdr `pane.close` / `hc kill`）；
  Connector `stop_agent` / `kill_agent`；桌面 publisher 同动作；UI 带 Kill 确认弹窗。
- **Connector 运维**：配置 `connector.json` + `pair/status/doctor/unpair/update`；Linux systemd user unit；
  `ensure_herdr` 只在 socket 不存在时启动 `herdr server`；Relay 内嵌 `/install.sh`、`/i/<invite>`、
  `/v1/connector`、`/v1/connector.sha256`，安装脚本下载后校验 SHA-256、缺 herdr 时安装、自动配对并安装服务。
- **目录新建 / Bots 唤醒 / Omp**：`One.listFolders` / `One.createPane`，Connector `folders` 与无 paneId 的
  `start_agent`（自动找空闲 pane 或 split）；Router 目录浏览器；`wakeBot` 本机/远端重新启动；
  `session.rs` 的 `omp_pick_latest` 用 Pi 兼容解析器读取 `~/.omp/agent/sessions`。
- **仍受限项**：移动端语音需要 NSH 移动端音频录制 API（当前 NSH 仅提供播放）；Notch 形态需要后续单独设计；
  Rex/Orca/CMUX 与 OpenCode SQLite 导出仍需各运行时适配器。

## 19. 仍待补齐的功能点与已知缺口（2026-12-18）

> 状态说明：M1–M4 与官网 P0 主链路已完成；以下是逐项对照 `getone.one` 官网/文档后，仍未完全对齐的能力。
> 每项标注原因、涉及位置与建议验收标准，便于后续直接拆分任务。

### P0 / 核心体验缺口

1. **移动端语音输入与语音回复**
   - 现状：STT 仅在 macOS 通过 Swift Speech 本地助手实现（`ext/ons-native/swift/ons-stt.swift`、
     `One.speechListen`）；iOS/Android/Web 只能文字回复。
   - 原因：当前 NSH 仅暴露音频播放/解码 API，未提供移动端麦克风录制/转写模块；Web 也尚未接入浏览器录音。
   - 涉及：`src/RouterPanel.tsx`、`src/AgentView.tsx`、`src/MobileApp.tsx`、`ext/ons-native/src/platform.rs`。
   - 验收：移动端与 Web 可按住/点击录音，上传转写后写入 Router 或 Composer；失败时提示权限与降级文字输入。

2. **真正的一次性 Invite / 配对与设备审批流程**
   - 现状：本机 Relay token + `ons-connector pair` 可持久化并连接；E2EE 配对密码学与 16 位码在演示流程
     （`pairDemoDevice`）中验证；缺少服务端 30 分钟一次性邀请码、真实手机扫码配对、逐设备 Allow 页面。
   - 涉及：`ext/ons-native/src/bin/ons-relay.rs`、`ext/ons-native/src/bin/ons-connector.rs`、
     `ext/ons-native/src/remote.rs`、`src/MachinesView.tsx`、`src/SettingsPanel.tsx`。
   - 验收：Mac/Web 生成一次性二维码或邀请命令；手机扫码后仅在已信任设备点 Allow 才批准；移除设备后
     全部机器轮换 content key 并拒绝旧设备。

3. **系统级推送通知（应用关闭/后台）**
   - 现状：应用运行中通过 NSH `Notifications` / Web Notification API 弹窗、点击定位和 badge；
     未实现 APNs / Web Push 服务端推送与通知 token 管理，应用未运行/锁屏后台时不会收到提醒。
   - 涉及：Relay（native + Cloudflare）、移动端配对、通知设置；桌面端需签名 bundle 才能获得 macOS 通知权限。
   - 验收：手机锁屏且 App 后台时可收到“Agent 需要你/已完成”通知；点击后深链到对应 host + Agent。

4. **多运行时与普通终端适配**
   - 现状：只支持 herdr（UDS）与 Herdr.app `hc` 终端；官网还支持 Rex、Orca、CMUX，以及
     Terminal / iTerm / Ghostty 中 Agent 的探测与聚焦，并支持一键 `Move to herdr and send` 和
     “New agents start in” 设置。
   - 涉及：`ext/ons-native/src/herdr.rs`（或新增 runtime adapter 模块）、`src/model.ts`、`src/SettingsPanel.tsx`。
   - 验收：设置页可选择默认运行时；snapshot 合并各运行时 Agent；对普通终端 Agent 可聚焦/读取并按需迁移到 herdr。

5. **更多 Agent / Harness 完整支持**
   - 现状：Claude Code / Codex / Pi / Omp 已有会话解析与增量缓存；OpenCode 只有通用 fallback 与非结构化终端，
     Grok / Antigravity 缺少专门会话定位/解析，Omp/OpenCode 的 slash commands、Timeline、model/effort 控制不完整。
   - 涉及：`ext/ons-native/src/session.rs`（`locate_session`、`read_session`、`read_timeline`、`chat_commands`）。
   - 验收：各 Agent 类型都能定位 cwd 对应最新会话，解析 user/assistant/tool/diff/usage，Timeline 与 Composer 控制可用。

6. **附件能力的边界补齐**
   - 现状：支持 Picker / 粘贴 / 拖拽、8 MB 单文件 / 12 MB 总量 / 12 个、写入附件目录并在提示词中追加路径；
     Connector 缓存附件 24h 清理。
   - 缺口：官网 >5 MB 使用一次性密钥临时存储并在拉取后删除的加密大文件链路尚未接入 UI；桌面本地附件未做
     与移动/远端一致的 24h 清理；Cloudflare Worker WebSocket 单帧限制（1 MiB）下大附件未做分片上传；
     附件以“提示词路径”交给 Agent，尚未做各 Agent 的原生图片/文件附件注入或拖拽预览。
   - 涉及：`ext/ons-native/src/attachments.rs`、`src/store.ts`、`src/AgentView.tsx`、
     `ext/ons-native/web/index.html`、`cloudflare/relay-core.mjs`。
   - 验收：>5 MB 文件可分片/临时加密传输，成功落盘后删除临时数据；云端与大文件均可发送，失败时不静默。

7. **Stop / Kill 的多运行时动作**
   - 现状：herdr `agent.send_keys esc` / `pane.close`、Herdr.app `hc keys esc` / `hc kill`、远端同动作与确认弹窗可用。
   - 缺口：Rex / Orca / CMUX 的 stop/kill 适配未实现（待运行时适配器补齐）。
   - 验收：各运行时下 Stop 与 Kill 行为与官网描述一致，Kill 关闭对应 block/terminal 且保留 Bot 定义可唤醒。

### P1 / 多端与长期运行

8. **Connector 产品化安装与自更新增强**
   - 已完成：`pair/status/doctor/unpair/update/install-service/uninstall-service`、systemd user unit、
     自动拉起缺失的 herdr server、Relay `/install.sh` / `/i/<invite>` / `/v1/connector` / SHA-256 下载。
   - 缺口：尚无服务端一次性 30 分钟邀请生命周期、SSH 一键安装与“让 Agent 执行安装提示词”、
     邀请与设备指纹绑定校验、登录状态每 10 分钟探测并显示在 UI、带 release 签名的审批式自更新
     （当前为 TLS + SHA-256 校验 + 手动 `ons-connector update`）、Linux 资源限制与 linger 的实际运行验证。
   - 涉及：`ext/ons-native/src/bin/ons-relay.rs`、`ext/ons-native/src/bin/ons-connector.rs`、
     `src/MachinesView.tsx`。
   - 验收：后台生成邀请并过期失效；安装脚本输出配对失败可读原因；Inbox 出现“Update One on <machine>”
     且需用户确认后安装。

9. **多台 Mac / 主 Mac 自动切换**
   - 现状：Relay hosts 列表可手动切换，桌面可共享本机并查看远端。
   - 缺口：没有“Make this the main Mac”偏好、主 Mac 休眠时自动由其他 Mac 接管的排序/故障转移，以及
     Mac 与 Server 类型区分展示。
   - 涉及：`src/store.ts`、`src/MachinesView.tsx`、`cloudflare/relay-core.mjs`、`ons-relay` hosts 元数据。

10. **真实二维码与硬件密钥存储**
    - 现状：密码学模块为软件密钥文件，配对 UI 仍为演示/16 位码；未接入 macOS Secure Enclave、Keychain、
      iOS Secure Enclave 与浏览器不可导出密钥（WebCrypto）。
    - 涉及：`ext/ons-native/src/security.rs`、`ext/ons-native/src/remote.rs`、`src/SettingsPanel.tsx`。
    - 验收：私钥不可导出；真实 QR 包含设备公钥与一次性 secret；移除设备后旧设备无法解密新消息。

11. **Bots 完整产品化**
    - 现状：Make permanent、Pin、移除、离线点击唤醒（本机/远端 `start_agent`）可用；Bots 仍只显示首字母头像与
      固定名称，创建时未保存启动参数/模型/运行时；Server 重启后缺少自动恢复策略。
    - 涉及：`src/model.ts`（Bot 结构）、`src/store.ts`、`src/AgentsView.tsx`、`src/Sidebar.tsx`。
    - 验收：Bot 可命名、选择头像/表情、保存启动参数与默认目录；应用/服务器重启后在线恢复并可继续接收回复。

12. **Router 新建 Agent 参数与回执增强**
    - 现状：Router 可选择本机/远端目录并通过 `pane.split` + `agent.start` 新建 Agent；已有 1.5s 撤回与 toast。
    - 缺口：新建 Agent 时不能选模型/运行时/启动参数；没有持久化 dispatch receipt 历史；远端 Router 的
      context 读取仍主要依赖本机 `One.readPane`（远端模式应改走 relay `read`）。
    - 涉及：`src/RouterPanel.tsx`、`src/store.ts`、`ext/ons-native/src/bin/ons-connector.rs`。
    - 验收：远端上下文与新建 Agent 全走远端命令；Receipt 可在历史中查看；路由失败不留下半创建状态。

13. **Native / Push 语音与摘要增强**
    - 现状：本地启发式 recap + BYOK AI recap、Next steps 最多展示、标题从会话/recap 推导。
    - 缺口：未区分并解析 Claude Code / Codex 自带原生 recap 字段；自动生成并持久化会话标题；建议回复质量与
      官网“最多两条”的产品约束需核对；Claude Code / Codex 登录状态周期探测未实现。
    - 涉及：`ext/ons-native/src/recap.rs`、`ext/ons-native/src/session.rs`、`ext/ons-native/src/llm.rs`。

14. **Notch 形态（暂不考虑）**
    - 决策：按用户要求，当前不实现 MacBook 刘海形态，只保留可拖动/持久化/上下翻转的 Edge HUD。
    - 已补充：Needs you 状态转移时 Edge HUD 自动展开 blocked 分组并把新阻塞的 Agent 卡片排到首位/高亮，
      12 秒后自动收起（鼠标移入取消计时，点击可固定或进入会话）。

15. **终端回退 Chat 与历史导出**
    - 现状：Chat 读本地会话 JSONL；CLI 读 ANSI 终端；没有会话文件时 Chat 为空，只提示无本地对话。
    - 缺口：官网 Connector 在无 session 文件时会回退从终端屏幕提取对话；尚无完整终端→Chat 回退解析与
      会话导出/复制整段对话能力。
    - 涉及：`ext/ons-native/src/bin/ons-connector.rs`、`ext/ons-native/src/session.rs`、`src/ChatView.tsx`。

16. **Cloudflare Worker 对齐项**
    - 现状：`cloudflare/` 与内置 Web UI 同步，支持 host/status/command 转发、Web 通知、附件 base64、Stop/Kill；
      协议测试与 dry-run 通过。
    - 缺口：Worker 未提供 `/install.sh` / `/v1/connector` 二进制下载端点（原生 Rust Connector 由 `ons-relay` 提供）；
      Cloudflare WebSocket 帧大小限制下的附件分片；Worker 托管的 Web Push / 通知 token 服务未实现；
      部署侧 secret、自定义域名与持久化策略需按生产环境复核。
    - 涉及：`cloudflare/worker.mjs`、`cloudflare/relay-core.mjs`、`cloudflare/index.html`、`cloudflare/README.md`。

### P2 / 商业与账号（自托管可暂缓）

17. **账号体系与登录**：Apple / Google / 邮箱验证码 / Passkey、14 天会话续期、账号删除与数据清理。
18. **订阅与套餐限制**：3 天 Pro 试用、月付/年付、网页购买后桌面 Activate、账单管理；
    免费/Pro 对 Claude/Codex 原生 Recap、其他 Agent Recap 预览次数、Premium routing 与最多 8 台服务器限制。
19. **“One Remote” 官方定位差异**：官网文档明确官方手机远程只有 iPhone/iPad App、无手机浏览器版；
    Ons 额外提供 Web/手机浏览器 + Relay + Cloudflare Worker，这是有意扩展，保留即可，但需在文档中持续说明安全边界。

### 建议下一批任务顺序

1. 真实一次性邀请 + 二维码配对 + 设备审批 + 密钥轮换在真实 UI 的闭环
2. 系统级后台/锁屏推送（含通知 token 与深链）
3. 多运行时适配（Rex / Orca / CMUX / 普通终端探测与迁移）与 Stop/Kill 覆盖
4. 大附件分片/临时加密存储与桌面端 24h 清理
5. Router 远端 context / receipt / 新建参数；Bots 命名、头像与启动参数持久化
6. 移动端/Web 语音输入与 Notch 模式


## 20. Slash command / `/model` 修复（2026-12-18）

- 现象：在 Ons 输入 `/model` 回车后 Claude 终端只输出 `Kept model as auto · routing group`，
  无法切换模型；Alma 中 herdr 的 slash commands 正常。
- 原因：
  1. `acceptComposer` 在输入框正好是 `/model` 时立即发送，没有进入参数菜单，Claude 收到空参数命令；
  2. `claude_catalog()` 只读取旧的 `~/.claude/cache/model-catalog/*-cc.json`，而当前 Claude Code
     2.1.348 把模型选择列表放在 `~/.claude/settings.json` 的 `modelPicker.options`，导致选项错配为
     Opus/Sonnet/Haiku，无法发送当前网关模型 ID（如 `group/auto[1m]`）。
- 修复：
  - `session.rs` 新增 `catalog_from_model_picker()`，优先读取 `settings.json` 的 `modelPicker.options`，
    生成 `models/order`，并带回 `picker: true`；无 picker 时继续回退旧缓存与默认别名。
  - `claude_controls()` 对 picker 模式不再插入无法识别的合成 `default` 选项，`value` 保留完整模型 ID；
    模型显示名解析同时兼容 `[1m]` 后缀。
  - `src/store.ts` 的 `acceptComposer()` 遇到 `/model` 或 `/effort` 精确匹配且存在选项时，补一个空格并
    打开参数菜单；选择后按 `/<command> <value>` 发送。
  - 新增 Rust 单测 `reads_model_picker_options_from_claude_settings` 与 UI 测试
    `slash /model opens the argument picker instead of sending a no-op`。


## 21. 其他 Slash Commands 实现策略（2026-12-18）

Claude / Codex / Pi 的 slash commands 不能全部用同一种方式发送，按交互形态分为四类：

1. **直接执行 / 文本输出型**（`/status`、`/cost`、`/context`、`/doctor`、`/help`、`/todos`、
   `/clear`、`/compact`、`/review`、`/init`、`/usage` 等）
   - 通过 `One.sendPrompt`（本机 herdr `agent.prompt`）或远端 `prompt` 发送。
   - Claude 会话文件里的 `system/local_command`（`<command-name>` / `<local-command-stdout>`）现在会
     解析为 Chat 中的 user 命令消息与 assistant 输出消息，同时继续调用 `parse_local_meta` 更新
     model/effort/mode 元数据；不再只更新元数据而让 Chat 看不到命令结果。
2. **带参数型**
   - `CLAUDE_BUILTINS` / 自定义 `.claude/commands/*.md` 的 frontmatter `argument-hint` 保留在命令目录。
   - `slashCommandRequiresArg()`：`<...>` 为必填，按 Enter 时先补 `/command ` 等用户输入参数，不直接发送；
     `[...]` 为可选，可直接发送。
   - `/model` 与 `/effort` 使用后端 `claude_controls()` 生成的选项菜单（模型来自 `modelPicker.options`）。
3. **TUI 菜单型**（`/config`、`/permissions`、`/hooks`、`/mcp`、`/plugin`、`/agents`、`/theme`、
   `/statusline`、`/resume`、`/rewind`、`/login`、`/logout`、`/memory`、`/vim`）
   - `isInteractiveSlashCommand()` 识别后，发送成功自动切换到 CLI 视图，展示终端菜单。
   - AgentView 底部新增 `TUI KEYS` 工具条：`↑ ↓ ← → Tab Enter Esc`，通过 `One.sendKeys` / 远端
     `send_keys` 发给终端，支持无外部终端直接操作菜单；`sendTerminalKey()` 发送后 220ms 刷新终端。
   - 对 Codex/Pi 等没有本地 `model/effort` 选项的 Agent，裸 `/model`、`/effort` 也回退为 TUI 菜单型。
4. **自定义命令 / Skill / Plugin 命令**
   - `chat_commands` 继续扫描项目/个人/插件 commands、skills，并把 `argument-hint` 映射为 `args`；
     自定义命令按上面的必填/可选参数规则处理，发送时保留 `namespace:command` 名称。

后续新增 Agent 或新交互命令时的扩展点：`src/composer.ts` 的 `INTERACTIVE_SLASH_COMMANDS` 与
`slashCommandRequiresArg()`、`ext/ons-native/src/session.rs` 的 `chat_commands` / `claude_controls_from()`，
以及 `App.test.tsx` 中对应的分类/菜单测试。
