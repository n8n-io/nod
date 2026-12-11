# Proposal

## Why

飞书渠道第一版只支持文字，审批按钮、文件和语音、表情回应、进度卡片都没有做。这四项功能依赖第一版扫码创建的应用所没有的飞书权限（卡片回调、表情事件、资源读写），而服务层的审批按钮、选择按钮和进度只为 Telegram 实现。先把这两个共同前提一次解决，后面四项功能才能各自独立地加入，且已连接的用户只需扫一次码。

## What Changes

- 本 change 是飞书渠道扩展的基础，之后按功能各开一个 change，建议顺序：表情回应、审批与选择按钮、文件和语音、进度卡片。四项功能计划在同一个桌面版本中发布。
- 一次申请全部权限：扫码创建应用时同时申请卡片回调、消息表情事件和消息资源读写权限，覆盖后续四项功能。
- 升级权限：已连接第一版的 owner 在 **Channels** 的飞书卡片上选择 **升级权限**，扫一次码更新已有应用，不新建应用、不改绑发送者、不重发连接确认。扫码人或应用与已保存的不一致时升级失败并说明原因。不在飞书中主动提醒升级。
- 权限版本：随凭证保存应用的权限版本。升级前飞书保持第一版的纯文字行为；后续功能只在权限版本达标时启用。
- 退路：如果实测表明飞书不允许为 `PersonalAgent` 应用补权限，**升级权限** 改为 **重新连接以启用新功能**，新建一个带全部权限的应用，并提示在飞书开发者后台删除旧应用。
- 服务器托管：新增 `FEISHU_PERMISSIONS`，由管理员在开发者后台开启权限后设置；托管渠道不显示 **升级权限**。
- 渠道能力声明：服务层的审批按钮、选择按钮和进度改为按渠道声明的能力判断，不再只认 Telegram。Telegram 声明这些能力，行为不变；本 change 中飞书不声明，由后续 change 逐项打开。
- 文档：更新 `docs/src/content/docs/use/channels.mdx`（升级权限）与 `docs/src/content/docs/deploy/configuration.md`（`FEISHU_PERMISSIONS`）。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `feishu-channel`：扫码创建应用时申请全部权限；新增升级已有应用权限的要求；服务器托管配置增加权限版本。

## Impact

- 飞书设置：`src/providers/feishu/setup.ts` 的注册流程增加 `addons` 与升级模式（传入已保存的 `appId`、不传 `createOnly`）；`src/ports/channel-settings.ts` 的注册端口增加升级参数。
- 渠道设置：`src/server/channel-settings.ts` 增加升级流程、权限版本字段与 `FEISHU_PERMISSIONS`，渠道摘要向页面提供是否可升级。
- 消息端口与服务层：`src/ports/messaging.ts` 的 `MessagingChannel` 增加按钮与进度能力；`src/server/channels.ts` 中 `acceptApproval`、`acceptInteraction`、投递时的审批与选择按钮、`progressStep` 改为按能力判断；`src/providers/chat-sdk/` 中 Telegram 声明能力。
- Web：`src/web/pages/channels.tsx` 与 `src/web/components/feishu-setup.tsx` 增加 **升级权限** 入口，复用扫码面板。
- 测试：扩展 `tests/channels.test.ts`、`tests/channel-delivery.test.ts`、`tests/channel-application.test.ts`，使用合成数据，不连真实飞书。
- 数据库：权限版本存进加密的渠道设置，无需迁移。
