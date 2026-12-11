# Tasks

## 1. 映射表

- [x] 1.1 在 `src/providers/feishu/` 增加 `design.md` 第 1 节的映射表（比较时去掉 `U+FE0F`），出站另有 👀 → Get。在 `tests/channel-delivery.test.ts` 验证：只有 THUMBSUP 与 ThumbsDown 反查为 👍 与 👎；Yes、No、LGTM、DONE、OKR、Get 反查不到任何表情，OK、CheckMark、CrossMark 不会反查为 👍 或 👎。表中每个 `emoji_type` 在实现时与飞书官方清单核对过一次，不写成常量测试

## 2. Nod 的表情

- [x] 2.1 飞书 transport 实现 `react`：`FEISHU_PERMISSIONS` 低于 `2` 或表情不在表中时返回 `unsupported`；否则列出消息上机器人的表情，先移除其他表情再补上目标表情，`null` 时全部移除；每次请求前检查 `signal`；失败时抛出带飞书错误码与原因、不含密钥的错误。在 `tests/channel-delivery.test.ts` 用替身客户端验证：设置 ❤️ 时已有的 Get 被移除；重复设置同一表情不再新增；`null` 移除全部机器人表情且不动 owner 的表情；未升级时返回 `unsupported` 且不发请求
- [x] 2.2 排队确认：在 `tests/channel-delivery.test.ts` 新增服务层排队用例（此前没有 👀 排队的服务层用例），用飞书 transport 验证排队消息加上 Get、读到后移除，Nod 已回应的消息不被改动

## 3. owner 的表情

- [x] 3.1 飞书 transport 订阅 `reaction` 事件：只接受绑定 `open_id` 的操作；`added` 上报映射后的表情，无对应时丢弃；`removed` 查询 owner 剩下的最新有对应表情，没有或查询失败时上报 `null`；经 `poll` 的 `react` 回调依次交给服务层；丢弃时只记录固定原因。在 `tests/channel-delivery.test.ts` 用合成事件验证：THUMBSUP 交给服务层为 👍；Yes、LGTM 与其他操作者的表情不交给服务层；移除后上报剩下的表情或 `null`；未升级时不处理任何表情事件
- [x] 3.2 在 `tests/channel-delivery.test.ts` 用 `outboxFixture(t, undefined, 'feishu')` 验证端到端：owner 在 Nod 发出的审批问题上加 THUMBSUP，`reacted` 以该 Nod 消息和 👍 被调用一次；加在不是 Nod 发出的消息上时不调用。确认 `tests/approvals.test.ts` 已覆盖“👍 在审批问题上确认确切动作”，未覆盖时补上

## 4. 文档

- [x] 4.1 更新 `docs/src/content/docs/use/channels.mdx`：排队提示写明飞书用 **Get**；“Reactions”一节加入飞书（需升级权限、只有 THUMBSUP 与 ThumbsDown 等同 👍 与 👎、只发送有对应的表情、一条消息只留一个 Nod 的表情）；去掉飞书部分“no reactions yet”的说法。按 `docs/src/content/docs/contribute/write-docs.mdx` 检查，运行 `pnpm --dir docs build`

## 5. 集成检查

- [x] 5.1 运行 `pnpm run check` 和 `pnpm test`，确认全部通过
- [x] 5.2 在本地 Nod 上用已升级的飞书连接手动检查：Nod 用表情回应时飞书出现对应表情；Nod 工作时再发一条消息，出现 Get、读到后消失；owner 在一条审批问题上加 THUMBSUP 后审批被确认且只执行一次；加 LGTM 不确认；移除表情后 Nod 应用中的显示随之变化；本地诊断日志中没有 `open_id`、消息 ID 或表情内容。实测结果：除“审批问题上的 THUMBSUP”外均通过，审批上的 ThumbsDown 拒绝并只处理一次；THUMBSUP 在普通消息上走通了真实链路，但在审批问题上测试时飞书已不再生成表情事件（飞书事件日志中 16:59 之后无 `im.message.reaction.*`，文字消息正常），经 owner 同意以自动化测试为准，现象记入 `design.md` 风险
