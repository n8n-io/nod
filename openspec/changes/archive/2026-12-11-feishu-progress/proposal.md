# Proposal

## Why

在飞书里，Nod 工作时没有任何“正在做什么”的提示：飞书机器人没有输入状态，也还没有进度。Telegram 会在任务的第一条消息下方显示正在进行的步骤，并在工作结束后移除。owner 希望飞书有一张进度卡片。`feishu-channel-capabilities` 已经让服务层按渠道能力决定是否更新进度，现在只需要飞书 transport 实现它。

## What Changes

- 进度卡片：应用已升级权限时，Nod 为飞书来的任务工作期间，在任务的第一条消息（或会话的开场消息）下方另发一张进度卡片，引用那条消息，显示当前步骤，例如 “Checking the form” 或 “Using Gmail”，并随步骤变化原地更新。
- 结束后：工作停止时，卡片收成一行灰色说明“已结束”（英文为 “Finished”），按 owner 在 Nod 中的语言设置选择，与按钮提示的规则相同。
- 适用范围与 Telegram 相同：只用于单条、无附件、无可视卡片和私密链接的短消息；其他消息不显示进度。
- 重启后：进度卡片的对应关系只在内存中，transport 找不到时在该私聊最近的消息中查找 Nod 发出、引用同一条消息的进度卡片，再更新它，避免旧卡片停在最后一个步骤。
- 不变：飞书仍没有输入状态；普通回复不受影响；回复进度卡片不会转给任务，owner 应回复 Nod 的第一条消息来修正任务。
- 文档：更新 `docs/src/content/docs/use/channels.mdx` 的“While Nod works”一节与飞书部分。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `feishu-channel`：新增任务进度卡片要求。

## Impact

- 飞书 transport（`src/providers/feishu/index.ts`、`src/providers/feishu/cards.ts`）：权限版本达标时声明 `liveProgress`；实现 `progress`：首次有状态时发送进度卡片，之后用 `updateCard` 更新，状态为空时收起；内存记录卡片，找不到时用消息列表接口查找。
- 服务层：`progressStep` 已按 `liveProgress` 处理，预计不改动。
- 测试：扩展 `tests/channel-delivery.test.ts` 中的飞书用例，使用替身客户端，不连真实飞书。
- 无数据库迁移。
