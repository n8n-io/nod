# Tasks

## 1. 接收

- [x] 1.1 飞书 transport 在 `FEISHU_PERMISSIONS` 达标时声明 `supportsAttachments`；按 `design.md` 第 2 节为图片、文件、语音、视频和贴纸生成附件，`read(signal)` 以 `messageResource.get` 流式下载，超过 50 MB 抛出 `MessagingAttachmentError`，中止时销毁流；失败时抛出不含密钥和 ID 的错误。在 `tests/channels.test.ts` 现有的飞书入站用例中验证：未升级时不声明 `supportsAttachments` 且不下载；升级后语音附件带 `voice` 与 `audio/ogg`，图片按文件头得到正确的类型；下载超过 50 MB 时停止并抛出 `MessagingAttachmentError`；其他发送者的文件不被下载
- [x] 1.2 扩展 `tests/channels.test.ts` 现有的用例 “Feishu files get the text-only reply without a download, a saved file or a task”：未升级时仍回复只支持文字、不下载、不保存；升级后同一张图片被下载并作为附件交给服务层

## 2. 发送

- [x] 2.1 `post` 按 `design.md` 第 3 节发送文件：先发文字，再逐个发文件并引用回应的消息；按类型选择图片、语音、视频或文件；超过 30 MB 与上传失败的文件记为未送出并通过 `attachmentFailure` 发送提示；其他发送错误抛出。在 `tests/channel-delivery.test.ts` 用替身客户端验证：PNG 作为图片、Ogg/Opus 作为语音、MP3 作为文件发送；40 MB 的文件不上传且出现在提示中并带原因；`upload_failed` 记为未送出、其他错误抛出；返回的消息 ID 按发送顺序排列；未升级时文件不发送、提示照旧

## 3. 文档

- [x] 3.1 更新 `docs/src/content/docs/use/channels.mdx`：飞书部分与“Files and voice messages”一节写明升级权限后的收发、50 MB 下载上限、10 MB 图片与 30 MB 上传上限、语音消息与音频文件的区别、贴纸可能无法读取；去掉“Feishu accepts text only”的说法（保留未升级时的说明）；“Before you start”表格中飞书的 **Files from Nod** 一栏同步。按 `docs/src/content/docs/contribute/write-docs.mdx` 检查，运行 `pnpm --dir docs build`

## 4. 集成检查

- [x] 4.1 运行 `pnpm run check` 和 `pnpm test`，确认全部通过（全量运行时 `tests/channels.test.ts` 中一个 Telegram/WhatsApp 出站中止用例因负载超时，单独运行三次和整个渠道测试文件均通过，与本 change 无关）
- [x] 4.2 在本地 Nod 上用已升级的飞书连接手动检查：发一张图片和一句话，Nod 能看到图片并回应；发一条语音，Nod 按转写内容回应；让 Nod 生成一个文件（例如 CSV），飞书中先收到文字再收到文件；要求语音回复，飞书收到语音或音频文件；发一个贴纸，得到无法读取或正常处理；本地诊断日志中没有 `open_id`、消息 ID、文件名或内容。实测全部通过：图片（存为 `image/png`）、语音（未设置转写时提示设置，设置后正常转写）、PDF、Nod 发出的 CSV（先文字后文件）、语音回复（语音消息）、贴纸（回复无法读取）；日志中唯一的 `channel_attachment_unavailable` 来自贴纸读取失败，只含错误类型
