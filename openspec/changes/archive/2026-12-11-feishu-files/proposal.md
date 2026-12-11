# Proposal

## Why

飞书渠道目前只支持文字：owner 发来的图片、文件和语音会被告知“只支持文字”，Nod 回复里的文件也只能留在 Nod 里。Telegram 和 WhatsApp 扫码连接已经能双向收发文件和语音。`feishu-channel-capabilities` 已经为升级后的飞书应用申请了消息资源读写权限，实测也确认私聊中的图片（PNG）和语音（Ogg，带时长）能下载、图片和文件能上传，现在可以接上。

## What Changes

- 接收：应用已升级权限时，owner 在私聊中发来的图片、文件、视频和语音交给 Nod，与 Telegram 的处理相同：文件存入共享对话的工作区，图片交给能看图的模型，语音按现有的语音设置转写。富文本消息中的图片随文字一起交给 Nod。下载在核对发送者之后才开始，单个文件超过 50 MB 时停止下载并说明限制。
- 贴纸：照常尝试下载；飞书不提供时，按“无法读取该附件”回复，提示 owner 在 Nod 中附上。
- 发送：Nod 回复中的文件发到飞书。先发文字，再按顺序发每个文件，都引用 Nod 回应的那条消息。图片不超过 10 MB 时作为图片发送，否则作为文件；Ogg/Opus 音频作为语音消息发送，其他音频作为文件；MP4 视频作为视频发送；其他文件作为文件发送。超过飞书 30 MB 上传上限或被飞书拒绝的文件留在 Nod，回复中说明原因。
- 语音回复：owner 要求语音回复时，Ogg/Opus 格式的语音以飞书语音消息送达，其他格式作为音频文件送达。
- 应用未升级权限时，行为与现在相同：只收发文字，文件留在 Nod。
- 文档：更新 `docs/src/content/docs/use/channels.mdx` 的飞书部分与“Files and voice messages”一节。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `feishu-channel`：“第一版不支持的内容”改为只适用于未升级权限的连接；新增接收文件与语音、发送文件与语音两条要求。

## Impact

- 飞书 transport（`src/providers/feishu/index.ts`）：权限版本达标时声明 `supportsAttachments`；入站附件的 `read()` 以流式下载并限制大小、可中止；`post` 上传并发送图片、文件、音频和视频，区分“上传失败（未送达）”与“发送结果不确定”。
- 服务层（`src/server/channel-media.ts`）：附件准备、语音转写与“文件留在 Nod”的提示已与渠道无关；新增一处通用处理，图片读出后按文件头修正类型，判断函数放在 `src/shared/files.ts`。
- 测试：扩展 `tests/channel-delivery.test.ts` 与 `tests/channels.test.ts` 中的飞书用例，使用合成文件与替身客户端，不连真实飞书。
- 无数据库迁移。
