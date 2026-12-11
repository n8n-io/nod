# Design

## Context

动机与范围见 `proposal.md`，行为契约见 `specs/feishu-channel/spec.md`。

- 服务层已与渠道无关：入站时，渠道声明 `supportsAttachments` 才会调用 `channel-media` 的 `prepare`，它逐个调用附件的 `read(signal)`，限制最多 10 个、合计 50 MB、语音 25 MB，`MessagingAttachmentError(maxBytes)` 变成带渠道单文件上限的“太大”回复；语音按 `voice: true` 与 `audio/*` 转写。出站时，渠道声明 `supportsAttachments` 才会把文件交给 `post`；transport 用 `attachmentFailure(files)` 取得“哪些文件留在 Nod”的提示文字。
- 飞书 transport 现状：入站附件的 `read()` 总是失败，未声明 `supportsAttachments`，因此服务层回复“只支持文字”；出站时把所有文件当作留在 Nod。
- `@larksuite/channel`：`rawClient.im.v1.messageResource.get({ path: { message_id, file_key }, params: { type } })` 返回带 `getReadableStream()` 的对象，`type` 对图片是 `image`，其余是 `file`。`send` 接受 `{ image | file | audio | video: { source: Buffer, ... } }`，先上传再发消息；上传失败抛出 `LarkChannelError('upload_failed')`；`audio` 一律以 Opus 上传。
- 实测：升级后的应用能下载私聊中的图片（PNG）与语音（Ogg，带 `durationMs`），能上传图片与文件。
- Telegram 的做法：先检查 Ogg 头中的 `OpusHead` 再决定是否作为语音发送；超过 10 MB 的图片作为文件发送；未送出的文件在后续提示中列出原因。

## Goals / Non-Goals

**Goals:**

- 入站与出站文件的处理与 Telegram 一致，差异只在 transport 内。
- 下载有大小上限且可中止，不把大文件整个读进内存。
- 区分“上传失败、确定未送达”和“发送结果不确定”，后者不重发。

**Non-Goals:**

- 不把文字和图片合成一条富文本消息（飞书图片消息不能带说明文字）。
- 不处理合并转发、云文档链接、位置或名片。
- 不做群聊中的文件。

## Decisions

### 1. 能力声明

`FEISHU_PERMISSIONS` 达标时声明 `supportsAttachments: true`；否则保持现状。服务层据此决定是否下载入站附件、是否把出站文件交给 transport。

### 2. 入站附件

`feishuInbound` 为每个资源生成一个附件：

| 飞书资源 | `name`               | `mimeType`                                                             | 其他                        |
| -------- | -------------------- | ---------------------------------------------------------------------- | --------------------------- |
| image    | `image`              | `image/jpeg`，服务层读出内容后按文件头修正                             | —                           |
| file     | 飞书给出的文件名     | 按扩展名（共享的 `fileMimeType`），没有时为 `application/octet-stream` | —                           |
| audio    | `voice.ogg`          | `audio/ogg`                                                            | `voice: true`               |
| video    | 文件名或 `video.mp4` | `video/mp4`                                                            | —                           |
| sticker  | `sticker`            | `image/webp`                                                           | `source: 'sticker'`，不下载 |

服务层在附件进入 `channel-media` 之前会按字段复制一份，所以 transport 无法在 `read()` 之后回填类型。图片类型由 `channel-media` 统一修正：声明为 `image/*` 的附件读出后按文件头识别 PNG、JPEG、GIF 与 WebP，名字没有扩展名时补上。这对所有渠道生效，判断函数放在 `src/shared/files.ts`。

`size` 为 0（飞书事件不带大小），`read(signal)`：

```
messageResource.get(message_id, file_key, type = image ? 'image' : 'file')
  -> read the stream chunk by chunk
       total > 50 MB  -> destroy stream, throw MessagingAttachmentError(50 MB)
       signal aborted -> destroy stream, throw the abort reason
  -> return the bytes
```

下载在服务层核对发送者之后才发生（`acceptMessage` 先检查 `permitted`）。失败时抛出带飞书错误码与原因、不含密钥和 ID 的错误，服务层按“无法读取”回复。飞书的资源下载接口明确不支持表情包，所以贴纸的 `read()` 直接失败，不发请求，走同一条“无法读取”的路。

- 备选：用 SDK 的 `downloadResource`。它把整个文件读进内存，且不能中止。

### 3. 出站文件

```
send text (if any) as today
for each file, in order:
  read bytes            -> failed: unsent (no reason)
  size > 30 MB          -> unsent: "larger than Feishu's 30 MB upload limit"
  choose kind:
    PNG/JPEG/WebP/GIF <= 10 MB      -> image
    Ogg with OpusHead               -> audio (voice message)
    video/mp4                       -> video
    otherwise                       -> file, with the file name
  send with replyTo = the message Nod answers
    LarkChannelError upload_failed  -> unsent: Feishu's code and reason
    any other error                 -> throw (delivery uncertain, not retried)
if any unsent: notice = attachmentFailure(unsent with reasons) -> send as text
return every message ID in order
```

- 上传失败发生在发消息之前，可以确定没有送达，所以记为未送出并给原因；其他错误可能已经发出，按不确定投递抛出，由服务层标记，不重发。
- 文字先发，与 Telegram 处理长回复或多个文件时一致；飞书图片消息不能带文字，所以不做“说明文字”。
- 备选：把图片嵌进富文本消息。要先上传再拼消息，失败情形更复杂，收益只是少一条消息。

### 4. 语音回复

语音回复走第 3 节的规则：本地语音生成的 Ogg/Opus 作为飞书语音消息；OpenAI、OpenRouter、ElevenLabs 生成的其他格式作为音频文件。时长交给 SDK 从文件推算。

## Risks / Trade-offs

- [飞书事件不带文件大小，只能在下载中途发现超限] → 流式读取，超过 50 MB 立即中止；最多同时准备 4 个附件由服务层控制。
- [飞书的上传上限（图片 10 MB、文件 30 MB）以后变化] → 预先检查只按当前上限；飞书拒绝时照常给出它的错误码与原因。
- [文件没有扩展名时类型不准] → 作为普通文件保存，不影响 Nod 读取；图片按文件头修正。
- [飞书不提供贴纸内容] → 不尝试下载，回复说明无法读取，并提示在 Nod 中附上。

## Migration Plan

无数据迁移。未升级权限的连接行为不变；升级后立即生效。回滚后飞书恢复为只支持文字。
