# Tasks

## 1. 实测升级路径

- [x] 1.1 用一个临时的个人飞书账号手动实测（不进自动化测试、不提交脚本或结果）：先按第一版方式创建应用，再以该 `appId` 和全部 `addons`、不传 `createOnly` 调用 `registerApp` 扫码。记录：扫码页是否更新已有应用；返回的 `client_id`、`open_id` 是否与原来一致；`client_secret` 是否变化；无需发布版本时能否收到卡片回调和表情事件、能否下载私聊中的图片。可行则继续；不可行则先按 `design.md` 风险一节修改 spec 与设计，再继续
- [x] 1.2 根据实测固定 `addons` 中的回调、事件和权限名称，并确认新建应用时飞书确认页列出这些权限

## 2. 渠道能力声明

- [x] 2.1 `MessagingChannel` 增加 `buttons` 与 `liveProgress`；Telegram 在 `src/providers/chat-sdk/` 中声明两项，WhatsApp 与飞书不声明。确认 `pnpm run typecheck` 通过
- [x] 2.2 `src/server/channels.ts`：`acceptApproval`、`acceptInteraction`、投递时的审批与选择按钮、`progressStep` 改为按能力判断，SQL 中的渠道名改为参数，去掉函数名里的 Telegram。在 `tests/channel-delivery.test.ts` 验证 Telegram 的审批按钮、选择按钮和进度行为不变，未声明 `buttons` 的渠道不带按钮、其按钮点击被忽略

## 3. 注册与升级

- [x] 3.1 `src/providers/feishu/setup.ts`：新建注册带上全部 `addons`；`begin` 增加升级模式（传入 `appId`，不传 `createOnly` 与 `appPreset`）；升级结果用不发消息的接口（`getAppInfo`）检查凭证，`client_id`、`open_id` 与已保存值的比对在 3.2 的服务端完成。在 `tests/channel-delivery.test.ts` 用替身 `registerApp` 验证：新建时带 `createOnly` 和 `addons`，升级时带 `appId`、不带 `createOnly`，凭证检查失败时错误不含密钥
- [x] 3.2 `src/server/channel-settings.ts`：权限版本存入渠道摘要并由 `environment()` 映射为 `FEISHU_PERMISSIONS`；新建连接记为 `2`；`POST /api/channel-settings/feishu/registration` 接受 `{ "upgrade": true }`，只在已连接、非托管且版本低于 `2` 时可用；升级结果的 `client_id`、`open_id` 必须与已保存的一致；升级成功后保存密钥与版本、重建 transport、不发确认消息。在 `tests/channel-delivery.test.ts`（飞书设置流程所在文件）和 `tests/channel-application.test.ts` 验证：其他 `open_id` 或其他应用的升级结果被拒绝且不保存任何改动；升级不调用确认发送；托管时升级不可用；没有 owner key 的升级请求被拒绝
- [x] 3.3 状态接口向页面提供 `upgradeAvailable`。在 `tests/channel-delivery.test.ts` 验证第一版连接为 `true`，新建或已升级的连接为 `false`，托管渠道不提供
- [x] 3.4 托管配置：`FEISHU_PERMISSIONS` 加入飞书托管变量，只接受空值或 `2`；`.env.example` 与 `docs/src/content/docs/deploy/configuration.md` 说明该变量和需在开发者后台开启的回调、事件和权限。在 `tests/channel-delivery.test.ts` 验证无效取值让配置失败并给出可用取值，运行 `pnpm run format:check`

## 4. Web 与文档

- [x] 4.1 `src/web/pages/channels.tsx` 与 `src/web/components/feishu-setup.tsx`：`upgradeAvailable` 时在飞书卡片显示 **升级权限**，复用扫码面板，关闭面板取消升级，失败时显示原因。用 `pnpm dev` 打开 **Channels** 页面，分别以第一版连接、已升级连接和托管渠道目视确认
- [x] 4.2 `docs/src/content/docs/use/channels.mdx` 的飞书部分说明 **升级权限**：何时出现、扫码更新已有应用、必须用已连接的账号扫码、升级前保持纯文字。按 `docs/src/content/docs/contribute/write-docs.mdx` 检查，运行 `pnpm --dir docs build`

## 5. 集成检查

- [x] 5.1 运行 `pnpm run check` 和 `pnpm test`，确认全部通过
- [x] 5.2 用临时的个人飞书账号手动检查：第一版连接经 **升级权限** 扫码后仍能私聊往返、允许的发送者不变、私聊中没有新的确认消息；用其他账号扫码时升级失败（经 owner 同意，以 `tests/channel-delivery.test.ts` 的自动化用例为准，未手动实测）；本地诊断日志中没有 `open_id`、应用 ID 或消息内容

## Workflow follow-up

- 本 change 完成后，依次为表情回应、审批与选择按钮、文件和语音、进度卡片各开一个 change；进度卡片的形态（编辑原消息、首条消息发成卡片、或另发进度卡片）在该 change 中决定。
