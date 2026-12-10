# Proposal

## Why

Telegram 和 WhatsApp 的表情回应是双向的：Nod 会给 owner 的消息加表情，排队的消息有 👀，owner 的表情会作为对那条 Nod 消息的回应，审批问题上的 👍 或 👎 能确认或拒绝那个确切的动作。飞书渠道还没有这些。`feishu-channel-capabilities` 已经让升级后的应用拥有表情事件和读写权限，现在可以接上。

## What Changes

- Nod 的表情：模型给 owner 飞书消息的表情、排队消息的确认表情，以对应的飞书表情出现在原消息上。只发送有明确对应的表情，其余按“渠道不支持该表情”处理，与 Telegram 只用标准表情的做法一致。
- 排队确认：飞书没有 👀，排队中的消息用飞书的 **Get** 表情代替，Nod 读到后移除；Nod 已经回应过该消息时不动它。
- 一条消息只留一个 Nod 的表情：飞书允许同一机器人在一条消息上加多个表情，飞书渠道改为设置新表情前先移除 Nod 已加的表情，与 Telegram 和 WhatsApp 一致。
- owner 的表情：owner 在私聊中给 Nod 消息加的表情交给 Nod，作为对那条消息的回应。只有 **THUMBSUP** 等同 👍、**ThumbsDown** 等同 👎，用于确认或拒绝审批；其他有明确对应的表情作为普通回应；没有对应的飞书表情（包括 Yes、No、LGTM、DONE、Get）被忽略。移除表情时，交给 Nod 的是 owner 在该消息上剩下的最新表情，没有则为移除；移除不会撤销已发出的回应或动作。
- 只在权限版本达标时启用：应用未升级权限时，飞书渠道不加表情，也不接收表情事件，行为与现在一样。
- 其他人或机器人加的表情、群聊中的表情一律忽略。
- 文档：更新 `docs/src/content/docs/use/channels.mdx` 的排队提示和“Reactions”一节。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `feishu-channel`：新增 Nod 的表情回应与 owner 的表情回应两条要求。

## Impact

- 飞书 transport（`src/providers/feishu/index.ts`）：实现 `react`；在长连接上接收 `reaction` 事件并经 `poll` 的 `react` 回调交给服务层；新增 Unicode 与飞书 `emoji_type` 的映射表；用 `rawClient` 的消息表情列表接口查询和移除表情。
- 服务层（`src/server/channels.ts`、`src/server/agent-reactions.ts`）：沿用现有的 `react`、`acknowledgeStep` 和 `acceptReaction`，预计不改动。
- 测试：扩展 `tests/channel-delivery.test.ts` 中的飞书 transport 用例，使用合成事件和替身客户端，不连真实飞书。
- 无数据库迁移。
