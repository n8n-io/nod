# Tasks

## 1. 端口与服务端发件

- [x] 1.1 在 `src/ports/messaging.ts` 给 `MessagingChannel` 加 `presentations?: true`，给 `post` 输入加 `presentation?: { value: Presentation; text: string }`；`channels.ts` 的 `offers` 支持 `'presentations'`；`pnpm run typecheck` 通过
- [x] 1.2 在 `src/server/channels.ts` 发件时，对声明 `presentations` 的渠道：可视卡片校验通过、且 `channelText` 过滤不改变其文字版时，`text` 只放回复文字并传 `presentation`；否则保持现在拼接文字的行为。在 `tests/channel-delivery.test.ts` 加用例：声明能力的渠道收到结构和文字版，含私密链接的可视卡片只收到过滤后的文字，未声明能力的渠道收到的文字与之前一致

## 2. 飞书卡片转换

- [x] 2.1 新增 `src/providers/feishu/presentation.ts`：`feishuPresentationCard(value, replyMarkdown, locale)` 按原型第三版实现列表（含航班的出发、时长、到达）、磁贴、关键信息、对比、柱状图、折线图、饼图和环形图、日程、草稿、预订、地点、关系图和座位图的版式，图片、应用连接、问题反馈和定时任务运行返回 `undefined`；内容元素用 `card_` 前缀；固定文字用中英文表。用每种类型的合成样例生成卡片，确认都是 `schema: '2.0'`、能 `JSON.stringify`、元素 ID 合法且不以 `nod_` 开头
- [x] 2.2 实现字符串转义：可视卡片中的文字放进 markdown 前转义飞书特殊字符，标题和按钮用 `plain_text`，链接只用 schema 校验过的地址。在 `tests/channel-delivery.test.ts` 加用例：内容中的 `<at id=all>`、`<font>` 和 `[x](https://evil)` 在发出的卡片中按字面出现，不形成标签或链接
- [x] 2.3 实现发送前上限检查（序列化不超过 28 KB、组件不超过 200、回复文字不超过 3500 字），超出时返回 `undefined`；用一个超大列表的合成样例验证走文字

## 3. 飞书发送与退回

- [x] 3.1 飞书传输声明 `presentations: true`；`post` 收到 `presentation` 时先转换，成功则以卡片发送并 `remember`，不转换时发送 `[text, presentation.text]` 文字。在 `tests/channel-delivery.test.ts` 扩展飞书用例：列表可视卡片以一张卡片送达且回复文字后不再附压平文字；问题反馈类可视卡片以文字送达
- [x] 3.2 飞书以卡片内容错误（230099 等未创建消息的错误码）拒绝时改发文字版；其他错误按现有失败抛出、不补发。加用例：模拟 230099 时 owner 只收到一条文字消息；模拟连接中断时不发送文字版、发件按不确定处理
- [x] 3.3 应用已升级且带单选题时，把 `nod_pick_*` 按钮追加到可视卡片末尾；带审批时按现有审批卡片发送。加用例：带三个选项的列表卡片发出一张含三个按钮的卡片，点击记录后改写的卡片保留列表内容、按钮换成说明；未升级应用发出的可视卡片不含按钮
- [x] 3.4 固定文字按 owner 语言：加用例确认中文设置下发出的卡片页脚使用中文来源说明（通过 `locale` 选项注入合成语言）

## 4. 文档与整体验证

- [x] 4.1 更新 `docs/src/content/docs/use/channels.mdx` 的飞书部分：说明带可视卡片的回复以飞书卡片显示、哪些类型仍为文字、卡片中暂不显示图片、选项按钮在升级权限后出现；按 [Write docs](docs/src/content/docs/contribute/write-docs.mdx) 检查格式和链接，并构建文档站
- [x] 4.2 运行 `pnpm run typecheck`、`pnpm run lint`、`pnpm run format:check` 和飞书相关测试（`tests/channel-delivery.test.ts`、`tests/channels.test.ts`、`tests/channel-application.test.ts`，使用一次性测试数据库）全部通过
- [x] 4.3 本地手动验证：在本地 Nod 中从飞书请求一个会生成列表、对比和图表卡片的问题，确认飞书显示的卡片与原型一致，选项按钮可点击，网页端对话不受影响

## Workflow follow-up

- 实现完成并经 owner 确认后归档该 change，同步主规格。
