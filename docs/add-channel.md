# 新增 Channel

对照实现：`packages/channel-feishu/`。最小例子：`packages/circle/src/stdio_channel.ts`。

Core 已有 Runner、SessionStore、Pi `createConversation`、`/new` `/attach`、Mount、流式 `ReplyState`。渠道只做 I/O，不实现这些。

今天 Gateway 只 `bootChannel` 一次飞书，stdio 挂在同一个 Runner 上。做成可启动的插件按 §1–§5。要和飞书**同时在线**，还要改 Runner：按来源选 `createReply` 的 Channel（现在非 `stdio` 一律走 `deps.channel`）。

## 1. 包和 Plugin

新建 `packages/channel-<name>/`，导出 `createXxxPlugin(): ChannelPlugin<XxxConfig>`。

| 字段 / 方法 | 做什么 |
|---|---|
| `name` | 短名（如 `feishu`），写入 `SessionOrigin.channel` |
| `i18nDir` | 本渠道文案；不要抄 core 的 `i18n/*.json` |
| `config` | `defineChannelConfig({ name, dirName, defaults, fromEnv, merge? })` |
| `isConfigured(config)` | 凭证是否齐。false 时 `bootChannel` 不调用 `channel.start()` |
| `describeConfig(config)` | `circle status` 摘要 |
| `createChannel({ config, logger })` | 返回 `Channel` |

配置落在 `~/.circle/config.json` 的 `{ ...core, "<name>": { … } }`。状态目录 `~/.circle/<dirName>/`（日志、`sessions-map.json`）。

`XxxConfig` 必须 `extends CoreConfig`（language、runType、model、session 池等），再加渠道字段。

## 2. `Channel`（必做）

```ts
interface Channel {
  readonly name: string;
  readonly isRunning: boolean;
  start(): Promise<void>;
  stop(): void;
  onMessage(cb: (msg: IncomingMessage, target: ReplyTarget) => void): void;
  createReply(target: ReplyTarget, cancel?: () => void): Promise<Reply>;
  requestApproval?(target: ReplyTarget, toolName: string, args: unknown): Promise<boolean>;
}
```

| 方法 | 要点 |
|---|---|
| `start` | 连 WS / webhook。入站后组 `IncomingMessage`，调用已注册的 `onMessage` |
| `stop` | 关连接、清 in-flight |
| `onMessage` | 只保存 callback；`bootChannel` 会 `runner.enqueue` |
| `createReply` | 返回 §3 的 `Reply` |
| `requestApproval` | DM 编码入口建议实现；缺省则 mutating 工具直接放行。群 Session 本来就只有 read 工具。stdio 故意不实现 |

`ReplyTarget`：`chatId`、`messageId`；话题加 `threadId`。

## 3. `Reply`（必做）

```ts
interface Reply {
  render(state: ReplyState): Promise<void>;
  finish(phase: ReplyPhase, markdown: string, blocks?: RichBlock[], meta?: ReplyFinishMeta): Promise<void>;
}
```

- `render`：流式更新。`state` 含 `phase` / `status` / `markdown` / `subtitle?`
- `finish`：终态。`phase` 为 `processing` \| `done` \| `error`。`blocks`（chart/table/kpi）可忽略。`meta.caseId` / `meta.workspacePath` 仅在本轮归档了 `.agents/history/` 时出现；渠道可用来挂反馈按钮，stdio 忽略即可
- 构造时若带了 `cancel`，渠道 UI 要能取消并调用它

## 4. `IncomingMessage`（必填）

| 字段 | 用途 |
|---|---|
| `messageId` / `chatId` | 回复落点、去重 |
| `chatType` | `"p2p"` → Session key `p2p_<chatId>`；`"group"` → `grp_<chatId>`，有 `threadId` 再拼一段 |
| `senderOpenId` | 发送者 id（不必是飞书 open_id） |
| `text` | 纯文本；空则 drop |
| `threadId?` | 话题隔离 |
| `mentionedBot` | 群「仅 @」策略 |
| `from?` | 建议有：`{ channel, kind: "dm" \| "group" \| "topic", title, id? }`，Sessions 列表标题 |

白名单、消息类型、群 mention 过滤在 Channel 内做，不要进 Runner。

## 5. 渠道侧建议有（core 不管）

- 拉群名 / 私聊对方名，带超时和缓存（飞书：`origin.ts` + bridge）
- 白名单与拒绝提示
- `i18n/zh.json`、`en.json` 只放本渠道文案
- vendor SDK、卡片 JSON 留在本包，core 不 import

## 6. 接到 Circle

现在写死飞书，新产品渠道还要改：

- `packages/circle`：workspace 依赖、`gateway.ts` 的 `bootChannel` / `status` / `getConfig` / `setConfig`、`setup.ts`
- Console Settings 渠道表单
- `circle setup` 向导

飞书对照：`index.ts`（plugin）→ `config.ts` / `types.ts` → `channel.ts` → `bridge.ts`（I/O）→ `reply.ts` + `card.ts`。

## 最小可跑

Plugin + Config + `Channel` 上表方法 + `Reply.render`/`finish` + 填好 `IncomingMessage`。Origin、审批、富文本、Console 表单按产品再加。
