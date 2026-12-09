# Tasks

## 1. 依赖与共享类型

- [x] 1.1 在根 `package.json` 加入 `@larksuite/channel`（锁定次要版本），确认 `pnpm install` 成功，且 `pnpm run lint` 中的 `scripts/check-architecture.mjs` 没有报告 `src/providers` 之外的引用
- [x] 1.2 `ChannelProvider` 增加 `'feishu'`，同步线程来源（`src/server/thread.ts`）、分析事件渠道枚举（`src/server/analytics-events.ts`、`src/server/analytics.ts`）、`composition.ts` 中的来源映射和桌面端渠道列表（`desktop/main/main.mjs`），确认 `pnpm run typecheck` 和 `pnpm desktop:test` 通过
- [x] 1.3 在 `src/ports/channel-settings.ts` 增加飞书 `open_id`、应用 ID、域名的校验规则，以及注册端口的类型（开始、查询、取消，状态沿用 `ChannelLinkStatus`），确认 `pnpm run typecheck` 通过

## 2. 飞书 transport

- [x] 2.1 在 `src/providers/feishu/` 实现 `MessagingTransport`：读取 `FEISHU_*` 配置，建立长连接，声明 `feishu` 渠道（不声明 `supportsAttachments`、`presenceMs`），`close()` 断开连接，确认 `pnpm run typecheck` 通过
- [x] 2.2 入站映射与过滤：私聊文字映射为 `InboundMessage`（`accountId`、`senderId`、`threadId`、`replyToMessageId`）；群聊、其他发送者、机器人消息被丢弃且不调用资源下载；关闭 SDK 的文本合并与忙时合并；丢弃时只记录固定原因。在 `tests/channels.test.ts` 用合成的飞书事件验证：只有绑定 `open_id` 的私聊被接受，群聊提及和他人私聊被丢弃，日志中不含 ID 或内容
- [x] 2.3 出站：markdown 转飞书富文本（表格转逐行列表），超长按段落拆分，`replyToMessageId` 映射为回复，返回所有消息 ID。在 `tests/channel-delivery.test.ts` 用替身 HTTP 验证拆分后的多条消息 ID 都被记录、回复关系被带上
- [x] 2.4 错误：飞书错误保留 `code`、飞书错误码与原因，并移除 `client_secret`。在 `tests/channel-delivery.test.ts` 验证错误文本中的密钥被替换为 `[redacted]`

## 3. 扫码注册与设置流程

- [x] 3.1 在 `src/providers/feishu/` 实现注册端口：调用 `registerApp`（`createOnly: true`、`appPreset`），用 schema 校验结果，内存中按 `pairingId` 保存状态，取消时中止。确认 `pnpm run typecheck` 通过
- [x] 3.2 `src/server/channel-settings.ts`：增加飞书字段集合与 `managedChannelEnvironment` 的 `FEISHU_*`；注册成功后加密保存凭证、`open_id` 和域名；缺少 `open_id` 时失败且不保存。在 `tests/channels.test.ts` 验证：缺少 `open_id` 的注册结果不产生任何已保存配置；托管环境下不提供注册
- [x] 3.3 增加 `POST/GET/DELETE /api/channel-settings/feishu/registration`，需要 owner key、响应 `no-store`。在 `tests/channels.test.ts` 验证没有 owner key 的请求被拒绝，二维码 URL 不出现在 `/api/channel-settings` 的状态响应中
- [x] 3.4 在飞书 setup verifier 的 `register()` 中发送确认消息（固定文本，按 owner `locale` 选择中文或英文）；成功则激活，失败返回带飞书原因的 `activation_pending`。在 `tests/channels.test.ts` 用替身发送验证：发送失败时渠道不显示为已连接
- [x] 3.5 在 `src/server/composition.ts` 选择飞书 transport 与注册实现，接入 `combineMessagingTransports` 和 `createChannelSettings`；在 `tests/channel-application.test.ts` 验证配置了 `FEISHU_*` 时 `feishu` 渠道出现在状态中，且 Telegram、WhatsApp 的组合不受影响
- [x] 3.6 `.env.example` 增加 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_ALLOWED_OPEN_ID`、`FEISHU_DOMAIN`；`docs/src/content/docs/deploy/configuration.md` 的渠道部分写明这些变量和托管规则，确认 `pnpm run format:check` 通过

## 4. 服务层行为

- [x] 4.1 核对 WhatsApp Cloud 对非文字入站的处理；若没有可复用路径，在服务层按渠道未声明 `supportsAttachments` 通用地回复“目前只支持文字”，且不下载内容。在 `tests/channel-application.test.ts` 验证飞书发来的图片得到该回复、没有附件被保存
- [x] 4.2 确认审批与任务的“直接回复”路径对 `feishu` 生效（不依赖 `channelId === 'telegram'` 的按钮分支）。在 `tests/approvals.test.ts` 验证：飞书中直接回复审批问题并同意，按确切动作和参数记录一次
- [x] 4.3 确认主动消息投递和私密步骤提示对 `feishu` 生效：上次从飞书发消息后，定时结果发往飞书；需要已保存登录时飞书只收到打开 Nod 的提示。在 `tests/schedules.test.ts` 和 `tests/vault-chat-code.test.ts` 各加一个飞书用例

## 5. Web 设置界面

- [x] 5.1 在 `src/web/pages/channels.tsx` 增加飞书卡片：**Connect** 打开扫码面板（复用 WhatsApp 的二维码渲染），关闭面板时取消注册，过期时允许重新开始，确认失败时显示飞书原因；已连接后显示状态、最近消息时间、**Reconnect**、**Disconnect**（确认框提示去飞书开发者后台删除应用）；托管时隐藏扫码与删除。在本地用 `pnpm dev` 打开 **Channels** 页面，按以上状态逐一目视确认
- [x] 5.2 增加 `public/logos/feishu.svg`，确认 `pnpm run lint` 和 `pnpm run format:check` 通过
- [x] 5.3 更新 `docs/src/content/docs/use/channels.mdx`：标题与开头加入飞书；新增飞书设置标签页（扫码、确认消息、只支持私聊文字、断开后删除应用、同一应用只能一处连接）；在“文件与语音”“表情回应”“进度”等章节注明飞书第一版不支持。按 `docs/src/content/docs/contribute/write-docs.mdx` 检查，运行 `pnpm --dir docs build` 确认链接与构建通过

## 6. 集成检查

- [x] 6.1 运行 `pnpm run check` 和 `pnpm test`，确认全部通过
- [x] 6.2 用一个临时的个人飞书账号做一次手动端到端检查（不进自动化测试）：扫码连接、收到确认消息、私聊往返、回复审批问题、发图片得到只支持文字的回复、**Reconnect**、**Disconnect**；检查本地诊断日志中没有 `open_id`、应用 ID 或消息内容

## Workflow follow-up

- 开 PR 前，按 AGENTS.md 询问一次是否用 `feature-video` 技能制作功能视频，只在同意后制作。
- `openspec/` 经维护者同意作为特例提交到仓库；AGENTS.md 默认要求计划类文件放在仓库之外。
- 实现与评审完成后再归档这个 change。
