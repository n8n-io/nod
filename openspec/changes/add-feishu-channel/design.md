# Design

## Context

动机与范围见 `proposal.md`，行为契约见 `specs/feishu-channel/spec.md`。

现有渠道结构中与本设计相关的部分：

- `MessagingTransport`（`src/ports/messaging.ts`）与渠道无关。`combineMessagingTransports`（`src/providers/chat-sdk/combined.ts`）按 `channelId` 把调用分给各 transport。WhatsApp 扫码连接（`src/providers/chat-sdk/whatsapp.ts`）就是一个自己维护长连接、直接实现该端口的 transport，在 `src/server/composition.ts` 的 `messagingSetup.create` 中与 Chat SDK transport 组合。
- 渠道设置（`src/server/channel-settings.ts`）把每个渠道的配置加密存进 `channel_settings`（provider 为普通文本列），保存后调用 `options.apply` 重建 transport，再调用 `verifier.register()` 完成激活；`register()` 失败时返回 `activation_pending`，Telegram webhook 注册就走这条路。
- WhatsApp 的二维码在保存设置之后产生，由 transport 持有并经 `linkStatus()` / `pairing()` 暴露。这两个接口没有 `channelId` 参数，`combineMessagingTransports.pairing()` 用 `findLast` 取第一个支持的 transport。
- 入站消息以 `source_id` 唯一写入 `channel_inbox`（`ON CONFLICT(source_id) DO NOTHING`），重复投递不会产生第二个回合。
- 能力开关 `supportsAttachments`、`presenceMs` 缺省时，服务层不收发文件、不发输入状态。

实测（2026-12-09，个人飞书）：`registerApp` 的设备码流程使用 `archetype: 'PersonalAgent'` 和 `request_user_info: 'open_id'`；返回的 `open_id` 与扫码人在该应用中私聊机器人时的发送者 ID 一致；扫码后无需额外权限或发布版本即可建立长连接、收私聊、主动发消息、加表情和引用回复；二维码有效期 3600 秒。

## Goals / Non-Goals

**Goals:**

- 飞书注册流程放在凭证产生之前的设置阶段，不依赖 transport。
- 飞书 transport 只实现文字所需的端口方法，复用服务层现有的入站、投递、审批、任务与重连逻辑。
- 不改变 Telegram 与 WhatsApp 的行为。

**Non-Goals:**

- 不把 `pairing()` / `linkStatus()` 改造成按渠道分发；飞书不使用它们。
- 不引入飞书 webhook 传输，不做多应用或多租户。
- 不做按钮、文件、语音、表情、进度、输入状态（见 proposal）。

## Decisions

### 1. 基于 `@larksuite/channel`，不用 Chat SDK 适配器

在 `src/providers/feishu/` 下新建 transport，直接使用 `@larksuite/channel` 的 `createLarkChannel`、`registerApp`。

- 备选：`@larksuite/vercel-chat-adapter`。它只支持 WebSocket，`handleWebhook()` 返回 501，而 `src/providers/chat-sdk/index.ts` 以 `receive()` 和 Chat SDK 状态为中心，接入需要绕开大半结构。
- 备选：社区包 `chat-adapter-lark`、`@edgeone/chat-adapter-feishu`。维护方与字节官方无关，同样是 Chat SDK 形态。
- 选择官方 channel SDK 后，形态与 WhatsApp 扫码 transport 一致：自持长连接，经 `combineMessagingTransports` 接入。

### 2. 注册是设置阶段的一个端口，不挂在 transport 上

在 `src/ports/channel-settings.ts` 增加注册端口：开始注册（返回 `pairingId`、二维码 URL、过期时间）、查询状态、取消。飞书实现放在 `src/providers/feishu/`，由 `composition.ts` 注入 `createChannelSettings`。状态沿用 `ChannelLinkStatus`（`awaiting_scan`、`connected`、`expired`、`failed`，`qr` 字段承载二维码 URL），前端可复用 WhatsApp 的二维码渲染。

路由：`POST/GET/DELETE /api/channel-settings/feishu/registration`，均需 owner key，响应 `Cache-Control: no-store`。注册任务只存在于服务端内存，`AbortSignal` 绑定到取消与面板关闭；服务重启后需要重新扫码。

- 备选：复用 `pairing()` / `linkStatus()`。它们没有 `channelId`，与 WhatsApp 共存时 `findLast` 会选错；而且注册时还没有凭证，无法构造 transport。

参数：`createOnly: true`（防止误选已有应用而覆盖其配置）、`appPreset`（名称 “Nod”、说明）。不传 `addons`：实测 `PersonalAgent` 的默认权限已满足文字聊天，后续版本需要卡片回调时再加。

### 3. 注册成功后先确认、再保存

```
registration succeeded
  -> validate client_id / client_secret / user_info.open_id (missing open_id: fail)
  -> brand = user_info.tenant_brand ?? 'feishu'
  -> verifier.confirm('feishu', environment, text)   (REST send to the open_id)
       failed -> status failed with Feishu's code and reason, nothing saved
  -> seal FEISHU_APP_ID, FEISHU_APP_SECRET, FEISHU_ALLOWED_OPEN_ID, FEISHU_DOMAIN
  -> options.apply(environment)          (rebuilds transports, opens long connection)
  -> status connected
```

确认消息通过端口上新增的 `ChannelSetupVerifier.confirm()` 同步发送，文本属于产品策略，由 `channel-settings.ts` 按 owner 的 `locale` 选择（`zh*` 用中文，否则英文），不经模型。确认成功后才保存凭证，因此不存在“已保存但未确认”的状态，也不进入 `recover()` 的 `registration_pending` 重试，避免重启时自动重发确认消息。

- 备选：先保存、在 `verifier.register()` 中确认、失败时标记 `activation_pending`。它会让 `recover()` 在每次启动时重发确认消息，一次已送达但超时的发送会变成重复消息。
- 备选：沿用 `announcePairing` 的 `paired` 展示（模型撰写、经发件队列异步投递）。它依赖一条入站消息作为 `source_id`，而确认时 owner 尚未发消息；异步投递也无法让面板同步得知成败；模型可能尚未配置。
- 代价：确认失败后需要重新扫码，飞书中会多留一个未使用的应用。文档提示在开发者后台删除。
- 文档需说明：飞书的连接确认是固定文本，与模型撰写的配对通知不同。

### 4. 入站过滤与身份

- `channelId`：`feishu`；`accountId`：应用 ID（`cli_…`）；`senderId`：`open_id`；`threadId`：私聊 `chat_id`（`oc_…`）；`replyToMessageId`：被回复消息的 ID。
- 过滤分两层：channel SDK 的 `policy.dmMode: 'allowlist'` 加 `dmAllowlist: [open_id]`；transport 再检查 `chatType === 'p2p'`、`senderType` 为用户且 `senderId` 等于绑定的 `open_id`，不满足时丢弃，且不调用 `downloadResource`。服务层原有的 `allowedSenderIds` 检查保持不变。
- 关闭 channel SDK 的文本合并与忙时合并（`safety.batch`、`chatQueue.mergeWhileBusy`），以免两条消息被合成一条而破坏引用关系；去重交给 `channel_inbox.source_id`。
- 丢弃时通过 `onDrop` 记录固定原因（`group`、`other_sender`、`bot`、`unsupported_content`），频率限制与 WhatsApp 相同，不记录 ID 或内容。

### 5. 出站格式与拆分

在 transport 内把 Nod 的 markdown 转成飞书富文本，沿用 `format.ts` 的做法：表格转为逐行列表；单条超过上限时按段落拆分，返回所有 `provider_message_ids`。`replyToMessageId` 映射为飞书回复 API，使 Nod 的消息引用其回应对象。

非文字入站：transport 把附件描述交给服务层，但 `read()` 永远不下载；文本中去掉含资源 key 的标记。服务层在准备附件之前检查渠道是否声明 `supportsAttachments`，未声明时以 `ChannelMediaFailure('unsupported')` 走现有的 `media_failure` 回复（模型按对话语言撰写，模型未配置时提示设置）。这对任何只支持文字的渠道通用，飞书 transport 内没有特例。出站附件：不声明 `supportsAttachments`，`channels.ts` 现有的投递路径会把文件留在 Nod 并提示获取。

出站不重试：SDK 默认对网络错误和超时重试三次，且创建消息时不带去重 `uuid`，一次已送达的超时发送会变成重复消息。transport 把 `outbound.retry.maxAttempts` 设为 1，失败交给服务层按不确定投递处理。

### 5a. 组合 transport 只暴露成员实现的可选能力

服务层用 `transport.react`、`presence`、`progress`、`pairing` 是否存在来判断能力。`combineMessagingTransports` 原先总是定义这些方法，组合后“没有这个能力”变成“有但调用会抛错”。加入飞书后，所有部署都会经过组合 transport，因此改为：只有至少一个成员实现了某个可选方法，组合后的对象才定义它。

### 6. 共享枚举与托管配置

- `ChannelProvider` 增加 `'feishu'`；线程来源、分析事件的渠道枚举、桌面端渠道列表同步增加。分析只发送枚举值。
- `managedChannelEnvironment` 增加 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_ALLOWED_OPEN_ID`、`FEISHU_DOMAIN`；任一非空即为托管，规则与 `TELEGRAM_*` 相同。`.env.example` 同步。
- 校验：`open_id` 为 `^ou_[A-Za-z0-9]{1,64}$`，应用 ID 为 `^cli_[A-Za-z0-9]{1,64}$`，`FEISHU_DOMAIN` 只接受 `feishu` 或 `lark`。

### 7. 错误

飞书错误保留 `LarkChannelError.code`、飞书错误码与原因；显示和记录前用现有的 `modelServiceError` 式替换移除 `client_secret`。长连接断开由 channel SDK 自动重连；无法恢复时渠道状态显示失败原因，**Reconnect** 用已保存凭证重建 transport。

## Risks / Trade-offs

- [同一应用在桌面端与自托管服务器同时连接时，飞书会把事件分给两条连接，消息时有时无] → 文档写明一个应用只能在一处连接；第一版不做检测。
- [`registerApp` 的返回格式或 `PersonalAgent` 默认权限未来变化] → 注册结果用 schema 校验，缺字段时按规范失败并显示原因；依赖锁定次要版本。
- [**Disconnect** 后应用仍留在 owner 的飞书中] → 断开确认和文档提示在飞书开发者后台删除应用。
- [服务重启时进行中的注册丢失] → 面板显示失败，owner 重新扫码；不持久化设备码。
- [确认消息为固定文本，不随对话语言变化] → 只取 owner 的 `locale` 选择中文或英文；后续对话照常由模型撰写。
- [新增依赖 `@larksuiteoapi/node-sdk` 体积较大] → 只在 `src/providers/feishu/` 引入，由 `composition.ts` 选择；不进入 web 包。

## Migration Plan

无数据迁移，功能随版本发布。回滚有一个坑：`channel-settings.ts` 的 `environment()` 对每一行调用 `providerSchema.parse(row.provider)`，旧版本遇到已保存的 `feishu` 行会抛错，导致所有渠道设置无法读取。因此回滚前需要先在 Nod 中断开飞书（删除该行），或手动删除 `channel_settings` 中 `provider='feishu'` 的行。
