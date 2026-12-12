# Spec Delta

## Purpose

让维护者在没有上游专用运行环境和发布凭证的情况下，能够判断本地开发和上游同步是否影响现有功能，同时避免日常检查产生发布或部署副作用。

## ADDED Requirements

### Requirement: 按提交验证变更

Fork SHALL 在 PR、推送到 `main` 和手动运行时使用 GitHub 官方标准 Runner，按改动选择格式、应用契约、Lint、类型、构建和测试检查。无法确定影响范围时 MUST 扩大验证范围，不得当作无需检查。

#### Scenario: 飞书相关变更

- **WHEN** PR 修改飞书渠道或其共享消息接口
- **THEN** 检查覆盖相关渠道回归测试，使用合成数据和隔离数据库，不连接真实账号、收件人或模型

#### Scenario: 主线验证失败

- **WHEN** `main` 上某个提交的必要检查失败、被取消或缺少结果
- **THEN** 该提交不能以其他提交的成功记录取得镜像发布资格

### Requirement: 安全与协作检查

Fork SHALL 对 PR 和 `main` 运行敏感信息扫描、Semgrep 和 CodeQL，保留每周安全分析，并对 PR 标题和文档相关改动执行相应检查。

#### Scenario: 文档关联资源变化

- **WHEN** 文档、应用目录或文档引用的标志资源改变
- **THEN** 构建文档并验证内部链接，不向上游站点部署

#### Scenario: 同步 PR

- **WHEN** 自动创建的上游同步 PR 进入审核
- **THEN** 维护者能够看到该 PR 对应的标题、CI、安全以及适用的文档检查结果

### Requirement: 限制检查的副作用

日常检查 MUST NOT 删除 Git Notes、自动合并 PR、发布软件包或启用上游专属的桌面发行、离线包发行、团队标签、站点部署和真实模型评测。

#### Scenario: 同步包含上游发布元数据

- **WHEN** 合入的改动包含 `desktop/release.json`
- **THEN** 不触发桌面发布或服务器正式版本发布，普通主线检查照常执行
