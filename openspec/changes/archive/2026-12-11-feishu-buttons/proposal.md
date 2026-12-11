# Proposal

## Why

在飞书里回答 Nod 的审批或选择题，目前只能直接回复文字或加 👍、👎。Telegram 已经在问题下面显示按钮，点一下就记录答案，最直白。`feishu-channel-capabilities` 已经让升级后的飞书应用订阅了卡片点击回调，并把服务层的按钮逻辑改为按渠道能力判断，现在可以让飞书也用按钮。

## What Changes

- 审批按钮：应用已升级权限时，审批问题以飞书卡片发送，下面有两个按钮，文字来自该审批（例如 **暂停提醒** 与 **取消**），没有专门文字时用默认的同意与取消。点击按该审批的确切动作和参数记录同意或拒绝，只记录一次。
- 选择按钮：最多 6 个选项的单选题以卡片发送，每个选项一个编号按钮，点击即选择该选项。
- 点击反馈：飞书弹出提示，说明已记录、已在别处回答、已过期、未记录或请稍后再点。提示是固定文案，按 owner 在 Nod 中的语言设置用中文或英文。
- 回答之后：卡片上的按钮换成一行说明，写明选了什么，或说明已在别处回答、已过期；“未记录”和“请稍后再点”时保留按钮，可以再点。
- 仍可用文字：卡片消息同样可以直接回复文字作答。问题太长需要拆成多条、带附件、应用未升级权限时，照旧以文字发送。
- 只有绑定的账号在与机器人的私聊中的点击有效；其他人、其他会话（包括被转发的卡片）的点击被忽略。
- 文档：更新 `docs/src/content/docs/use/channels.mdx` 的审批一节。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `feishu-channel`：新增审批按钮、选择按钮和点击反馈三条要求。

## Impact

- 飞书 transport（`src/providers/feishu/index.ts`）：权限版本达标时声明 `buttons`；`post` 在收到 `approval` 或 `interaction` 时发送卡片并返回 `approvalButtons`；订阅 `cardAction` 事件，经 `poll` 的 `approve`、`interact` 回调交给服务层，并在飞书的回调时限内返回提示与更新后的卡片；新增卡片构造与提示文案。
- SDK 配置：缩短卡片点击的去重时间，使“请稍后再点”之后的再次点击能到达 Nod。
- 组合层（`src/server/composition.ts`）：把读取 owner 语言的函数传给飞书 transport。
- 服务层（`src/server/channels.ts`）：按渠道能力判断按钮已在上一个 change 完成，预计不改动。
- 测试：扩展 `tests/channel-delivery.test.ts`，使用合成卡片事件与替身客户端，不连真实飞书。
- 无数据库迁移。
