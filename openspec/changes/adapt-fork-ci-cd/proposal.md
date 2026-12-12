# Proposal

## Why

`zhgqthomas/nod` 在自己的 `main` 上维护飞书等功能，需要持续吸收上游正式版本。现有工作流依赖上游的 Runner、桌面发行和私有安装包流程，无法直接为这个公开 Fork 提供可验证、可回退的服务器镜像。

## What Changes

- 在 GitHub 官方标准 Runner 上执行代码、测试、安全、文档和 PR 标题检查。停用上游专属的发布、部署、定时模型评测和仓库管理任务。
- 每天或手动检查 `n8n-io/nod` 的正式版本，通过经过检查的同步 PR 引入上游变更，由维护者决定是否合并。
- 在 GHCR 公开提供 `nod-server`、`nod-browser` 和 `nod-workspace`，每个镜像支持 Linux AMD64 和 ARM64。六个构建结果全部通过验证后才更新发布标签。
- `main` 通过 CI 后提供 `edge` 和提交标签；独立的 `vX.Y.Z` 标签触发正式发布，提供固定版本和 `latest`。上游版本只用于追溯，不决定 Fork 版本。
- 让服务器通过 Docker Compose 匿名拉取配套镜像，无需本地编译。保留现有源码构建、配置、数据卷及备份恢复能力。

## Capabilities

### New Capabilities

- `fork-ci`: Fork 的日常检查、执行环境和自动化操作边界。
- `upstream-sync`: 上游正式版本发现、去重、冲突处理和人工合并。
- `container-publishing`: 公开双架构镜像的验证、版本管理和成组发布。
- `registry-deployment`: 从镜像仓库安装、更新和回退自托管服务。

### Modified Capabilities

## Impact

- 涉及 `.github/workflows/`、`.github/scripts/`、现有三个 Docker 构建入口、`deployment/self-host/` 和 `docs/` 下的贡献及部署说明。
- 需要维护者确认 GitHub Actions 权限、同步 PR 的创建方式、GHCR 包可见性和正式标签保护。发布镜像不会自动更新运行中的服务器。
- 不改变 `feishu-channel` 行为，不发布桌面安装包、离线包或上游文档站，也不在本变更规划阶段操作远程仓库。
