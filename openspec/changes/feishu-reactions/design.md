# Design

## Context

动机与范围见 `proposal.md`，行为契约见 `specs/feishu-channel/spec.md`。

- 服务层已与渠道无关：`react()` 发送 Nod 的表情；`acknowledgeStep` 给排队消息加 👀、读到后移除，且只在 `assistant_reaction IS NULL` 时动作；`acceptReaction` 通过 `channel_outbox.provider_message_ids` 把表情对应到 owner 自己私聊中的 Nod 消息，再交给 `reactToAssistantMessage`，后者把 👍 或 👎 当作对审批的回答。
- `InboundReaction.reaction` 是“该发送者在这条消息上的当前表情”，`null` 表示移除。Telegram 取更新后表情列表的最后一个，WhatsApp 每个发送者只有一个表情。
- 飞书允许同一操作者在一条消息上加多个表情；`reaction` 事件只带 `messageId`、操作者、`emojiType` 和 `added`/`removed`，不带会话 ID。
- `@larksuite/channel` 提供 `addReaction`（返回 `reaction_id`）、`removeReaction`，并公开 `rawClient`，可调用 `im.v1.messageReaction.list` 列出一条消息上的全部表情及操作者类型（`app` 或 `user`）。
- 飞书的 182 种 `emoji_type` 中没有眼睛表情；名称不一定与 Unicode 表情一致（例如 **WINK** 是 😜，**SMILE** 是 🙂），映射需逐个核对图片。
- `feishu-channel-capabilities` 让 transport 能读到 `FEISHU_PERMISSIONS`；权限版本 `2` 才有表情事件订阅和读写权限。

## Goals / Non-Goals

**Goals:**

- 飞书表情的语义与 Telegram 一致：每个操作者在一条消息上一个当前表情。
- 映射是有限、双向核对过的表；审批只认 **THUMBSUP** 与 **ThumbsDown**。
- 服务层不改动，飞书的差异只在 transport 内处理。

**Non-Goals:**

- 不做输入状态（`presenceMs`）和进度。
- 不处理群聊、话题或其他会话里的表情。
- 不让 owner 的 **Get** 或其他无对应的表情触发任何回应。

## Decisions

### 1. 有限映射表，放在飞书 provider 内

`src/providers/feishu/` 定义一张表：Unicode 表情（比较时去掉 `U+FE0F`）对应飞书 `emoji_type`，逐个按官方图片核对。首批包括 👍 THUMBSUP、👎 ThumbsDown、👌 OK、💪 MUSCLE、👏 APPLAUSE、🙏 THANKS、🤝 SHAKE、👋 WAVE、🙂 SMILE、😊 JOYFUL、😂 LOL、😆 LAUGH、🥰 LOVE、😜 WINK、🤔 THINKING、😭 SOB、🤩 WOW、🤗 HUG、😡 ANGRY、🤫 SHHH、😱 TERROR、💀 SKULL、😴 SLEEP、🤮 PUKE、❤️ HEART、💔 HEARTBROKEN、🌹 ROSE、🎉 PARTY、🍺 BEER、🎂 CAKE、🎁 GIFT、☕ Coffee、💯 Hundred、📌 Pin、⏰ Alarm、📢 Loudspeaker、🏆 Trophy、🔥 Fire、💣 BOMB、🎵 Music、🎄 XmasTree、☃️ Snowman、🎆 FIREWORKS、🧧 REDPACKET、💩 POOP、🍋 Lemon、🧋 BubbleTea、✅ CheckMark、❌ CrossMark。

- 出站额外有一条单向映射：👀 → **Get**，用于排队确认，也用于模型选择 👀 时。入站的 **Get** 没有对应，忽略。
- 入站用同一张表反查；不在表中的 `emoji_type`（包括 Yes、No、LGTM、DONE、OKR 等）丢弃。
- 只有 👍 与 👎 带审批含义，这由服务层决定；映射表保证只有 THUMBSUP、ThumbsDown 会产生这两个表情。
- 备选：按名称自动推断。名称与图片不一致，可能把不相关的表情变成 👍 或 👎。
- 备选：把 Yes、CheckMark、LGTM 当作 👍。owner 选择了严格映射，与 Telegram 和 WhatsApp 一致。

### 2. Nod 的表情：先清后加

`react({ messageId, reaction })` 在 `FEISHU_PERMISSIONS` 低于 `2` 或表情不在映射表中时返回 `unsupported`。否则：

```
list reactions on messageId (operator_type = app, i.e. this bot)
  -> reaction is null: remove every bot reaction, return sent
  -> target type already present and it is the only bot reaction: return sent
  -> remove other bot reactions, add target type if missing, return sent
```

- 这样 Nod 在一条消息上最多一个表情，排队的 **Get** 会在模型设置表情时被替换，与 `acknowledgeStep` 的 `assistant_reaction IS NULL` 判断配合。
- 列表来自飞书，不依赖进程内存，重启后照样能移除之前加的表情。
- 失败时抛出带飞书错误码与原因的错误（移除密钥），服务层按现有逻辑处理，不重试。`signal` 在每次请求前检查。
- 备选：在内存里记录 `reaction_id`。重启后丢失，旧表情无法移除。

### 3. owner 的表情：事件加列表

transport 订阅 `reaction` 事件，入站条件：操作者 `openId` 等于绑定的 `open_id`；`FEISHU_PERMISSIONS` 达标；`emojiType` 有对应（`removed` 时不要求）。

- `added`：直接上报该表情。
- `removed`：调用列表接口，取 owner（`operator_type = user` 且 ID 为绑定的 `open_id`）在该消息上剩下的、有对应的最新表情；没有则上报 `null`。列表失败时上报 `null`，宁可显示为移除，也不猜测。
- 入站表情与消息共用一个队列，在 `poll` 中依次交给 `react` 回调。不检查会话：服务层只接受 owner 私聊中 Nod 发出的消息上的表情，群聊或其他消息上的表情对不上，自然被丢弃。
- 丢弃时用现有的 `onDrop` 记录固定原因（`other_sender`、`unsupported_content`），不记录 ID 或表情。

### 4. 能力边界

transport 只在 `FEISHU_PERMISSIONS >= 2` 时处理表情；不新增 `MessagingChannel` 能力字段，因为服务层用 `react` 的返回值 `unsupported` 已经能正确降级（见 `agent-reactions.ts`）。

## Risks / Trade-offs

- [飞书的表情图片以后改变，映射变得不准确] → 映射只覆盖含义稳定的常见表情；审批只依赖 THUMBSUP 与 ThumbsDown 两项。
- [每次设置表情多一次列表请求] → 表情不频繁；列表一次最多 50 条，足够一条私聊消息。
- [owner 在消息上加了很多表情后再移除，列表分页不全] → 只取第一页 50 条中的最新一个；超出时可能显示为移除，不影响已发出的回应。
- [机器人自己加表情时，飞书也会推送 `reaction` 事件] → 操作者不是绑定的 `open_id`，被丢弃。
- [实测中飞书在一段时间后不再生成表情事件：订阅、权限和版本发布状态都正常，文字消息事件照常，原因在飞书一侧未查明] → Nod 无法察觉这种情况；审批仍可通过直接回复文字完成，后续的审批按钮走独立的 `card.action.trigger` 回调，不依赖表情事件。

## Migration Plan

无数据迁移。未升级权限的连接行为不变；升级后立即生效。回滚后飞书中已加的表情保留在消息上，不影响功能。
