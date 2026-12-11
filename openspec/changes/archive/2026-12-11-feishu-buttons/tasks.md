# Tasks

## 1. 卡片与文案

- [x] 1.1 在 `src/providers/feishu/` 增加卡片构造：审批卡片（正文加同意、拒绝两个按钮）、选择题卡片（编号按钮，超过 60 字符截短）、回答后的卡片（正文加一行说明），以及 `design.md` 第 5 节的中英文提示。按钮 `value` 只含 `design.md` 第 2 节的三种形状。在 `tests/channel-delivery.test.ts` 验证：按钮 `value` 中没有审批 ID、动作或参数；选项文字被截短；`zh` 开头的语言得到中文提示，其他语言得到英文

## 2. 发送

- [x] 2.1 飞书 transport 在 `FEISHU_PERMISSIONS` 达标时声明 `buttons`；`post` 收到 `approval` 或 `interaction` 且正文可单条发送、无附件时发送卡片并返回 `approvalButtons: true`，否则照旧发文字；发送失败时抛出带飞书原因、不含密钥的错误。在 `tests/channel-delivery.test.ts` 验证：短审批发卡片、超过 3500 字符的审批发文字且不返回 `approvalButtons`、未升级时不声明 `buttons`
- [x] 2.2 把 SDK 的 `safety.dedup.ttl` 设为 10 秒。按仓库测试规则不写配置断言；“请稍后再点”之后再次点击能被处理，在 5.2 手动检查

## 3. 点击

- [x] 3.1 订阅 `cardAction`：核对点击人、会话与消息 ID 的形状和 `value` 形状，入队为 `InboundApproval` 或 `InboundInteraction`；`acknowledge` 在 2.5 秒内返回时回应提示与更新后的卡片，超时时回应“正在确认”，结果到达后用 `updateCard` 更新；`unavailable`、`retry` 只回应提示。`composition.ts` 传入 `locale()`。在 `tests/channel-delivery.test.ts` 用替身客户端验证：其他点击人或格式不符的 `value` 不入队；按时返回的 `recorded` 得到提示与写明所选内容的卡片；超时的结果之后经 `updateCard` 更新；`retry` 不改卡片
- [x] 3.2 回答后的卡片重建：优先用内存中保存的卡片，没有时用 `fetchRawMessage` 取回原始卡片 JSON 并去掉按钮，取不回时只给提示。在 `tests/channel-delivery.test.ts` 验证内存中没有卡片时仍能更新
- [x] 3.3 端到端：用 `outboxFixture(t, undefined, 'feishu')` 验证 owner 点击审批卡片的同意按钮后 `acceptApproval` 以该审批被调用一次、结果为 `recorded`；同一按钮在审批已记录后再次点击得到 `answered`；点击选择题第二个按钮后 `acceptInteraction` 选中第二个选项

## 4. 文档

- [x] 4.1 更新 `docs/src/content/docs/use/channels.mdx` 的审批一节：飞书（升级权限后）以卡片按钮回答审批和选择题，提示语言跟随 Nod 的语言设置，回答后按钮换成说明，太长的问题仍需直接回复；去掉飞书部分“no approval buttons yet”的说法。按 `docs/src/content/docs/contribute/write-docs.mdx` 检查，运行 `pnpm --dir docs build`

## 5. 集成检查

- [x] 5.1 运行 `pnpm run check` 和 `pnpm test`，确认全部通过（全量运行时 `tests/e2e.test.ts` 有两个子测试因负载超时，单独运行两次均全部通过，与本 change 无关）
- [x] 5.2 在本地 Nod 上用已升级的飞书连接手动检查：让 Nod 先确认再执行一个动作，审批以卡片出现，点击同意后提示中文“已记录”、按钮换成说明、动作只执行一次；在 Nod 应用中回答另一张卡片后再点飞书按钮，提示已回答；一道单选题以编号按钮出现，点击后 Nod 按所选继续；本地诊断日志中没有 `open_id`、消息 ID 或问题内容。实测结果：审批卡片点击同意后按钮换成说明、恢复动作在 `app_actions` 中只记录一次，单选题卡片点击后 Nod 按所选继续，日志无 ID；owner 地区为“自动”，提示为英文，中文提示与“已在别处回答”经 owner 同意以 `tests/channel-delivery.test.ts` 中的自动化用例为准
