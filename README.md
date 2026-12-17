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
  src/bin/ons-relay.rs   自托管 Relay（TCP 换行 JSON，可置于 TLS 反向代理后）
  src/bin/ons-connector.rs  Linux/远端纯出站连接器（验签→解密→herdr→加密回包）
```

Rust 通过 `One` 模块向 TSX 暴露：`snapshot / refresh / readAgent / readPane / sendPrompt /
sendKeys / explain / focusAgent / startAgent / session / recap / redact / loadState /
saveState / info`。

运行时会同时合并两个 Herdr 数据源（`ext/ons-native/src/herdr.rs`）：
- **herdr CLI 运行时**：`~/.config/herdr/herdr.sock`（支持 `HERDR_SOCKET`、`HERDR_CONFIG_PATH`）
- **Herdr.app（spaces/tabs/panes GUI）**：通过 `hc ls --json` / `hc get` / `hc read` / `hc send` / `hc keys`
  发现并控制 herdr-core 中的实时终端；`hc` 默认取 `~/.local/bin/hc`，可用 `HC_BIN` 覆盖。
  调试时可设 `NSH_ONE_DISABLE_HC=1` 只保留 CLI 运行时。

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
  - 独立置顶透明 Edge HUD 悬浮窗，按屏幕右侧贴边，点击圆点切换 Agent
  - `Point at it`：`screencapture -i` 框选屏幕区域，Router 中预览并附带意图（需要 Screen Recording 权限）
  - `Voice · 5s`：内嵌 Swift Speech + AVAudioEngine 本地转写（首次按需 `swiftc` 编译，需 Microphone + Speech Recognition 权限）
  - Settings → `MACOS NATIVE EXPERIENCE · M3` 查看权限状态、重试热键监听、跳转系统设置页
- **M4 跨端与自托管 Remote**：
  - 设备双密钥：Ed25519 命令签名密钥 + X25519 内容密钥封装密钥；私钥仅存 `~/.config/nsh-one/device.json`（0600）
  - 每台 host 独立 AES-256-GCM Content Key，X25519 ECDH + HKDF-SHA256 逐设备封装
  - 16 位配对码 + Ed25519 信任证书；移除设备立即轮换 Content Key 并重封装剩余设备
  - 命令带签名 + 时间戳 + 唯一 Command ID，目标机校验设备、签名、±5 分钟时间窗与重放
  - `ons-relay` 自托管中继 + `ons-connector` 纯出站连接器（不开放入站端口，支持 herdr 远程 prompt/send_keys/read/start）
  - Settings → `REMOTE & E2EE · M4`：配对 demo 设备、E2EE 往返回路、签名命令验证、移除并轮换
  - 分段文件传输：≤ 5 MB 内联 E2EE；> 5 MB 一次性密钥 + 24 小时临时密文，拉取即销毁
  - iOS/移动端：`App.tsx` 在 `platform.desktop` 为 false 时渲染 `MobileApp`（同一异 store/Inbox/Agent/Router/Settings），桌面端额外保留悬浮 Edge HUD 窗口
- **Edge Pill / HUD**：对齐 One 的右上角悬浮 Pill（Logo + 状态圆点 + 摘要 + Inbox 入口），置顶透明无任务栏。
- **信息架构对齐 One v0.5.4**：侧栏 `Inbox / Agents / Machines / One Memory`，Agents 按项目分组显示 Recap 线程标题；
  Inbox 问题卡带问题正文、`Recommended` 选项与推荐理由，完成卡按 `done/info/question/action/warning/error/waiting`
  渲染 typed lines、完成概率条与 `NEXT STEPS`；Settings 分为 General / Recaps & AI / Native / Machines & Security；
  支持 ⌘D Talk 快捷键、文本缩放 100%/120%/System、Sound 开关与 One Memory 编辑同步。
- **Sample Inbox**：Inbox 空态或 Settings 中可开启预览，体验阻塞审批与完成 Recap 流程。

## 运行与测试

```sh
nsh run      # 启动桌面应用（需要 herdr 运行以显示实时 Agent）
nsh check    # Rust 声明生成 + TSX 类型检查
nsh test     # Rust 25 项 + NSH headless UI 7 项（含 iOS 伴侣端与 One 对齐页面）
cargo build --manifest-path ext/ons-native/Cargo.toml --bins   # ons-relay / ons-connector
```

## 里程碑

- **M1**：完成（herdr 协议、本地会话解析、持久化、键盘 Inbox、双视图、Edge Rail）。
- **M2**：已完成 — BYOK LLM（OpenAI / Anthropic / OpenRouter / Claude CLI）、结构化 AI Recap、
  Next Steps、本地 fallback、Router 面板与一次派发。API Key 仅存于 `~/.config/nsh-one/llm.json`（0600）。
- **M3**：已完成 — 全局 `⌥⌥` 热键、置顶 Edge HUD 浮窗、Point at it 框选截图、本地 STT、
  权限探针与系统设置深链。需在系统设置中授予对应隐私权限后才能使用敏感能力。
- **M4**：已完成 — 设备双密钥 / AES-256-GCM E2EE、配对与密钥轮换、签名命令防重放、
  自托管 `ons-relay` + 纯出站 `ons-connector`、分段文件加密、iOS/移动伴侣端界面。
  生产部署请把 Relay 放在 TLS 反向代理或内网后。
