# Design

## Context

动机与范围见 `proposal.md`，行为契约见 `specs/feishu-channel/spec.md`。

- 服务层的 `progressStep` 已按渠道能力 `liveProgress` 工作：它挑出任务第一条消息或会话开场消息中，单条、无附件、无可视卡片、无私密链接、不超过 2500 字符的那一条，在步骤变化时调用 `transport.progress({ threadId, messageId, text, status, signal })`；`status` 最多 1000 个字素，为 `null` 表示恢复原样。状态保存在 `channel_outbox.live_status`；重启后内存中的确认记录清空，服务层会对仍在进行的工作按保存的状态再调用一次，对已停止的工作以 `null` 调用。调用失败只记录，不重试；每次调用有 5 秒时限。
- Telegram 的实现是编辑那条消息本身。飞书编辑富文本会永久显示“已编辑”，SDK 也不公开 Markdown 到富文本的转换，所以 owner 选择另发一张卡片。
- `@larksuite/channel`：`send(to, { card }, { replyTo })` 发送卡片；`updateCard(messageId, card)` 整体替换；`rawClient.im.v1.message.list({ params: { container_id_type: 'chat', container_id, sort_type: 'ByCreateTimeDesc', page_size, card_msg_content_type: 'user_card_content' } })` 列出会话中最近的消息，带 `parent_id`、`msg_type`、`sender.sender_type` 与原始卡片 JSON。
- 按钮 change 已有卡片构造、`locale()` 与中英文文案的约定。

## Goals / Non-Goals

**Goals:**

- 进度卡片的显示时机与内容与 Telegram 的进度相同，服务层不改动。
- 重启后不留下停在旧步骤的卡片，也不出现两张进度卡片。

**Non-Goals:**

- 不做输入状态。
- 不把回复进度卡片转给任务。
- 不改变普通回复的形态。

## Decisions

### 1. 能力与卡片

`FEISHU_PERMISSIONS` 达标时声明 `liveProgress: true`。进度卡片是一张卡片 JSON 2.0（`update_multi`），只有一个元素：

- 进行中：`plain_text` 的 `div`，内容为服务层给的状态，前面加 “⏳ ”，`element_id` 为 `nod_progress`。
- 已结束：同一位置换成灰色小字“已结束”或 “Finished”，`element_id` 为 `nod_progress_done`。

状态用纯文本而不是 Markdown，状态中的符号不会被当作格式。

### 2. `progress` 的流程

```
progress({ threadId, messageId: target, status, signal })
  card = memory[target] ?? find(threadId, target)          (find only on a miss)
  status != null:
    card exists -> updateCard(card, progress(status))
    otherwise   -> send({ card: progress(status) }, { replyTo: target }); remember
  status == null:
    card exists -> updateCard(card, finished(locale)); forget
    otherwise   -> nothing
```

- `find`：列出该私聊最近 20 条消息，取发送者为应用、`msg_type` 为 `interactive`、`parent_id` 等于目标消息、且卡片中有 `nod_progress` 元素（未结束）的那一条。找不到时视为没有卡片。
- 每次请求前检查 `signal`；失败时抛出带飞书错误码与原因、不含密钥与 ID 的错误，由服务层记录。
- 目标消息 ID 与会话 ID 先校验形状（`om_`、`oc_`）。
- 内存记录最多 200 条，超出时丢弃最早的；丢弃后同一目标再次出现时由 `find` 找回。

- 备选：每次都用 `find`。多一次列表请求，且服务层每个步骤都会调用。
- 备选：只靠内存。重启后旧卡片会一直停在最后的步骤。

### 3. 语言

“已结束”与 “Finished” 是固定文案，按 `locale()` 选择，规则与按钮提示相同（`zh` 开头用中文）。状态本身由服务层给出，不翻译。

## Risks / Trade-offs

- [每个显示进度的任务会多一条消息] → owner 选择的形态；结束后只剩一行灰字。
- [owner 回复进度卡片时，回复不会转给任务] → 文档说明应回复 Nod 的第一条消息。
- [重启时恰好最近 20 条里没有那张卡片（例如期间来往了很多消息）] → 状态非空时会新发一张卡片，旧卡片停在旧步骤；接受这个少见情形。
- [飞书对卡片更新有频率限制] → 服务层只在步骤变化时调用，且每次有 5 秒时限；失败只记录。

## Migration Plan

无数据迁移。未升级权限的连接不显示进度。回滚后已发出的进度卡片停在最后的状态。
