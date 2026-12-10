# Design

## Context

动机与范围见 `proposal.md`，行为契约见 `specs/feishu-channel/spec.md`。

- `MessagingTransport`（`src/ports/messaging.ts`）已经有 `approval`、`interaction`、`react`、`presence`、`progress` 和附件，四项飞书功能都不需要改端口。
- `src/server/channels.ts` 中有几处只认 Telegram：`acceptApproval` 与 `acceptInteraction` 开头的 `channelId !== 'telegram'`；审批查询里的 `i.provider='telegram'`；投递时只给 Telegram 计算 `approval` 与 `interaction`；`progressStep` 只取 `telegram:` 渠道和 `i.provider='telegram'`。表情（`react`、`acknowledgeStep`、`acceptReaction`）、输入状态（`presenceStep`）和附件入站（`supportsAttachments`）已经与渠道无关。
- `combineMessagingTransports` 只要有一个成员实现了可选方法，组合后就定义它（v1 设计 5a），所以“transport 有 `progress`”不能说明某个渠道支持进度。
- 第一版注册（`src/providers/feishu/setup.ts`）以 `createOnly: true` 调用 `registerApp`，不传 `addons`。`registerApp` 传入 `appId`（作为 `clientID`）且不传 `createOnly` 时，扫码页更新该应用，`addons` 随链接带上。
- 实测（2026-12-10，个人飞书）：以已有应用的 `appId` 和第 2 节的 `addons` 扫码后，`client_id`、`client_secret` 与扫码人 `open_id` 都不变；无需发布版本即可收到卡片回调与表情事件，并上传图片和文件。新建时直接带上同一份 `addons` 可以完成创建，私聊中的图片（PNG）和语音（Ogg，带时长）都能下载。
- 渠道设置解密时拒绝未知的键（`openChannelSettings` 对 `fields[provider]` 以外的键抛错），渠道摘要 `summarySchema` 是非严格的 `z.object`，读取时丢弃未知字段。

## Goals / Non-Goals

**Goals:**

- 一处声明渠道能力，服务层不再按渠道名判断按钮与进度。
- 新建与升级共用一条扫码流程，升级不改变绑定关系。
- 回滚到旧版本时，已升级的飞书设置仍可读取。

**Non-Goals:**

- 不实现四项飞书功能本身；本 change 中飞书不声明任何新能力。
- 不检测应用在飞书后台的实际权限；以 Nod 保存的权限版本为准。
- 不改变 WhatsApp 的行为。

## Decisions

### 1. `MessagingChannel` 声明按钮与进度能力

`MessagingChannel` 增加 `buttons?: true` 和 `liveProgress?: true`。服务层改为：

- `acceptApproval`、`acceptInteraction`：渠道未声明 `buttons` 时忽略；SQL 中的 `'telegram'` 改为该渠道 ID。
- 投递：目标渠道声明 `buttons` 时才计算 `approval` 与 `interaction`；transport 仍以 `approvalButtons: true` 报告是否真的带了按钮（Telegram webhook 未开启回调时照旧退回文字）。
- `progressStep`：只取声明 `liveProgress` 的渠道，SQL 中的 provider 改为参数。
- `pendingTelegramApproval` 等函数去掉渠道名，逻辑不变。

Telegram 声明两项，WhatsApp 都不声明，行为不变。

- 备选：按 transport 上是否有方法判断。组合 transport 让这个判断失真。
- 备选：在服务层维护渠道名列表。每加一个渠道都要改服务层，违反“共享问题一处修好”。

### 2. 一次申请全部 `addons`

`src/providers/feishu/setup.ts` 定义一份 `addons`，同时用于新建和升级：

- callbacks：`card.action.trigger`（审批与选择按钮）
- events：`im.message.reaction.created_v1`、`im.message.reaction.deleted_v1`（owner 的表情）
- scopes：消息资源读写（下载入站文件和语音、上传出站文件）

确切的事件名与权限名在实测任务中核对后固定。`preset` 保持默认，保留 `PersonalAgent` 已验证的默认权限。这份 `addons` 对应权限版本 `2`；第一版没有记录，视为 `1`。

### 3. 升级是注册的一种模式

`ChannelRegistration.begin(signal, upgrade?)` 增加可选的升级参数（已保存的 `appId`）。升级时以该 `appId`、全部 `addons` 调用 `registerApp`，不传 `createOnly` 和 `appPreset`。

```
upgrade scan succeeded
  -> client_id must equal saved FEISHU_APP_ID           else fail, nothing saved
  -> user_info.open_id must equal FEISHU_ALLOWED_OPEN_ID else fail, nothing saved
  -> check the returned credentials without sending a message
       failed -> status failed with Feishu's code and reason, nothing saved
  -> save secret (it may have changed) and permissions 2
  -> options.apply(environment)   (rebuilds the Feishu transport)
  -> status connected
```

不发连接确认消息：渠道已经连通，确认消息只会在私聊里多出一条无意义的通知。凭证检查用不产生消息的接口（取应用信息或 tenant access token），确保保存的密钥可用。

路由沿用 `/api/channel-settings/feishu/registration`：`POST` 请求体为空时新建，为 `{ "upgrade": true }` 时升级，`GET`、`DELETE` 不变；均需 owner key 并返回 `Cache-Control: no-store`。升级只在渠道已连接、非托管且权限版本低于当前版本时可用，否则返回 `pairing_unavailable`。注册任务仍只在内存中，服务重启后需要重新扫码。

- 备选：断开后重新连接。会新建应用、留下旧应用，飞书私聊也会换成新的会话；只作为实测失败时的退路（见风险）。

### 4. 权限版本存在渠道摘要里

权限版本写入渠道摘要（`summary.permissions`），不写进加密的凭证。`environment()` 把它映射为 `FEISHU_PERMISSIONS` 交给 transport；托管配置直接读环境变量。

- 理由：解密时拒绝未知键，把新键写进密文会让旧版本读取全部渠道设置时报错，扩大 v1 已有的回滚坑。摘要读取时丢弃未知字段，旧版本照常工作。
- 摘要不加密，但权限版本不是机密；被改大只会让功能调用因飞书权限不足而失败，不影响身份与发送者限制。

渠道状态向页面提供 `upgradeAvailable`，页面据此显示 **升级权限** 并复用扫码面板。

### 5. 托管配置

`FEISHU_PERMISSIONS` 加入飞书的托管变量，只接受空值或 `2`，其他值在应用配置时报错并说明可用取值。与其他 `FEISHU_*` 一样，非空即为托管。`.env.example` 与配置文档同步说明：需先在飞书开发者后台开启第 2 节的回调、事件和权限。

## Risks / Trade-offs

- [飞书以后改变升级扫码的行为] → 升级结果照常校验 `client_id` 与 `open_id`，不一致或缺字段时失败并显示原因。
- [升级可能轮换 `client_secret`，实测未发生] → 凭证检查通过后保存返回的密钥并重建 transport；重建前发出的消息按现有逻辑处理不确定投递。
- [`addons` 中的名称写错会让飞书拒绝注册] → 飞书的错误码与原因照常显示；实测任务固定名称。
- [服务层改为按能力判断，可能改变 Telegram 的审批或进度] → 扩展现有的投递与渠道测试，覆盖 Telegram 审批按钮、选择按钮和进度在改动前后一致，WhatsApp 不带按钮。
- [以保存的版本为准，owner 可能在飞书后台手动撤销权限] → 后续功能调用失败时显示飞书的错误；不做探测。

## Migration Plan

无数据迁移。第一版连接视为权限版本 `1`，页面显示 **升级权限**；新连接直接为 `2`。回滚：权限版本只在摘要中，旧版本忽略它；第一版的回滚说明（先断开飞书或删除 `provider='feishu'` 的行）仍然适用于回滚到不认识飞书的版本。
