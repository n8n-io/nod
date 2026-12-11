## ADDED Requirements

### Requirement: 接收文件与语音

应用已升级权限时，系统 SHALL 把绑定的 `open_id` 在私聊中发来的图片、文件、视频和语音交给 Nod，处理方式与其他支持文件的渠道相同：文件存入共享对话的工作区，语音按 owner 的语音设置转写，富文本消息中的图片随文字一起交给 Nod。系统 MUST 在核对发送者之后才下载；单个文件超过 50 MB 时 MUST 停止下载并说明限制；无法下载的内容（例如飞书不提供的贴纸）MUST 按无法读取处理，提示 owner 在 Nod 中附上。

#### Scenario: 收到图片

- **WHEN** 绑定的 `open_id` 发送一张图片并附上一句话
- **THEN** 图片和这句话一起交给 Nod，图片出现在共享对话中

#### Scenario: 收到语音

- **WHEN** 绑定的 `open_id` 发送一条语音，且 Nod 已设置语音转写
- **THEN** 语音被转写，转写文字作为 owner 的消息交给 Nod

#### Scenario: 文件太大

- **WHEN** 绑定的 `open_id` 发送一个超过 50 MB 的文件
- **THEN** 系统停止下载，回复说明文件大小限制，不开始任务

#### Scenario: 无法下载

- **WHEN** 飞书不提供某个附件的内容
- **THEN** 系统回复说明无法读取该附件，并提示在 Nod 中附上

#### Scenario: 其他人发来的文件

- **WHEN** 同一租户的另一个用户给机器人发送文件
- **THEN** 系统忽略该消息，不下载文件

### Requirement: 发送文件与语音

应用已升级权限时，Nod 回复中的文件 SHALL 发送到飞书私聊：先发文字，再按顺序发每个文件，并引用 Nod 回应的消息。不超过 10 MB 的 PNG、JPEG、WebP 或 GIF 图片作为图片发送，Ogg/Opus 音频作为语音消息发送，MP4 视频作为视频发送，其余作为文件发送。超过 30 MB、无法读取或被飞书拒绝上传的文件 MUST 留在 Nod，回复中说明哪些文件留在 Nod 及原因。发送结果不确定的文件 MUST NOT 自动重发。

#### Scenario: 回复带图片

- **WHEN** Nod 对飞书来的请求生成了带一张 PNG 图片的回复
- **THEN** 飞书中先出现回复文字，再出现这张图片

#### Scenario: 语音回复

- **WHEN** owner 要求语音回复，Nod 生成了 Ogg/Opus 语音
- **THEN** 飞书中收到一条语音消息

#### Scenario: 文件太大

- **WHEN** Nod 的回复带有一个 40 MB 的文件
- **THEN** 回复文字送达，并说明该文件超过飞书的上传上限、留在 Nod 中

## MODIFIED Requirements

### Requirement: 第一版不支持的内容

飞书应用未升级权限时，渠道 SHALL 只支持文字。owner 发来图片、文件、语音、贴纸等非文字内容时，系统 MUST 回复说明当前只支持文字且不下载该内容；Nod 回复中的文件 MUST 留在 Nod 中，并在飞书中提示打开 Nod 获取。

#### Scenario: 收到图片

- **WHEN** 应用未升级权限，绑定的 `open_id` 发送一张图片
- **THEN** 系统不下载图片，并在私聊中说明飞书渠道目前只支持文字

#### Scenario: 回复含文件

- **WHEN** 应用未升级权限，Nod 对飞书来的请求生成了带文件的回复
- **THEN** 回复文字送达飞书，并附带提示：文件请在 Nod 中获取
