# Proposal

## Why

Nod 目前只能通过 Telegram 和 WhatsApp 在手机上对话，飞书用户没有可用的聊天渠道。飞书官方的 `PersonalAgent` 扫码建应用流程已经实测可行：扫一次码即可拿到应用凭证和扫码人在该应用下的 `open_id`，长连接无需公网回调，机器人可主动发出第一条私聊消息，因此可以用比 Telegram 更少的步骤接入个人飞书。

## What Changes

- 新增飞书渠道：在 **Channels** 页面连接个人飞书，与 Nod 应用共享同一个对话、记忆和任务。
- 扫码建应用：服务端以 `PersonalAgent`、`createOnly` 发起飞书的设备码注册，二维码只在私密设置面板显示；扫码返回的 `open_id` 成为唯一允许的发送者，不使用配对码。
- 连接确认：凭证保存后，Nod 主动向该 `open_id` 发一条私聊消息，送达才算连接完成；失败时显示飞书返回的错误原因。
- 消息通道：通过飞书长连接收发消息，只处理私聊，忽略群聊；文字双向收发，回复带引用关系，使审批与任务可以用“直接回复”作答；`/usage`、`/tasks`、`/stop` 等命令按文字处理。
- 自动区分飞书与 Lark：根据扫码结果的 `tenant_brand` 选择开放平台域名。
- 服务器托管配置：自托管可用 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_ALLOWED_OPEN_ID` 配置，规则与现有 `TELEGRAM_*` 一致。
- 沿用现有渠道行为：**Reconnect**、**Disconnect**、最近一次收到消息的时间、主动消息发往“上次使用的聊天应用”、加密保存凭证、私密步骤（登录、支付）只在 Nod 应用中完成。
- 第一版不做：审批按钮（交互卡片）、文件与语音、表情回应（含排队消息的 👀）、进度卡片与输入状态、企业租户的手填 App ID/Secret 设置。渠道不声明 `supportsAttachments` 与 `presenceMs`，由现有逻辑降级处理。
- 文档：更新 `docs/src/content/docs/use/channels.mdx` 与 `docs/src/content/docs/deploy/configuration.md`。

## Capabilities

### New Capabilities

- `feishu-channel`: 个人飞书作为 Nod 的聊天渠道，涵盖扫码建应用与身份绑定、连接确认、私聊文字收发、发送者限制、重连与断开、服务器托管配置。

### Modified Capabilities

无。仓库目前没有已发布的 spec，Telegram 与 WhatsApp 的行为不变。

## Impact

- 依赖：新增 `@larksuite/channel`（依赖 `@larksuiteoapi/node-sdk`）。不使用 `@larksuite/vercel-chat-adapter`，它只有 WebSocket 而 `handleWebhook()` 返回 501，不适合 `src/providers/chat-sdk/index.ts` 以 `receive()` 为中心的结构。
- 新 provider：`src/providers/` 下新增飞书 transport，实现 `MessagingTransport`，经 `combineMessagingTransports` 在 `src/server/composition.ts` 接入。
- 共享类型与枚举：`ChannelProvider`（`src/shared/contracts.ts`）、线程来源（`src/server/thread.ts`）、分析事件的渠道枚举（`src/server/analytics-events.ts`、`src/server/analytics.ts`）、桌面端渠道列表（`desktop/main/main.mjs`）。
- 渠道设置：`src/server/channel-settings.ts` 增加飞书字段、扫码注册流程与托管环境变量；`src/ports/channel-settings.ts` 增加飞书 ID 校验。
- Web：`src/web/pages/channels.tsx` 增加飞书卡片与扫码面板。
- 数据库：`channel_settings.provider` 是普通文本列，无需迁移。
- 测试：扩展 `tests/channels.test.ts`、`tests/channel-delivery.test.ts` 等现有文件，覆盖发送者限制、绑定与投递契约，使用合成数据，不连真实飞书。
