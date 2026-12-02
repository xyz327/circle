# Circle Console 完全重写方案与架构设计文档

> **文档版本**: 1.0.0  
> **状态**: 已落地实施 (Phase 1 ~ Phase 4 核心完成)  
> **基准代码库**: `circle` (`packages/console`, `packages/circle`, `packages/channel-core`)  
> **关联 ADR**: `docs/adr/0015-localhost-http-console.md` & `CONTEXT.md`

---

## 1. 背景与目标

### 1.1 定位原则
依据 Circle 总体架构规范（`CONTEXT.md`）：
* **Circle**: 独立于终端长期运行的伴生助手（面向单一 Operator）。
* **Console**: 运行在 `127.0.0.1` 上的 **Codex-style Web 客户端 / 未来的 Tauri/Electron 桌面 Shell**。它是 Operator 观察、干预、调度 Gateway 的本地主界面，**不是面向普通用户的多租户 Web 平台，也不是飞书的替代品**。
* **设计基调**: 紧凑、极简、高密度、暗黑极客风，聚焦 Agent 执行透明度与极速交互。

### 1.2 重写核心目标
将现有的“简易 API 调试面板”全面升级为现代化的 **“Agent 操作台（Operator Workspace）”**：
1. **Agent 过程白盒化**：完整呈现 Thinking 思考链、Tool Call（`bash`, `read`, `edit`, `write`）参数与执行状态，内置代码 Diff 查看器。
2. **第一流的对话与渲染体验**：高保真 Markdown 解析、Shiki 现代语法高亮、智能滚屏与平滑流式输出。
3. **打破会话与通道隔阂**：无需通过“硬性 Attach”即可随意切换、查看、干预飞书私聊、群聊或本地 stdio 的任何 Session。
4. **从盲目轮询转向事件驱动**：全面整合 SSE（Server-Sent Events）与本地响应式缓存，淘汰无节制的 `setInterval`。
5. **桌面端 Ready**：遵循 Radix UI + Tailwind 体系，保持极致轻量、零样式运行时开销，随时可无缝作为 Tauri 桌面壳打包。

---

## 2. 现状痛点诊断与根因分析

| 模块 | 当前实现缺陷 | 根因分析 |
| :--- | :--- | :--- |
| **对话流 (Chat)** | 纯文本渲染（`<div className="whitespace-pre-wrap">`），无代码高亮，无 Markdown 表格/列表。 | 缺少 Markdown 渲染管线与 AST 解析。 |
| **Agent 执行** | 零工具展示。Agent 执行了哪些 bash 命令、改动了哪些文件、产生了何种 Diff，界面完全空白。 | `TranscriptTurn` 后端剥离了 tools 字段；前端无 Tool 渲染组件。 |
| **流式体验** | SSE 收到 `stdio.stream` 时仅展示单块 `animate-pulse` 占位符，完成后瞬间重排，视觉晃动剧烈。 | 缺乏增量 Markdown 流式解析与智能贴底机制。 |
| **会话模型** | ChatView 只能跟 `chatKey` (`p2p_stdio`) 对话。要看飞书私聊必须在 Sessions 点击 Attach，破坏了 stdio endpoint 的路由目标。 | Chat 视图未解耦“目标 Session 标识”与“通道底层映射”。 |
| **状态与路由** | 页面纯靠单层 `view === 'chat'` 切换，无 URL 路由；刷新页面即重置状态；各页面靠 `setInterval(..., 2000)` 盲轮询 RPC。 | 缺乏客户端路由器与全局数据缓存层。 |
| **输入器** | 单行高度 Textarea，无快捷键、无 Prompt 历史回溯、无附件或上下文引用。 | 未做专业级 Composer 设计。 |
| **设置与配置** | 500+ 行巨石组件，Core/Feishu/Bindings/Models 混写，无 Zod 校验，密码脱敏逻辑脆弱，切页面易丢数据。 | 缺乏模块化 Tab 划分与结构化表单管理。 |
| **日志与工作区** | Logs 仅静态展示末尾 80 行；Workspaces 仅能填路径，无路径有效性感知与文件概览。 | 缺乏流式 tail -f 与本地文件系统状态集成。 |

---

## 3. 技术选型决策：Radix UI vs Ant Design

在此次重写中，**明确选择 Radix UI (Shadcn 体系) + Tailwind CSS v4，弃用 Ant Design**。

### 3.1 详细选型对比矩阵

```
┌────────────────────┬──────────────────────────────────────┬──────────────────────────────────┐
│ 评测维度           │ Radix UI + Tailwind (推荐方案)       │ Ant Design (antd)                │
├────────────────────┼──────────────────────────────────────┼──────────────────────────────────┤
│ 1. 审美与产品调性  │ 现代极简、IDE/AI 原生质感 (类似 Cursor)│ 传统 B 端后台、ERP 审批流质感     │
│ 2. 样式机制        │ Headless (无样式原语)，100% 自由控制  │ 内置自研 CSS-in-JS，覆盖样式困难 │
│ 3. 现代栈兼容度    │ 零运行时开销，天然支持 React 19/Tailwind 4 │ 对 React 19 适配周期长，包体积重  │
│ 4. AI 原生组件支持 │ 灵活组合：极易封装 ToolCard/Diff/Stream│ 缺乏 AI 原语，仍需大量从零手写   │
│ 5. 桌面端 (Tauri)  │ 极小 bundle、冷启动极快、内存占用低   │ 打包体积偏大 (MB 级)，启动较慢   │
│ 6. 表单/表格效率   │ 基础组件搭配 Hook Form，稍微多写几行   │ 开箱即用 (复杂表格/自动表单极快) │
└────────────────────┴──────────────────────────────────────┴──────────────────────────────────┘
```

### 3.2 决策结论
Circle Console 的核心是 **Chat 交互、工具执行过程、代码 Diff、会话树**，这些关键场景 Ant Design 并没有现成组件，反而会因厚重的默认样式带来沉重包袱。Radix UI 负责健壮的底层交互（无障碍、焦点管理、键盘导航），表现层完全由 Tailwind v4 掌管，与 Circle 的轻量高保真极客定位完美契合。

---

## 4. 全新技术栈架构清单

* **核心框架**: React 19 + TypeScript + Vite 8
* **样式与基础组件**:
  * Tailwind CSS v4 (`@tailwindcss/vite`)
  * Radix UI Primitives (`@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-tabs`, `@radix-ui/react-tooltip`, `@radix-ui/react-collapsible`, `@radix-ui/react-popover`)
  * Lucide Icons
* **分栏与布局**: `react-resizable-panels`（实现左/中/右 IDE 级伸缩布局）
* **路由与导航**: `react-router-dom` (v7) 或轻量路由，提供基于 URL 的 `/chat/:sessionKey`、`/sessions`、`/workspaces`、`/settings`
* **状态与数据管理**:
  * 数据请求与缓存: **TanStack Query (React Query)**
  * 全局 UI 状态: **Zustand**（管理当前选中工作区、折叠状态、搜索状态）
  * 实时通讯: 统一封装的 **SSE Event Manager**（基于原生 EventSource，含心跳、自愈重连、事件总线）
* **富文本与代码渲染**:
  * Markdown 引擎: `react-markdown` + `remark-gfm`
  * 语法高亮: `shiki`（静态高品质渲染）或 `prism-react-renderer`
  * Diff 差异比对: `diff-match-patch` + 紧凑型 Split/Unified Diff 渲染组件
* **表单校验**: `react-hook-form` + `zod`
* **通知与交互反馈**: `sonner`

---

## 5. 核心模块重构与功能规范

### 5.1 Codex 风格多栏工作台布局 (Workspace Layout)

采用三栏自适应伸缩布局：
```
+-------------------------------------------------------------------------------------------------+
| Activity Bar | Session List / Sidebar       | Main Chat & Stream               | Inspector      |
|--------------+------------------------------+----------------------------------+----------------|
| [Chat]       | 🔍 Search sessions...        | Workspace: [ ~/.circle/home  v ] | [Tool Calls]   |
| [Sessions]   | ---------------------------- | -------------------------------- | - bash `pnpm`  |
| [Workspaces] | [STDIO]                      | 👤 Operator                      | - edit `foo.ts`|
| [Pi SDK]     | > 🟢 Local Console           |    跑一下测试并修复报错          | [Changes]      |
| [Settings]   |                              |                                  | > Diff View    |
| [Logs]       | [FEISHU]                     | 🤖 Circle                        |                |
|              | > ⚪ [DM] 张三               |    [Thinking 耗时 2.4s v]        | [Live Info]    |
|              | > 🟢 [Group] 架构小组 (运行) |    [Tool: bash `pnpm test` OK]   | Model: gpt-4o  |
|              |                              |    ```bash                       | Workspace:     |
|              |                              |    PASS test/all.check.ts        | /Users/...     |
|              |                              |    ```                           |                |
|              |                              | -------------------------------- |                |
|              |                              | [ Composer: Shift+Enter 换行 ]  |                |
+-------------------------------------------------------------------------------------------------+
```

1. **Activity Bar（最左侧 48px）**：纯图标导航，显示全局未读/运行状态角标。
2. **Sidebar（左侧 260px，可拖拽可折叠）**：
   * 会话按分类折叠：`本地 Stdio`、`飞书私聊`、`飞书群聊`。
   * 单项卡片展示：会话标题、渠道标签、当前挂载 Workspace、最后活动时间、运行态（Pulse 呼吸绿点）。
   * 点击直接在右侧打开会话，**不再依赖 Attach 操作**。
3. **Main Stage（中间主区域）**：
   * 顶部：当前会话元信息、挂载的工作区快捷下拉切换、新建会话按钮 (`/new`)、重载 Live 实例按钮 (`reload`)。
   * 对话流：虚拟滚动支持、高保真渲染、智能贴底。
   * 底部 Composer：多功能增强输入器。
4. **Inspector Panel（最右侧 320px，可按需开启）**：
   * 集中展示该会话在当前轮次被触发的 Tool Calls 历史树、文件改动列表、上下文 Token 消耗、Circuit Breaker 熔断状态。

---

### 5.2 极致的对话与 Agent 过程渲染 (Next-gen Chat Stream)

#### A. Markdown 与代码块渲染管线
* 支持标准 Markdown 语法：标题、引用、列表、表格、行内代码、删除线。
* 代码块具备：
  * 右上角语言标签（如 `typescript`, `bash`, `python`）。
  * 一键复制按钮（带 Toast 复制成功提示）。
  * 超过指定高度时具备滚动条，并支持一键“全屏/展开代码”。

#### B. Agent Thinking（思考链）折叠块
* 当模型输出思考过程时（如 DeepSeek R1、o1/o3），自动渲染为单独的折叠组件：
  * 折叠条状态：`⚡ 思考过程 (展开查看)` / `耗时 3.8s`。
  * 流式阶段有微妙的呼吸光晕，思考结束自动默认收起，点击可展开查看完整推理思路。

#### C. Tool Call（工具执行卡片）
Agent 核心工具的专属渲染卡片：
1. **`bash` 执行器卡片**：
   * 标题栏显示：`$ bash: <command>`、运行耗时、状态图标（运行中 Spinner、成功 Check、失败 Cross）。
   * 主体展示：ANSI 颜色过滤后的 stdout / stderr 终端输出，支持折叠超长输出。
2. **`edit` / `write` 代码修改卡片**：
   * 标题栏显示：修改文件路径（相对工作区路径）与变更统计（如 `+12 -3 lines`）。
   * 点击展开内置 **Diff 查看器**（红绿对比高亮），一眼看清 Agent 动了哪些代码。
3. **`read` 文件读取卡片**：
   * 简洁 Tag 形式：`📄 读取了 src/main.ts (L1-80)`，点击可浮层预览内容。

#### D. 平滑流式与智能贴底 (Smart Auto-Scroll)
* 流式文本输出时，不采用每次重新排版整段 DOM 的粗暴方式，通过 Markdown Stream Incremental Tokenizer 实现逐字平滑输出。
* 用户手动向上滚动查阅历史记录时，自动解除锁底；用户滚动回底部（距离底部 < 80px）时，恢复自动锁底跟随。

---

### 5.3 专业级 Composer (输入器)

1. **输入体验**：
   * 支持多行自适应高度（最小 44px，最大 240px），溢出后自然滚动。
   * 支持快捷键模式切换：
     * 模式 A（默认）：`Enter` 换行，`Cmd+Enter` (Mac) / `Ctrl+Enter` (Win) 发送。
     * 模式 B（聊天习惯）：`Enter` 发送，`Shift+Enter` 换行。
2. **交互控制**：
   * 输入框在空状态时，按键盘 `↑` 键自动填入上一条发送过的 Prompt。
   * 运行状态中，右下角“发送”按钮动态变形为“终止”按钮（红色方块），点击或按 `Esc` 键直接触发 `prompt.cancel`。
3. **快捷命令系统 (Slash Commands)**：
   * 输入 `/` 弹出自动补齐气泡：
     * `/new [name]`：开启全新会话分支。
     * `/reload`：释放内存中的 Live AgentSession 实例。
     * `/mount [workspace]`：切换工作区。
     * `/clear`：清空当前屏幕显示。

---

### 5.4 会话中心 (Sessions Hub)

在单独的 Sessions 管理视图中：
* **Master-Detail 结构**：左侧列表过滤（按运行中、排队中、私聊、群聊、关键词过滤），右侧完整展示会话历史。
* **全生命周期操作**：
  * **在 Chat 中打开**：跳转至对话工作台，以该会话为上下文。
  * **重命名 (Rename)**：给会话指定可读别名。
  * **重新加载 (Reload Live)**：丢弃内存实例，保留磁盘 JSONL。
  * **导出 (Export)**：一键导出为标准 Markdown 格式笔记或原始 JSONL 数据。
  * **挂载工作区 (Mount)**：直观为该会话重定向工作区目录。

---

### 5.5 工作区中心 (Workspaces)

* **路径有效性实时验证**：添加目录时，后台 RPC 校验目录是否存在并返回是否为 Git 仓库。
* **工作区概览卡片**：
  * 显示默认目录标签（Home 目录不可删除，带专属徽章）。
  * 显示当前挂载在该工作区的会话数。
  * 展开后显示简易文件树结构、当前 Git 分支名与未提交文件数。

---

### 5.6 运维监控与设置中心 (Settings, Logs & Pi)

#### A. Settings 模块化
将原有巨石 Settings 拆分为规范的标签页（Tabs）：
1. **通用设置 (General)**: 系统语言、Debug 开关、并发运行模式（`parallel` / `global`）。
2. **模型与路由 (Models & Fallback)**:
   * 主模型配置（空则走 Pi 默认）。
   * 回落模型队列（TagInput 标签编辑，带拖拽排序）。
   * 熔断机制阈值配置（Circuit Breaker 退避时间等）。
3. **飞书应用集成 (Feishu Apps)**:
   * 多 App 卡片式管理（App ID、Secret 状态、启用开关、Webhook 地址）。
   * 独立的工作区路由绑定矩阵（Binding table）。
   * 消息群策、Emoji 回复触发、白名单规则。
* **数据安全**: 引入 `react-hook-form` + `zod`，表单修改未保存前切页面时出现防丢失拦截对话框。

#### B. 实时日志中心 (Logs Tailer)
* 放弃单次 RPC 读取，改为通过 SSE `/events` 订阅实时日志流。
* 类似 VSCode Output 面板：
  * 级别过滤：`All`, `Error`, `Warn`, `Info`。
  * 文本过滤搜索栏，关键字实时高亮。
  * 一键清屏、暂停滚动 / 锁定滚动开关。

#### C. Pi 引擎视窗 (Pi View)
* 凭据卡片展示（读取自 `~/.pi/agent/settings.json`）。
* 已安装 Extensions / Skills 列表，带启用/禁用状态与版本。
* 插件安装与移除操作附带进度反馈与 Live 实例重置通知。

---

## 6. Gateway 与协议协同增强规划

为了让新 Console 达到最佳体验，建议对 Gateway 进行少量向后兼容的协议补充：

### 6.1 SSE 事件通道增强 (`GET /events`)
当前仅广播 `stdio.stream`。扩充为标准事件总线：
1. `session.update`: 任意会话状态变更（`{ key, running, queued, workspaceId }`）。
2. `session.stream`: 携带会话 key 的流式块（`{ key, messageId, type: "delta" | "finish", markdown, tool }`），让前端不仅能看 stdio，还能实时旁路观察飞书群正在运行的任务！
3. `log.tail`: 实时日志行广播（`{ line, level, timestamp }`）。

### 6.2 历史查询结构扩展 (`session.history`)
* 在 `TranscriptTurn` 中增加结构化字段：
  ```typescript
  export interface TranscriptTurn {
    role: "user" | "assistant";
    text: string;
    timestamp?: string;
    thought?: string; // 思考过程内容
    tools?: Array<{
      name: string;
      id: string;
      args: Record<string, unknown>;
      result?: unknown;
      status: "running" | "success" | "error";
    }>;
  }
  ```
  *注：若历史为纯文本时向下兼容仅填充 `text`，前端具备优雅降级能力。*

---

## 7. 分阶段重写实施路线图 (Roadmap)

```
[Phase 1: 工程基建] ──> [Phase 2: 对话与 Agent 核心] ──> [Phase 3: 会话与工作区] ──> [Phase 4: 设置与运维]
  - 依赖安装与路由        - Markdown + Shiki 高亮         - Master-Detail 会话    - Settings 模块化
  - 统一 RPC/SSE 层       - Tool Call 卡片与 Diff          - 全会话旁路查看        - 实时流式 Logs
  - Resizable 布局基建    - 增强型 Composer              - 工作区有效性与 Git    - Pi 插件与凭据卡片
```

### 阶段一：工程基建与通讯层规范 (1-2 天)
* 安装关键依赖：`@radix-ui/*`, `lucide-react`, `react-router-dom`, `@tanstack/react-query`, `react-resizable-panels`。
* 建立统一的客户端网络层：
  * `lib/rpc.ts`: 强类型的 RPC 客户端封装。
  * `lib/sse.ts`: 全局单例的 EventSource 连接管理器（支持组件订阅发布、断线自动退避重连）。
* 搭建基础布局：实现 Activity Bar + 可折叠侧栏 + 主区域的基础 Resizable 框架。

### 阶段二：对话与 Agent 体验革命（核心价值）(2-3 天)
* 搭建 Markdown 与语法高亮渲染器（引入 Shiki / Prism）。
* 实现 Agent 关键视觉组件：
  * `ThinkingBlock.tsx`: 思考折叠器。
  * `ToolCallCard.tsx`: Bash 终端卡片、Read 标签、Diff 比对卡片。
* 重构 `Composer.tsx`:
  * 自适应高度多行输入、快捷键配置（Cmd+Enter 发送）。
  * 运行状态一键 Cancel、历史输入召回。
* 实现平滑流式接收与智能锁底滚屏逻辑。

### 阶段三：会话中心与工作区升级 (1-2 天)
* 重写 `SessionsView`: 实现 Master-Detail 分栏设计，支持搜索、排序与全渠道会话查看。
* 实现会话管理能力：会话改名、新建会话（`/new`）、重载会话（`/reload`）、导出 Markdown。
* 重写 `WorkspacesView`: 增加路径检测，直观展示各会话挂载状态。

### 阶段四：配置中心与运维可观测性 (1-2 天)
* 重构 `SettingsView`: 基于 Radix Tabs 拆分四大模块，引入 React Hook Form + Zod 模式。
* 重构 `LogsView`: 基于 SSE 接入实时日志输出流，增加等级过滤与关键字高亮。
* 优化 `PiView`: 完善插件安装与模型凭据管理。
* 全量编译测试、打包验证与 Tauri 适配性检查。

---

## 8. 验收标准与体验基准

1. **视觉与审美**: 界面呈现纯正的暗色极客/Codex 质感，无任何传统 B 端后台的粗糙留白与厚重边框。
2. **交互流畅度**:
   * 页面切换无全量闪烁，无 2 秒轮询带来的重绘跳动。
   * 流式打字平滑稳定，代码块排版严整，一键复制可用。
   * 查看 Agent 修改代码时，能够直观看到红绿清晰的 Diff 对比。
3. **性能指标**:
   * 打包产物体积（Gzip 后）保持在 300KB 以内。
   * 浏览器内存占用平稳，SSE 连接自愈稳定，关闭标签无内存泄漏。
4. **功能闭环**:
   * 在 Console 界面中可直接对本地 Stdio 与飞书私聊发起测试、观察工具调用全过程并成功获得结果。
