# Design

## Context

- 渠道发件在 `src/server/channels.ts` 中完成：消息带可视卡片（`messages.presentation`，结构由 `src/shared/presentation.ts` 的 `presentationSchema` 定义）时，用 `presentationText()` 压平，经 `channelText()` 过滤私密链接后接在回复文字后面，然后调用传输层的 `post({ text, approval?, interaction?, attachments? })`。传输层只拿到文字，拿不到结构。
- 飞书 provider（`src/providers/feishu/index.ts`）的 `post`：审批和单选题在应用已升级、无附件、文字不超过 3500 字时发卡片（`cards.ts` 的 `feishuApprovalCard` / `feishuChoiceCard`），其余发 markdown 富文本，由 SDK 拆成多条。点击后 `feishuAnsweredCard` 删除卡片顶层所有 `element_id` 以 `nod_` 开头的元素，再追加一行说明。
- 带可视卡片的消息不显示进度卡片（`channels.ts` 的进度查询要求 `m.presentation IS NULL`），本变更不影响进度。
- 卡片样式已用仓库外的原型脚本对 14 种类型逐一发送验证，owner 确认了效果（见 proposal.md）。原型验证中发现：表格列宽过窄会被飞书以 230099/200912 拒绝；`interactive_container` 必须带 `behaviors`；列可以设置内边距。

## Goals / Non-Goals

**Goals:**

- 带可视卡片的回复在飞书中以一张结构化卡片送达，版式和原型一致。
- 卡片发不出去时，在不重复发送的前提下退回现有文字发送。
- 卡片里的不可信内容不能变成飞书 markdown 标签或提及。

**Non-Goals:**

- 卡片中的图片（列表配图、预订照片、对比列图片、图片类卡片）：需要先上传到飞书拿到 `image_key`，留到之后单独做；本变更中这些图片不显示，图片类卡片照旧以文字和附件发送。
- 不带可视卡片的普通回复改用卡片、流式卡片、可视卡片发出后随网页状态更新（例如草稿变成已发送）。
- Telegram 和 WhatsApp。

## Decisions

### 1. 端口传结构和文字版，由渠道决定用哪个

`MessagingChannel` 增加能力标记 `presentations?: true`，`post` 输入增加 `presentation?: { value: Presentation; text: string }`：`value` 是校验过的可视卡片，`text` 是现在已经生成的压平文字版。传了 `presentation` 时，`input.text` 只含回复文字。飞书能转换该类型时发卡片，否则（不转换的类型、超限、被拒绝）发送 `[text, presentation.text]` 拼成的文字，与现在完全一致。

`channels.ts` 只在渠道声明了 `presentations` 时这样传；其余渠道继续收到拼好的文字。

备选：在 `channels.ts` 里判断类型并生成飞书 JSON——违反“厂商格式留在 `src/providers`”的分层；或只传结构让 provider 自己压平——会重复 `channelText` 的私密链接过滤，而过滤是服务端策略。

### 2. 私密链接按服务端现有过滤判定

`channelText(presentationText(value))` 过滤后的文字与原文不同（有私密链接或安全步骤被替换）时，`channels.ts` 不传 `presentation`，回复按现在的方式以过滤后的文字发送。这样卡片里永远不会出现文字版会被过滤掉的内容，且判定只在一个地方。

### 3. 转换模块与转义

新增 `src/providers/feishu/presentation.ts`，导出 `feishuPresentationCard(value, replyMarkdown, locale)`，返回卡片 JSON 或 `undefined`（不转换的类型）。版式即原型第三版：标题栏颜色按类型（列表、磁贴、草稿用蓝；航班、日程、座位用青绿；已确认的关键信息、预订和地点用绿；对比和图表用靛蓝；关系图用紫），浅色块表示主内容、唯一重点（黄）、统计（灰）；段落之间分隔线；按钮在最后；来源、说明和时间放在底部引用块。

可视卡片中的所有字符串在放进 markdown 前做 HTML 实体转义（`< > & * _ ~ [ ] ( ) # \` |`等飞书文档列出的特殊字符），标题、副标题和按钮文字使用`plain_text`；链接只取 schema 已校验的公开 HTTPS 地址。这样网页或应用内容里的 `<at id=all>`、`<font>` 或伪造链接都按字面显示。

固定文字（推荐、合计、最大、平均、来源、查看详情、座位图例等）放在同一模块的中英文表里，语言用 provider 已有的 `options.locale()` 和 `feishuLocale`。

元素 ID：内容元素用 `card_` 前缀，`nod_` 前缀只留给按钮，`feishuAnsweredCard` 删除按钮时不会删掉内容。

### 4. 选项按钮并入同一张卡片

应用已升级且有 `interaction` 时，把现有 `feishuChoiceCard` 生成的 `nod_pick_*` 按钮追加到可视卡片正文末尾（页脚之前）。点击、提示、改写流程不变。服务端现在会在单选题的回复后面追加编号选项；对声明 `presentations` 的渠道，`channels.ts` 只在回复确实以这段列表结尾时把它拆出来，放进 `presentation.choices`。飞书在卡片里放了按钮时不再显示这段列表，没有按钮或改发文字时把它接在回复后面，这样选项不会丢失。审批问题不带可视卡片的路径不变；同时带审批的消息按现有审批卡片发送，不转换可视卡片。

### 5. 退回文字只在飞书明确拒绝时发生

发送前先检查：序列化后不超过 28 KB（飞书卡片消息请求体上限 30 KB，留出余量）、组件数不超过 200、回复文字不超过 3500 字。任一不满足直接走文字。发送卡片时，只有 SDK 把错误归为 `format_error`（飞书返回 HTTP 400，或 230001、230002 等格式错误码，例如卡片内容无效的 230099，此时消息没有被创建）才改发文字；网络错误、超时等结果不确定的情况按现有 `feishuFailure` 抛出，由发件流程按不确定处理，不再补发。

### 6. 不需要新权限

发送交互卡片属于现有的发消息权限；未升级的应用也发可视卡片，只是没有回调按钮。`presentations` 标记因此不受 `upgraded` 控制，而选项按钮仍受控。

## Risks / Trade-offs

- [飞书客户端低于 7.20 只显示升级提示] → 个人飞书用户普遍已是新版；不做版本探测。
- [图表在部分移动端属性不支持] → 只使用原型中验证过的 VChart 属性，不用纹理、锥形渐变等文档列出的移动端不支持项。
- [卡片里没有图片，比网页少一部分信息] → 列表仍保留打开链接，图片在后续变更中补上。
- [卡片内容错误码判断过宽会导致重复] → 只认飞书文档中“未创建消息”的卡片内容错误码，并在测试中覆盖不确定错误不补发。
- [文字版和卡片内容不一致] → 两者都来自同一份校验过的可视卡片；卡片只在私密链接过滤不改变文字版时使用。
