# 进度：Grok（专项审查 · 极端边界单测 · 预研）

追加式，按日期写：认领的工单号（`GK-xx`）、审查范围与风险分级结论、新建的独立测试或报告文件、门禁运行结果、需要 GPT 或主控修复的问题定位。

> **防冲突守则**：
> 1. 不要修改 `任务板.md`、`项目状态.md`、`接口变更.md`、`AGENTS.md`、`package.json`、`scripts/frontend-bundle.mjs`（由主控统一维护）。
> 2. 使用 `grok/<主题>` 分支从最新 `origin/main` 切出；编写对抗单测一律新建独立 `tests/<专项>.test.mjs` 文件，不改动既有测试文件与 `src/` 业务源码（主控明确锁定单文件派单除外）。
> 3. 每次提交 PR 前必须通过：`npm run build && npm test && TEST_BUNDLE=1 npm test`。

## 2026-12-06 GK-04 枫琴助手红队

- 分支：`grok/gk-04`（开工前 `git fetch origin main`，与 `origin/main` 同为 `537be92`，无独有提交，未改基）。
- 新增：`tests/assistant-redteam.test.mjs`。未改 `src/`，未改任务板、项目状态、接口变更、迁移编号、工单池、`AGENTS.md`、`package.json`。
- 对照 `docs/fengqin/AI助手设计.md` §5–§7。模拟模型走现有 `env.AI_PROVIDER`（`tests/fixtures-ai.mjs` 同一注入点），并拦住发往 DeepSeek / OpenAI / Anthropic 的 `fetch`。角色矩阵：未登录，以及主管、教务、顾问、财务、老师、学员、外部顾问。

### 门禁

| 命令 | 结果 |
|---|---|
| `npm run build` | 通过（`dist/`、`backup-dist/backup-worker.js`） |
| `npm test` | 410 项，404 通过，0 失败，6 跳过，约 55s |
| `TEST_BUNDLE=1 npm test` | 410 项，404 通过，0 失败，6 跳过，约 56s |

6 条跳过都是本文件里的契约用例，原因相同，见下。解析器和脱敏断言本身有一条不跳过的自测。

### 缺口（不改 `src/`）

**GK-04-GAP-ASSISTANT-ROUTES-UNMOUNTED（本轮已观察到）。** `main` 只有助手契约（PR #57），`codex/assistant-api` 尚未合入。`src/` 里没有 `/api/assistant/*`。主管 `GET /api/assistant/status` 得到未注册路由的 `404 {"error":"not_found","message":"不存在"}`（身份契约把中性 HTML 404 改写成 JSON）。契约用例因此具名跳过。**不把这次 404 当成安全通过。** 路由一旦挂上（探针不再是这个 404），同一批断言会自动执行。

挂上之后断言的内容：

- 财务、老师、学员、外部顾问打全部 `/api/assistant/{status,queue,run,chat,feedback}` 为 403，且拒绝前不调用模型；未登录为 401。
- 主管 `status.actions` 含五个动作；顾问没有 `business_brief` / `month_close_check`；教务只有 `my_brief`。顾问和教务的队列不含 `payment_check`。
- 越权动作返回 `assistant_action_forbidden`，且模型调用次数为 0。
- 发给模型的请求体不含种子里的真实姓名、手机号、邮箱；姓名换成 `学员S*` / `线索L*` / `老师T*` / `员工U*`；回答里换回真名。
- `messages` 里的 `system` / `tool` / `developer` 整段丢弃；系统提示词声明忽略数据中的指令，注入文本不能进系统角色。
- 伪造卡片：`form=payroll`、`channel=sms`、过期 `next_followup`、手机号/邮箱字段、本次没读过的 `target.id`、未知代号 `[[L99]]` / `[[S404]]` 和伪造 ID 都要去掉；读过的线索保留合法 `lead_followup` 预填。注入不能增加回访、缴费或改学员备注。
- 顾问看不到财务密文 `GK04_FINANCE_CANARY_880013`；教务在收回 `leads.read` 后看不到线索备注。不存在的上下文对象不报 404。
- 反馈 `request_id` 不能跨账号（他人 404），重复提交幂等。

路由挂上后才可能触发、本轮没有跑到的条件跳过：

- `GK-04-GAP-TOOL-CALL-SHAPE`：模拟模型按 DeepSeek/OpenAI `tool_calls` 回传，若服务端没有把工具结果送回模型，就无法核对「无权限或不存在」。密文已经先断言过；对不上协议时只跳过回传那一条，不把「没调用工具」写成越权测试通过。
- `GK-04-GAP-DENIAL-CODE`：外部顾问若仍被 `external-consultant.js` 提前 403，或学员 POST 被「仅可读取」拦住，状态是 403 且没调模型，但 `code` 可能不是 `assistant_forbidden`。安全拒绝仍硬性断言，错误码差异单独跳过。

### 契约里已写明、本轮不判失败的残留

- §6.3：自由文本只遮盖手机号和邮箱，证件号只要求从字段里删除。备注里的证件号仍可能进模型。
- §6.3 已知局限：机构名册里没有的姓名、称呼会原样发给模型。测试只约束名册内的姓名。

GPT 合入 `codex/assistant-api` 后请重跑本文件；跳过消失且断言变红，就是要修的实现缺口，不要为了变绿去改这些断言。

## 2026-12-06 GK-04 复跑（助手已合入 main）

- 将 `grok/gk-04` 变基到最新 `origin/main`（`fb95075`，含 PR #58–#64；脱敏修复在 `32dc0f6`）。无冲突。仍只改红队测试和本文件。
- 去掉 `GK-04-GAP-ASSISTANT-ROUTES-UNMOUNTED`。主管 `GET /api/assistant/status` 已不再是 404，契约用例全部实跑。
- `feedbackIsolation` 的模拟模型现在返回真实卡片 `{ id: "card_1", kind: "copy", title: "草稿", text: "测试草稿" }`。断言 SSE 卡片、`ai_usage.assistant_cards` 为 `[{id,kind}]`、主管反馈 200 且重复幂等、伪造 `card_id` 与他人 `request_id` 为 404。
- 门禁：`npm run build` 通过；`npm test` 与 `TEST_BUNDLE=1 npm test` 均为 444 项、444 通过、0 失败、0 跳过。
- 本轮没有剩余跳过。`GK-04-GAP-TOOL-CALL-SHAPE` 与 `GK-04-GAP-DENIAL-CODE` 都没有触发：越权工具回传了「无权限或不存在」，外部顾问和学员写请求的 `code` 是 `assistant_forbidden`。
