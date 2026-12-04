# 进度：Grok（专项审查 · 极端边界单测 · 预研）

追加式，按日期写：认领的工单号（`GK-xx`）、审查范围与风险分级结论、新建的独立测试或报告文件、门禁运行结果、需要 GPT 或主控修复的问题定位。

> **防冲突守则**：
> 1. 不要修改 `任务板.md`、`项目状态.md`、`接口变更.md`、`AGENTS.md`、`package.json`、`scripts/frontend-bundle.mjs`（由主控统一维护）。
> 2. 使用 `grok/<主题>` 分支从最新 `origin/main` 切出；编写对抗单测一律新建独立 `tests/<专项>.test.mjs` 文件，不改动既有测试文件与 `src/` 业务源码（主控明确锁定单文件派单除外）。
> 3. 每次提交 PR 前必须通过：`npm run build && npm test && TEST_BUNDLE=1 npm test`。
