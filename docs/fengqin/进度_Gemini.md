# 进度：Gemini（协同同事 · 异步日常工单）

追加式，按日期写：认领的工单号（`GM-xx`）、做了什么、分支/PR 编号、门禁测试结果、巡检发现的问题。

> **防冲突与防阻塞守则**：
> 1. 不要修改 `任务板.md`、`项目状态.md`、`接口变更.md`、`AGENTS.md`、`package.json`、`scripts/frontend-bundle.mjs`（由主控统一维护）。
> 2. 只认领 `docs/fengqin/异步工单池.md` 中独立的 `GM-xx` 工单，使用 `gemini/<主题>` 分支，从最新 `origin/main` 切出。
> 3. 发现业务代码问题只写报告（`docs/qa/`）或提 Issue，不直接修改活跃业务源码 `src/`，也不执行任何生产 D1 / Cloudflare 部署写操作。
> 4. 每次提交 PR 前必须通过：`npm run build && npm test && TEST_BUNDLE=1 npm test`。
