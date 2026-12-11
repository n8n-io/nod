## ADDED Requirements

### Requirement: 升级飞书应用权限

系统 SHALL 为已连接、且应用缺少飞书渠道当前所需权限的 owner，在 **Channels** 的飞书卡片上提供 **升级权限**。升级通过一次扫码更新已有应用，MUST NOT 新建应用、改变允许的发送者或重发连接确认消息。扫码结果中的应用或扫码人与已保存的不一致时，升级 MUST 失败并说明原因，且不保存任何改动。升级完成前，飞书渠道保持升级前的行为。

#### Scenario: 升级成功

- **WHEN** 已连接的 owner 选择 **升级权限**，并用绑定的飞书账号扫码确认
- **THEN** 系统更新已保存的应用权限，飞书卡片不再显示 **升级权限**，允许的发送者不变，飞书私聊中不出现新的确认消息

#### Scenario: 其他账号扫码

- **WHEN** 升级时扫码的飞书账号不是绑定的发送者
- **THEN** 升级失败并说明扫码账号与已连接的账号不一致，凭证、允许的发送者和权限都不改变

#### Scenario: 升级前的行为

- **WHEN** owner 尚未升级权限
- **THEN** 飞书渠道照常收发文字，行为与升级前相同

#### Scenario: 关闭面板

- **WHEN** owner 在扫码完成前关闭升级面板
- **THEN** 系统取消这次升级，已有的连接和权限保持不变

#### Scenario: 不主动提醒

- **WHEN** 飞书渠道可以升级权限
- **THEN** 只有 **Channels** 页面显示 **升级权限**，系统不在飞书私聊中发送升级提醒

## MODIFIED Requirements

### Requirement: 扫码创建飞书应用

系统 SHALL 在 **Channels** 页面提供飞书扫码设置：服务端发起只允许新建应用的飞书注册流程，并只在需要 owner key 的私密设置面板中显示二维码。注册 SHALL 一次申请飞书渠道所需的全部权限，包括卡片按钮回调、消息表情事件和消息资源读写。二维码 MUST NOT 被保存、写入日志、发送到分析或进入聊天。

#### Scenario: 显示二维码

- **WHEN** owner 在 **Channels** 页面选择连接飞书
- **THEN** 设置面板显示飞书注册二维码及其过期时间，且该二维码不出现在渠道设置、日志或分析数据中

#### Scenario: 申请全部权限

- **WHEN** owner 扫码并在飞书中查看要创建的应用
- **THEN** 飞书列出卡片按钮回调、消息表情事件和消息资源读写权限，连接完成后飞书卡片不显示 **升级权限**

#### Scenario: 关闭面板取消注册

- **WHEN** owner 在扫码完成前关闭设置面板
- **THEN** 系统取消这次注册，不保存任何凭证，飞书渠道保持未连接

#### Scenario: 二维码过期

- **WHEN** 二维码在扫码前过期
- **THEN** 面板说明二维码已过期并允许重新开始，系统不保存任何凭证

### Requirement: 服务器托管配置

自托管服务器 SHALL 支持用 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_ALLOWED_OPEN_ID` 及可选的域名设置和权限版本 `FEISHU_PERMISSIONS` 配置飞书渠道。任一飞书变量非空时，该渠道由服务器托管：**Channels** 页面 MUST NOT 编辑或删除其配置，也不提供扫码设置或 **升级权限**，但仍提供 **Reconnect**。`FEISHU_PERMISSIONS` 为空时，渠道按升级前的权限运行。

#### Scenario: 环境变量配置

- **WHEN** 服务器设置了三个飞书变量并应用配置
- **THEN** 飞书渠道以托管状态连接，只接受 `FEISHU_ALLOWED_OPEN_ID` 的私聊

#### Scenario: 托管渠道的设置页面

- **WHEN** 飞书渠道由服务器托管，owner 打开 **Channels** 页面
- **THEN** 页面不显示扫码设置、**升级权限** 和删除选项，只显示状态与 **Reconnect**

#### Scenario: 托管渠道声明权限版本

- **WHEN** 管理员在飞书开发者后台为应用开启所需权限，并设置 `FEISHU_PERMISSIONS` 为当前版本
- **THEN** 飞书渠道按已升级的权限运行

#### Scenario: 无效的权限版本

- **WHEN** `FEISHU_PERMISSIONS` 不是 Nod 认识的版本
- **THEN** 应用配置失败并说明 `FEISHU_PERMISSIONS` 的可用取值
