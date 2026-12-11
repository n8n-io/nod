# Design

## Context

动机与范围见 `proposal.md`，行为契约见 `specs/feishu-channel/spec.md`。

- 服务层已按渠道能力处理按钮（`feishu-channel-capabilities`）：渠道声明 `buttons` 时，投递审批问题会带上 `approval: { approve, decline }`，单选题（不超过 6 个选项、非多选）带上 `interaction: { id, options }`；transport 返回 `approvalButtons: true` 时记为 `approval_delivery='buttons'`。`acceptApproval` 只接受投递时带了按钮的消息，按 `provider_message_ids` 找到审批，结果是 `recorded`、`answered`、`expired`、`unavailable` 或 `retry`；`acceptInteraction` 的结果是 `recorded`、`unavailable` 或 `retry`。transport 通过 `acknowledge(result)` 得到结果。
- Telegram 的做法：按钮的回调数据只有“同意/拒绝”或“选择题 ID 加序号”；收到点击后入队，结果出来再回答点击并去掉按钮；超过一条消息的审批不用按钮，改为文字加回复提示。
- `@larksuite/channel` 的 `cardAction` 处理函数可以返回 `{ toast, card }`，作为这次点击的即时回应；飞书要求在约 3 秒内回应。`updateCard(messageId, card)` 可在之后整体替换卡片。`fetchRawMessage` 能取回已发出卡片的原始 CardKit 2.0 JSON。
- SDK 对卡片点击按“消息、点击人、按钮值”去重，默认 12 小时；同一按钮第二次点击会被直接丢弃，飞书客户端收不到任何回应。
- SDK 单条消息上限 3500 字符；飞书 transport 的 `chatQueue` 已关闭，卡片点击不会排在消息处理之后。
- 实测：升级后的应用能收到 `card.action.trigger`，`value` 原样带回，点击人 `open_id` 可用于核对。

## Goals / Non-Goals

**Goals:**

- 点击语义与 Telegram 完全一致，审批仍绑定到确切的动作和参数，只记录一次。
- 每次有效点击都在时限内得到提示；结果晚到时也能更新卡片。
- 服务层不改动。

**Non-Goals:**

- 不做多选、表单或超过 6 个选项的卡片。
- 不把普通回复改成卡片；进度卡片属于后续 change。
- 不检测飞书客户端是否支持卡片。

## Decisions

### 1. 能力声明与回退

`FEISHU_PERMISSIONS` 达标时，飞书渠道声明 `buttons: true`。`post` 收到 `approval` 或 `interaction` 时：

```
text fits one message (<= 3500 chars after feishuText), no attachments
  -> send one card, return { id, ids: [id], approvalButtons: true }
otherwise
  -> send as text, as today (no approvalButtons)
```

发送卡片失败时照常抛出带飞书原因的错误，由服务层按不确定投递处理，不自动改发文字，以免同一问题出现两次。

### 2. 卡片结构

卡片用飞书卡片 JSON 2.0，`config.update_multi = true` 以便之后更新：

- 正文：一个 `markdown` 元素，内容是 `feishuText` 转换后的问题文字。
- 审批：两个按钮，同意为主按钮，拒绝为默认按钮，文字取 `approval.approve` 与 `approval.decline`。
- 选择题：每个选项一个按钮，竖排，文字为 `序号. 选项`，超过 60 个字符时截短加省略号，与 Telegram 一致。
- 按钮 `value` 只放 `{ nod: 'approve' }`、`{ nod: 'decline' }` 或 `{ nod: 'pick', id, index }`（`id` 为选择题 ID）。不放审批 ID、动作或参数；服务层用消息 ID 找审批，`value` 被篡改也只会落到“未记录”。

### 3. 点击处理：入队并等待结果

```
cardAction(event)
  -> drop unless operator.openId == bound open_id, chatId looks like oc_, messageId like om_
  -> drop unless value matches one of the shapes above
  -> push InboundApproval / InboundInteraction into the poll queue,
     acknowledge(result) resolves a promise for this click
  -> wait up to 2.5 s for that promise
       result in time -> return { toast, card? }   (card per decision 4)
       too late       -> return the "checking" toast (decision 5), and when the
                         result arrives, update the card with updateCard if the
                         result is recorded/answered/expired
```

- `threadId` 用事件的 `chatId`；服务层只认 owner 私聊中带按钮投递的消息，转发到别处的卡片对不上。
- 点击与消息共用 `poll` 的队列，`approve`、`interact` 回调按到达顺序处理。
- 备选：在回调里直接等服务层处理完。服务层可能因为前面的消息而返回 `retry`，也可能超过 3 秒，飞书会显示操作失败。

### 4. 回答后的卡片

`recorded`、`answered`、`expired` 时，卡片保持正文，按钮换成一行灰色说明：

- 已记录：`已选择：暂停提醒` / `Chosen: Pause reminder`（取被点按钮的文字）。
- 已在别处回答：`已在别处回答` / `Answered elsewhere`。
- 已过期：`已过期` / `Expired`。

`unavailable`、`retry` 时只给提示，不改卡片。transport 在内存中保存最近发出的卡片（按消息 ID，最多 200 张），用来重建卡片；内存中没有时（例如重启后）用 `fetchRawMessage` 取回原始卡片并去掉按钮。取不回时只给提示。

### 5. 提示文案与语言

提示和说明是固定文案，放在飞书 provider 内，与 Telegram 的文案同义：

| 结果             | 中文                                     | English                                                   |
| ---------------- | ---------------------------------------- | --------------------------------------------------------- |
| recorded         | 已记录你的回答。                         | Answer recorded.                                          |
| answered         | 这个问题已经回答过了。                   | This was already answered.                                |
| expired          | 这个请求已过期，如果仍需要，请再问 Nod。 | This request expired. Ask Nod again if you still want it. |
| unavailable      | 这次点击没有记录任何回答。               | No answer was recorded for this tap.                      |
| retry            | Nod 仍在处理这个会话，请稍后再点。       | Nod is still processing this chat. Try tapping again.     |
| 2.5 秒内未出结果 | Nod 正在确认你的回答…                    | Nod is checking your answer…                              |

语言来自 owner 偏好：`composition.ts` 给飞书 transport 传入 `locale()`，`zh` 开头用中文，其余用英文，与连接确认消息的规则相同。文案不经模型，也不含任何 ID 或问题内容。

### 6. 去重时间

把 `safety.dedup.ttl` 设为 10 秒，只挡住飞书在时限内的重复投递。之后的再次点击能到达 Nod，由服务层判断：已回答的返回 `answered`，仍在处理的返回 `retry`。消息去重原本就由 `channel_inbox.source_id` 保证，表情重复上报不改变结果。

## Risks / Trade-offs

- [飞书卡片 markdown 与富文本支持的语法有差异] → 正文沿用 `feishuText` 的转换（表格已转为列表）；单元测试覆盖粗体、链接与列表；手动检查一张含格式的审批卡片。
- [结果晚于 2.5 秒时，owner 先看到“正在确认”，卡片稍后才更新] → 只影响提示时机，不影响记录；卡片更新失败时按钮保留，再点会得到“已回答”。
- [重启后内存中的卡片丢失] → 用 `fetchRawMessage` 重建；仍失败时只给提示。
- [去重时间缩短后，飞书极晚的重复投递会再次交给服务层] → 服务层对已记录的审批返回 `answered`，不会重复执行。
- [卡片消息的文字复制、引用体验与普通消息不同] → 只用于审批和选择题，其他回复不变。

## Migration Plan

无数据迁移。未升级权限的连接仍以文字发送审批。回滚后，已发出的卡片上的按钮点击无人处理，飞书提示操作失败；owner 可直接回复文字作答。
