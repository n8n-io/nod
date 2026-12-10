## ADDED Requirements

### Requirement: Nod 的表情回应

应用已升级权限时，系统 SHALL 把 Nod 给 owner 飞书消息的表情显示为对应的飞书表情。只有映射表中有明确对应的表情才会发送，其余 MUST 按渠道不支持该表情处理。每条消息上 MUST 最多保留一个 Nod 的表情：设置新表情时先移除 Nod 已加的表情。应用未升级权限时，系统不在飞书中加表情。

#### Scenario: 模型的表情

- **WHEN** Nod 用 ❤️ 回应 owner 从飞书发来的消息
- **THEN** 飞书中该消息上出现 Nod 加的 **HEART** 表情，回复照常送达

#### Scenario: 没有对应的表情

- **WHEN** Nod 想用一个飞书没有对应的表情回应
- **THEN** 飞书中不加表情，Nod 得知该渠道不支持这个表情

#### Scenario: 替换表情

- **WHEN** 一条消息上已有 Nod 的表情，Nod 又设置了另一个表情
- **THEN** 该消息上只剩新的表情

#### Scenario: 未升级权限

- **WHEN** 飞书应用尚未升级权限，Nod 想回应 owner 的消息
- **THEN** 飞书中不加表情，回复照常送达

### Requirement: 排队消息的确认表情

应用已升级权限时，owner 在 Nod 工作期间从飞书发来的消息 SHALL 得到 **Get** 表情，表示已收到并在排队；Nod 读到该消息后 MUST 移除它。Nod 已经回应过该消息时，系统不再加或移除排队表情。

#### Scenario: 排队与读取

- **WHEN** Nod 正在工作，owner 从飞书又发来一条消息
- **THEN** 该消息出现 **Get** 表情，Nod 读到它之后表情消失

#### Scenario: Nod 已回应

- **WHEN** 排队中的消息已经有 Nod 用模型选择的表情
- **THEN** 系统不加 **Get**，也不移除 Nod 的表情

### Requirement: owner 的表情回应

应用已升级权限时，系统 SHALL 把 owner 在与机器人的私聊中给 Nod 消息加的表情交给 Nod，作为对那条消息的回应。只有 **THUMBSUP** 等同 👍、**ThumbsDown** 等同 👎；在审批问题上，它们分别确认或拒绝该审批的确切动作和参数。没有明确对应的飞书表情 MUST 被忽略，不作为回应，也不确认或拒绝任何动作。其他用户或机器人加的表情、不是 Nod 发出的消息上的表情 MUST 被忽略。

#### Scenario: 在审批问题上点赞

- **WHEN** owner 给一条审批问题加上 **THUMBSUP**
- **THEN** 系统按该审批的确切动作和参数记录同意，与在其他渠道点 👍 的效果相同

#### Scenario: 相近但不等同的表情

- **WHEN** owner 给一条审批问题加上 **Yes**、**CheckMark** 或 **LGTM**
- **THEN** 审批不被确认；没有对应的表情被忽略，有对应的作为普通回应交给 Nod

#### Scenario: 普通回应

- **WHEN** owner 给一条 Nod 的回复加上 **HEART**
- **THEN** Nod 收到 ❤️ 作为对该回复的回应，Nod 应用中的原消息显示这个表情

#### Scenario: 其他人的表情

- **WHEN** 同一租户的另一个用户或另一个机器人给 Nod 的消息加了表情
- **THEN** 系统忽略该表情

### Requirement: 移除 owner 的表情

owner 移除自己在 Nod 消息上的表情时，系统 SHALL 把 owner 在该消息上剩下的最新一个有对应的表情交给 Nod，没有剩下的则作为移除。移除表情 MUST NOT 撤销已经发出的回应或已经执行的动作。

#### Scenario: 移除唯一的表情

- **WHEN** owner 移除自己在某条 Nod 消息上唯一的表情
- **THEN** Nod 应用中该消息上的 owner 表情消失，之前的回应和动作保持不变

#### Scenario: 还剩其他表情

- **WHEN** owner 在一条 Nod 回复上先加 **HEART** 再加 **PARTY**，然后移除 **PARTY**
- **THEN** 该消息上 owner 的表情显示为 ❤️
