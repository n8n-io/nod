# Tasks

## 1. 进度卡片

- [x] 1.1 在 `src/providers/feishu/cards.ts` 增加进度卡片（进行中与已结束两种）与“已结束 / Finished”文案；飞书 transport 在 `FEISHU_PERMISSIONS` 达标时声明 `liveProgress`，按 `design.md` 第 2 节实现 `progress`。在 `tests/channel-delivery.test.ts` 用替身客户端验证：首次有状态时发送一张引用目标消息的卡片；状态变化时更新同一张卡片、不新发消息；状态为空时卡片收成已结束（`zh` 语言为中文）；状态以纯文本显示；未升级时不声明 `liveProgress`
- [x] 1.2 重启后找回卡片：内存中没有时用消息列表查找。在 `tests/channel-delivery.test.ts` 验证：新建的 transport 在消息列表中有未结束的进度卡片时，状态为空会收起它、状态非空会更新它，都不新发卡片；列表中没有时，状态为空不发送任何消息
- [x] 1.3 端到端：用 `outboxFixture(t, undefined, 'feishu')` 与 `LiveWork` 验证服务层的进度流程对飞书生效：一条短的首条消息在有步骤时得到进度卡片，工作结束后卡片收起

## 2. 文档

- [x] 2.1 更新 `docs/src/content/docs/use/channels.mdx`：“While Nod works”一节写明飞书（升级权限后）以引用首条消息的进度卡片显示步骤、结束后收成“已结束”、回复应针对 Nod 的第一条消息；飞书仍无输入状态；同步飞书部分“no live progress yet”的说法。按 `docs/src/content/docs/contribute/write-docs.mdx` 检查，运行 `pnpm --dir docs build`

## 3. 集成检查

- [x] 3.1 运行 `pnpm run check` 和 `pnpm test`，确认全部通过
- [x] 3.2 在本地 Nod 上用已升级的飞书连接手动检查：发一个需要几步才能完成的请求（例如搜索并整理信息），进度卡片出现在 Nod 第一条消息下方并随步骤更新，结束后收成“已结束”；本地诊断日志中没有 `open_id`、消息 ID 或状态内容。实测通过：进度卡片出现在 Nod 开场消息下方，工作中显示 ⏳ 与当前步骤并原地更新，结束后收成 “Finished”（owner 地区为“自动”）；只发出一张卡片，答案单独送达；日志无错误、无 ID
