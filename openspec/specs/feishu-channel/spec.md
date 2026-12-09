# feishu-channel Specification

## Purpose

让个人飞书（及 Lark）用户通过与 Nod 机器人的私聊，使用与 Nod 应用相同的对话、记忆和任务，并保证只有完成扫码绑定的本人能与 Nod 对话。

## Requirements

### Requirement: 扫码创建飞书应用

系统 SHALL 在 **Channels** 页面提供飞书扫码设置：服务端发起只允许新建应用的飞书注册流程，并只在需要 owner key 的私密设置面板中显示二维码。二维码 MUST NOT 被保存、写入日志、发送到分析或进入聊天。

#### Scenario: 显示二维码

- **WHEN** owner 在 **Channels** 页面选择连接飞书
- **THEN** 设置面板显示飞书注册二维码及其过期时间，且该二维码不出现在渠道设置、日志或分析数据中

#### Scenario: 关闭面板取消注册

- **WHEN** owner 在扫码完成前关闭设置面板
- **THEN** 系统取消这次注册，不保存任何凭证，飞书渠道保持未连接

#### Scenario: 二维码过期

- **WHEN** 二维码在扫码前过期
- **THEN** 面板说明二维码已过期并允许重新开始，系统不保存任何凭证

### Requirement: 绑定扫码人为唯一发送者

系统 SHALL 把飞书注册结果中扫码人的 `open_id` 保存为该渠道唯一允许的发送者。注册结果缺少 `open_id` 时，设置 MUST 失败并说明原因，系统 MUST NOT 改用其他方式（例如第一个发消息的人）自动绑定。

#### Scenario: 注册返回 open_id

- **WHEN** owner 用飞书扫码并确认创建应用，注册结果包含应用凭证和 `open_id`
- **THEN** 系统加密保存凭证，并把该 `open_id` 记为唯一允许的发送者

#### Scenario: 注册未返回 open_id

- **WHEN** 注册结果包含应用凭证但没有 `open_id`
- **THEN** 设置失败并说明飞书未返回扫码人身份，渠道保持未连接，不保存允许的发送者

### Requirement: 连接确认消息

保存凭证后，系统 SHALL 主动向绑定的 `open_id` 发送一条私聊消息，只有送达后才把渠道标记为已连接。发送失败时，系统 MUST 显示飞书返回的错误码与原因，渠道保持未完成状态。

#### Scenario: 确认消息送达

- **WHEN** 凭证已保存且向绑定的 `open_id` 发送确认消息成功
- **THEN** 渠道显示为已连接，owner 的飞书中出现与机器人的私聊会话

#### Scenario: 确认消息失败

- **WHEN** 向绑定的 `open_id` 发送确认消息时飞书返回错误
- **THEN** 设置面板显示飞书的错误码与原因，渠道不显示为已连接

### Requirement: 只接受绑定发送者的私聊

系统 SHALL 只处理来自绑定 `open_id` 的私聊消息。群聊消息（包括提及机器人的消息）和其他发送者的消息 MUST 被忽略，不进入对话、不触发任务，也不下载其中的任何内容。

#### Scenario: 绑定发送者的私聊

- **WHEN** 绑定的 `open_id` 在与机器人的私聊中发送文字消息
- **THEN** 消息进入 owner 的共享对话并由 Nod 处理

#### Scenario: 其他发送者

- **WHEN** 同一租户中另一个用户私聊机器人
- **THEN** 系统忽略该消息，不回复、不进入对话

#### Scenario: 群聊提及

- **WHEN** 机器人被拉进群聊，且绑定的 `open_id` 在群中提及机器人
- **THEN** 系统忽略该消息

### Requirement: 文字收发

系统 SHALL 在飞书私聊中以文字回复 Nod 的消息，并保留粗体、列表、链接、引用和代码等格式；超过单条消息上限的回复 MUST 拆成多条按顺序发送。

#### Scenario: 普通回复

- **WHEN** Nod 对飞书来的消息生成带 markdown 格式的回复
- **THEN** 回复以飞书能渲染的格式出现在同一私聊中

#### Scenario: 长回复

- **WHEN** 回复超过飞书单条消息上限
- **THEN** 回复被拆成多条消息按顺序送达，内容不丢失

### Requirement: 回复关系

系统 SHALL 识别 owner 对某条 Nod 消息的直接回复，并把它交给该消息所属的问题、审批或任务；Nod 的回复 SHALL 引用其所回应的消息。审批 MUST 能通过直接回复审批问题并作答来完成。

#### Scenario: 回复审批问题

- **WHEN** owner 在飞书中直接回复一条审批问题，内容为同意
- **THEN** 系统按该审批的确切动作和参数记录同意，与在其他渠道作答的效果相同

#### Scenario: 回复任务消息

- **WHEN** owner 直接回复某个任务发出的消息
- **THEN** 该回复进入对应任务，而不是开启新任务

### Requirement: 第一版不支持的内容

飞书渠道第一版 SHALL 只支持文字。owner 发来图片、文件、语音、贴纸等非文字内容时，系统 MUST 回复说明当前只支持文字且不下载该内容；Nod 回复中的文件 MUST 留在 Nod 中，并在飞书中提示打开 Nod 获取。

#### Scenario: 收到图片

- **WHEN** 绑定的 `open_id` 发送一张图片
- **THEN** 系统不下载图片，并在私聊中说明飞书渠道目前只支持文字

#### Scenario: 回复含文件

- **WHEN** Nod 对飞书来的请求生成了带文件的回复
- **THEN** 回复文字送达飞书，并附带提示：文件请在 Nod 中获取

### Requirement: 飞书与 Lark 域名

系统 SHALL 根据注册结果中的租户品牌选择开放平台域名：飞书使用飞书域名，Lark 使用 Lark 域名。该选择 MUST 随凭证一起保存，并在重连时沿用。

#### Scenario: Lark 账号扫码

- **WHEN** 扫码人属于 Lark 租户
- **THEN** 系统使用 Lark 域名完成连接确认和后续收发

### Requirement: 凭证与身份保护

飞书应用凭证 SHALL 加密保存在 Nod 安装中，MUST NOT 进入模型提示、沙箱、浏览器、分析、聊天或日志。显示或记录的错误 MUST 先移除凭证；诊断日志 MUST NOT 包含消息内容、`open_id` 或应用 ID。

#### Scenario: 设置错误包含凭证

- **WHEN** 飞书返回的错误文本中包含应用密钥
- **THEN** 显示和记录的错误中该密钥被替换为 `[redacted]`

#### Scenario: 忽略消息的诊断记录

- **WHEN** 系统忽略一条来自其他发送者或群聊的消息
- **THEN** 诊断日志只记录固定的原因类别，不记录发送者、会话 ID 或消息内容

### Requirement: 重连与断开

系统 SHALL 为飞书渠道提供 **Reconnect** 和 **Disconnect**。**Reconnect** 用已保存的凭证重新建立长连接并保留绑定的发送者；**Disconnect** 在 owner 确认后删除凭证和绑定，并说明飞书中的应用需要 owner 在飞书开发者后台自行删除。

#### Scenario: 重连

- **WHEN** 飞书消息停止送达，owner 选择 **Reconnect**
- **THEN** 系统用已保存的凭证重新连接，绑定的发送者不变

#### Scenario: 断开

- **WHEN** owner 选择 **Disconnect** 并确认
- **THEN** 系统删除飞书凭证和绑定，停止接收飞书消息，并提示在飞书开发者后台删除该应用

### Requirement: 连接状态与最近消息

系统 SHALL 在 **Channels** 页面显示飞书渠道的连接状态，以及最近一次收到 owner 飞书消息的时间（或尚未收到）。长连接失败时 MUST 显示飞书返回的原因。

#### Scenario: 收到消息后更新

- **WHEN** 绑定的 `open_id` 发来一条消息
- **THEN** **Channels** 页面上飞书渠道的最近消息时间更新

#### Scenario: 长连接失败

- **WHEN** 飞书拒绝长连接
- **THEN** 渠道显示连接失败及飞书给出的原因

### Requirement: 主动消息投递

当 owner 最近一次是从飞书给 Nod 发消息时，定时任务结果、提醒和其他 Nod 主动发起的消息 SHALL 发往飞书私聊，并同时出现在 Nod 应用的对话中。

#### Scenario: 定时任务结果

- **WHEN** owner 上一次从飞书发消息，随后一个定时任务产生结果
- **THEN** 结果发到飞书私聊，并出现在 Nod 应用中

### Requirement: 私密步骤留在 Nod 应用

飞书来的任务需要密码、已保存登录、应用登录、验证码或支付确认时，系统 SHALL 在飞书中提示打开 Nod 完成，MUST NOT 把这些步骤的链接或内容发到飞书。

#### Scenario: 需要已保存登录

- **WHEN** 飞书来的任务需要使用已保存的登录
- **THEN** 飞书只收到“请打开 Nod 继续”的提示，完成后结果回到飞书私聊

### Requirement: 服务器托管配置

自托管服务器 SHALL 支持用 `FEISHU_APP_ID`、`FEISHU_APP_SECRET`、`FEISHU_ALLOWED_OPEN_ID` 及可选的域名设置配置飞书渠道。任一飞书变量非空时，该渠道由服务器托管：**Channels** 页面 MUST NOT 编辑或删除其配置，也不提供扫码设置，但仍提供 **Reconnect**。

#### Scenario: 环境变量配置

- **WHEN** 服务器设置了三个飞书变量并应用配置
- **THEN** 飞书渠道以托管状态连接，只接受 `FEISHU_ALLOWED_OPEN_ID` 的私聊

#### Scenario: 托管渠道的设置页面

- **WHEN** 飞书渠道由服务器托管，owner 打开 **Channels** 页面
- **THEN** 页面不显示扫码设置和删除选项，只显示状态与 **Reconnect**
