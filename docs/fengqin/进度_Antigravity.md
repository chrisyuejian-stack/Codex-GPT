# 进度：Antigravity

追加式，按日期写：做了什么、PR 编号、测试结果、发现的问题、需要用户或 Claude 决定的事。不要改 `任务板.md`、`项目状态.md`（由 Claude 统一维护）。

## 2026-11-23：迁移 0034 / 0035 临时库演练与生产部署上线（PR #31）

- **基线代码**：`main@fe731ef`（已合入 PR #23、#24、#25、#26、#27、#28、#29）
- **前提检查**（Node `v22.23.5`）：`npm run build` ✅、`npm run test:migrations:preflight` ✅（35 个迁移至 0035，0 外键错误）、`npm test` **375/375** ✅、`TEST_BUNDLE=1 npm test` **375/375** ✅。
- **临时库演练**（详见 `docs/qa/迁移演练_2026-11-23.md`）：
  - 在 APAC 创建临时库 `fengqin-parity-tmp`，按 `0001`–`0033` 建表并按 `restoreTables` 拓扑序导入生产数据行，演练 `0034`、`0035` 全部通过；
  - 验证回填完整（29 节课程、5 条固定排课模板 `unit_minutes` 均非空）、6 个 `course_limits_*` 触发器正反用例全部符合预期（合法 1.5 / 0.5 与旧行其他字段更新通过；非法 1.3 / 0.4 / 1.01 均被 `course_duration_or_units` 拦截）；
  - 演练完成后已删除临时库与 `/tmp` 下所有导出文件。
- **生产迁移与部署**：
  - 生产 D1 迁移前 Time Travel 回滚书签：`0000036b-00000000-0000512c-6da72a156445b4be267602dabdd2b602`；
  - 生产 D1 依次执行 `0034_merge_course_formats.sql`（2.63 ms）与 `0035_lesson_unit_minutes.sql`（17.22 ms，回填 34 行），只读核对行数、空值、触发器数全部一致；
  - 紧接着部署备份 Worker `fengqin-backup-prod`（Version ID `a8fd6b17-ad15-459c-adda-3bf129b109a4`）与 Pages `fengqin-crm-prod`（Deployment `a62bb759`，未改动任何环境变量与绑定）。
- **上线核对**：
  - `GET https://edu.fantasmearts.com/api/setup` 返回 `{"initialized":true}` ✅；
  - 线上 `/login` 静态资源版本号（`5b17145f900a` / `a64de5a4ecb0` / `bc2c6579b769` / `cfd92c17f2d8`）与 `dist/tenant.html` 完全一致 ✅；
  - 未登录访问 `/api/tools/leads`、`/api/c2/students`、`/api/teacher/today`、`/api/settings/institution` 均返回 HTTP 401 ✅；
  - 备份 Worker 定时任务执行核对见 `deployment/cloudflare/README.md` 与下方补充。
- **提醒用户**：
  1. 用真实账号点一遍：排课（45 分钟 × 2 课时占 90 分钟与冲突提示）、课时数 0.5 步进、课程形式仅「一对一 / 班课」、课酬标准两栏及计费方式说明、登录页背景自定义、设置各分区；
  2. 主管导出一次全量备份（因 0035 结构升级，旧备份不再用于恢复），并在次日核对 03:00 自动备份在 R2 生成文件；
  3. 本次部署完成后可随时在 Cloudflare 控制台撤销临时部署令牌。

## 2026-11-23：P0 线上 CSS 花括号未闭合修复与热更新（PR #32）

- **问题根因**：`src/tenant/fq-settings.css` 第 837 行的 `@media (max-width: 760px) {` 在合入 PR #23 与 PR #26 后缺少右花括号 `}`（第 849 行），导致打包在其后的 `fq-schedule.css`、`fq-students.css`、`fq-teachers.css`、`fq.css` 全部被包裹进移动端 `@media (max-width: 760px)`，致使桌面端登录页与内部主页卡片背景样式失效。
- **修复与防回归**：
  - 补齐 `src/tenant/fq-settings.css:849` 的 `}`；
  - 在 `tests/settings-institution.test.mjs` 新增全仓库 CSS 花括号配平测试（校验 `src/ui/`、`src/tenant/` 及打包产物 `dist/assets/tenant.css` 的 `{}` 深度归零）；
  - 已立即构建并部署到 Cloudflare Pages `fengqin-crm-prod`（Deployment `054f38a2`），线上登录页与内部主页卡片恢复正常。

## 2026-11-23：任务 #14 日期输入可手动输入 + 日历翻月按钮修复（PR #33，`antigravity/date-input`）

- **问题根因**：
  1. 旧版 `src/ui/components.js` 中 `dateControl`（`UI.datePicker`）渲染的是 `<button class="ui-picker-trigger">` + `<input type="hidden">`，不支持键盘手动输入；且 `fq-settings.js`（操作记录/AI 设置日期筛选）、`fq-schedule.js`（固定排课学员开始/结束日期）、`fq-leads.js`（行内写回访）、`v2pay.js`（登记/编辑缴费日期）仍使用原生 `<input type="date">`。
  2. 旧版日历弹层在 `root` 监听 `focusout`，而「上个月 / 下个月」使用异步 `iconButton`（点击瞬间 `disabled = true`）且 `render()` 执行 `popup.replaceChildren(...)` 销毁被点按钮，导致 `document.activeElement` 落回 `document.body`，立即触发 `focusout` 将日历关闭。
- **修复内容**：
  - 升级 `src/ui/components.js` & `src/ui/components.css`：`.ui-date-combo` 含真实可编辑 `<input type="text" class="ui-control ui-date-input" placeholder="YYYY-MM-DD" inputmode="numeric">` + 右侧日历触发按钮 `.ui-date-btn`；新增并导出 `normalizeDateInput` / `normalizeMonthInput`，支持 `YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY.MM.DD`、`YYYYMMDD`、`YYYY年M月D日`、`MM-DD` / `MMDD`（默认当前年），失焦/回车自动归一，非法日期或超出 `min`/`max` 显示中文错误提示且保留用户输入原文，并在 `src/tenant/app.js` 表单提交入口拦截非法日期。
  - 修复日历「上个月 / 下个月」按钮（`40×40px` 触控区，同步 `makeNavBtn` + `pointerdown` `preventDefault()` + `pointerInside` 焦点守卫，重绘不丢焦点不关弹层），新增点击顶部年月标题展开「年份 + 1–12 月」快速选择面板及底部「今天 / 清除」快捷操作。
  - 将 `fq-settings.js`、`fq-schedule.js`、`fq-leads.js`、`v2pay.js` 中剩余原生 `<input type="date">` 全部统一替换为 `UI.datePicker`。
- **测试结果**（Node `v22.23.5`）：
  - 单元测试 `tests/date-input.test.mjs`：2/2 通过；
  - Playwright E2E `tests/e2e/date-input.spec.mjs`（覆盖设置操作记录日期筛选、课表新建课程、课表固定排课、线索新建回访日期、财务登记缴费 5 个页面 × Desktop `1280×800` + Mobile `390×844`）：**2/2 passed (36.7s)**；
  - 全量门禁 `npm run build && npm test && TEST_BUNDLE=1 npm test`：**377/377** 全绿（0 失败、0 跳过）；
  - 验收报告：`docs/qa/任务14_日期输入验收记录_2026-11-23.md`。
- **生产部署**：已将含 P0 CSS 修复 + 任务 #14 日期/日历组件修复的最新 `dist/` 部署至 Cloudflare Pages `fengqin-crm-prod`（Deployment `ea427c1f`）。

## 2026-11-23：任务 #12 全站界面溢出彻查修复 & 任务 #11 按钮交互反馈统一规范（分支 `antigravity/ui-audit-fix`）

- **#12 全站溢出彻查与修复**（详见 `docs/qa/界面溢出彻查_2026-11-22.md`）：
  - 使用 `scripts/e2e/ui-audit-crawl.mjs` 遍历 5 视口 × 5 角色（210 个页面状态），共检出 183 条问题（全部集中在 `768×1024` 平板竖屏顶栏不换行溢出、老师/课酬标准按钮被裁切、学员「显示号码」截断），以及设置 › 课程大类「⋯」菜单非锚点定位兼容与 `.fq-se-acts` 选择器误伤菜单高度问题；
  - 在 `v2.css`、`components.js`、`fq-settings.css`、`fq-teachers.css`、`fq-students.css` 统一层修复后，平板竖屏问题降至 **0 条**。
- **#11 按钮悬停/按下/焦点/禁用/减弱动态统一规范**（详见 `docs/qa/按钮交互规范验收_2026-11-23.md`）：
  - 在 `src/ui/components.css` 与 `src/tenant/fq.css` 统一层为所有第三期 `.fq-*` 按钮、筛选药丸、页签、列表行、图标按钮、手机底栏补充 `0.16s` 过渡、`@media (hover: hover)` 悬停反馈、`:active` 按下微缩、`:focus-visible` 焦点环、禁用态及 `prefers-reduced-motion: reduce` 支持。
- **验证**：`tests/e2e/ui-audit-and-hover.spec.mjs` 4/4 通过（Desktop / Tablet `768×1024` / Mobile `390×844`）。

## 2026-11-23：任务 #4 死代码第 5 批：清理 `c2 / c3` 无人调用旧后备入口（分支 `antigravity/deadcode-batch5`）

- **盘点结果**：
  - `src/tenant/v2pay.js` 全部分支与 8 个导出均仍在被 `fq-today.js`、`fq-students.js`、`fq-finance.js`、`v2f.js`、`c3.js` 调用，**完整保留**；
  - `src/tenant/c2.js`：移除确认 0 调用的 `pendingItem`、`courseLine`、`studentDetail`（已被 `v2p.js`/`fq-students.js` 覆盖）、`recordsPage`/`creditPage` 中不可达的 `dataset.studentDetail` 分支及 `ChannelRebuild.legacy` / `ChannelRebuild.studentDetail` 初始导出；
  - `src/tenant/c3.js`：移除确认 0 调用的 `leadDetail`（已被 `v2t.js`/`fq-leads.js` 无条件覆盖）、`dialogPassword`、`logOut`、`personalCourse`、`teacherToday`、`studentHome`、`personalSchedule`、`personalProfile`、`studentPayments`、`personalRecords` 及对应初始导出。
- **验证**：`npm run build && npm test` 与 `TEST_BUNDLE=1 npm test` 均 **378 / 378** 全绿。

## 2026-11-23：任务 #15 全站页面元素可用性彻查（分支 `antigravity/usability-audit`）

- **彻查内容**（详见 `docs/qa/页面元素可用性彻查_2026-11-22.md`）：
  - 复用 `ui-audit-crawl.mjs` 在 Desktop（`1280×800`）与 Mobile（`390×844`）双视口下遍历主管 13 个核心页面与老师端/学员端首页；
  - 验证全站 0 `pageerror`、0 非预期 `5xx`、线索抽屉必填校验/手机键盘类型/脏关闭「放弃更改」确认、`Esc` 关闭铃铛弹层、手机底栏热区 ≥ 40px 及老师/学员端离线提示条 `.fq-offline-bar`。
- **回归测试**：`tests/e2e/usability-audit.spec.mjs` **2 / 2 通过**（51.3s）。

## 2026-11-24：最新 `main@fee425a` 部署上线、只读浏览器核对与暂代 Claude 同步文档

- **Pages 部署上线**：将合入 PR #34（#12 溢出修复 + #11 按钮交互规范）、PR #35（#4 死代码第 5 批）、PR #36（#15 可用性彻查）的 `main@fee425a` 构建部署至 Cloudflare Pages `fengqin-crm-prod`（Deployment `2af262cb`）。
- **只读线上核对**：
  - 使用 Playwright 无头浏览器（桌面 `1440×900` + 手机 `390×844`）实测 `https://edu.fantasmearts.com/login`：HTTP 200、`errs: []`、`bad: []`、`overflow: false`；线上 `/assets/tenant.css?v=8468806870ad` 与 `/assets/tenant.js?v=535dc52e35e9` SHA-256 与本地构建 `dist/` **完全一致**；
  - `GET /api/setup` → `{"initialized":true}`，未登录 `GET /api/tools/leads` → HTTP 401。
- **暂代 Claude 文档同步**：Claude 暂休期间，按用户委托同步更新过时的 `docs/fengqin/任务板.md`、`docs/fengqin/项目状态.md` 与 `deployment/cloudflare/README.md`，与 GPT 当前正在执行的后端补审及 #5 清理零冲突。

## 2026-11-24：财务「确认收入来源明细」接口契约与前端实现（分支 `antigravity/finance-earned-details`）

- **接口契约**（已写入 `docs/fengqin/接口变更.md`）：定义 `GET /api/c3/report/earned?month=YYYY-MM`（零新表/零迁移，基于 `credit_income_entries` + `student_payment_resolutions` 返回 `summary`、`dimensions`、`items`）与 `GET /api/export?kind=report&month=YYYY-MM&scope=occurred` 的明细导出要求，待 GPT 实现后端部分。
- **前端实现**（无内联样式/HTML 注入/原生弹窗，后端未合入前优雅兼容不崩溃）：
  - `src/tenant/v2f.js`：新增共享明细组件 `renderEarnedDetails` 与 `openEarnedDrawer`；`#finance-reports` 增强「按教师/课程/学员」维度表补「确认收入 / 课酬后毛利」列并支持点击行下钻，新增第 4 个页签「收入明细」。
  - `src/tenant/fq-finance.js` & `fq-finance.css`：「财务 › 概览」的「确认收入」数字卡升级为可点击下钻入口（带「查看明细 →」标签），下方增加「本月确认收入构成」摘要条与「无单价待补录」快捷跳转。
- **回归测试**：`tests/e2e/finance-earned-details.spec.mjs` 双端通过。

## 2026-11-24：PR #39 门禁解阻与 PR #42「确认收入明细」前后端联动（分支 `antigravity/earned-details-integration`）

- **PR #39（`codex/backend-review`）解阻**：合入最新 `main` 解决 `docs/fengqin/接口变更.md` 冲突并跑通全套门禁（`build`、源码/打包 387/387、35 项迁移预检、系统 Chrome `test:e2e:smoke` 28 通过 / 2 项原有手机 skip），已解除 Draft 标记为可合并。
- **PR #42 前端联动修复**（按 GPT 在 PR #41/#42 的交接要求）：
  - `src/tenant/app.js`：`BATCH_EXACT` 加入 `"c3/report/earned"`，与后端 `read-batch.js` 精确白名单一致。
  - `src/tenant/v2f.js`：`renderEarnedDetails` 区分 `earned_amount === null` 历史快照（显示「快照未记录 / 暂不可核对」并保留实时台账明细，不再误转为 `0` 元）；明细与快照改按整数分精确比对，1 分钱差异即显示警告；维度表 `确认收入` 与 `课酬后毛利` 在空值时展示 `—` 并按分相减。
  - `tests/e2e/finance-earned-details.spec.mjs`：升级为包含无 Mock 的真实前后端与 `read-batch` 联调冒烟，及 `earned_amount: null` 历史快照、1 分钱差异告警、来源筛选与搜索回归。

## 2026-11-24：最新 `main@25194ee` 部署上线与只读核对

- **部署范围**（含 PR #37–#43，无新增 D1 迁移，数据库保持 `0035_lesson_unit_minutes.sql`）：
  - 备份 Worker `fengqin-backup-prod`：已部署 Version `d42a0b99-90ff-41c3-9b13-581efbac0c99`（cron `0 19 * * *`、`*/5 * * * *`）。
  - Pages `fengqin-crm-prod`：已部署 Deployment `75074c20`（环境变量、密钥与 D1/R2 绑定均未改动）。
- **上线只读核对**（`https://edu.fantasmearts.com`）：
  - `GET /api/setup` → `200 {"initialized":true}`。
  - `/login` 资源版本 `tenant.css?v=283bc3ac3867`、`tenant.js?v=928a7b46c157` 与本地 `dist/` SHA-256 一致。
  - 未登录访问 `/api/tools/leads`、`/api/c2/students`、`/api/teacher/today`、`/api/settings/institution`、`/api/c3/report/earned?month=2026-11` 均返回 `401`。
  - 已下线 `/api/public/theme.css`、`/api/workbench`、`/api/renewals` 返回 `404`。
  - Google Chrome 158 桌面（`1440×900`）与手机（`390×844`）`/login` 页面均 HTTP `200`、零 `pageerror`、零 `>=400` 请求、无横向溢出。

## 2026-12-02：#18「顾问端学生视角」与 #19「外部顾问（杭州校区限定）」前端与 E2E 实现（分支 `antigravity/student-view-and-ext-consultant-ui`）

- **基线代码**：`main@5f48a25`（已合入 PR #45 接口契约与迁移占号 `0036`）。
- **#18 实现内容**：
  - `src/tenant/fq-student.js`、`fq-student.css`：学员端严格读取 `me.student_view` 控制课表 / 点评 / 剩余课时 / 缴费 4 模块显示，无课表权限时隐藏首页 `Next lesson` 卡片；新增 `ChannelFqStudent.renderPreview` 与 `ChannelFqStudent.openDrawer`，支持在抽屉内以桌面/手机双设备无副作用实时预览；
  - `src/tenant/fq-students.js`、`fq-students.css`：在学员详情操作栏（含手机端「更多」菜单）新增「学生视角」入口（向 `supervisor / academic / consultant` 开放，对 `external_consultant` 隐藏），提供「跟随默认 / 显示 / 隐藏」三态开关并读写 `GET/PUT /api/c3/students/:id/student-view`。
- **#19 实现内容**：
  - `src/tenant/fq-teachers.js`：教师新建与编辑表单新增「授课校区 / 线上」多选标签（读取 `data/locations` 去重 `campus` + `线上`），提交 `campuses` 并在列表搜索与详情头卡展示校区徽章；
  - `src/tenant/app.js`、`v2a.js`、`fq-settings.js`：注册 `external_consultant`（「外部顾问」）互斥角色与必填 `scope_campus` 选择器（新建/编辑账号均提交 `scope_campus`），在账号列表显示所属限定校区徽章；外部顾问登录后自动裁剪导航至「课表（周课表 + 按学员）」与「学员」（跳过 `yxNavRework`、默认进入 `#schedule-week`，全局搜索与右上「新建」仅留允许项）；
  - `src/tenant/calendar.js`、`fq-schedule.js`、`fq-schedule.css`、`v2.js`、`app.js`：对 `campus_editable === false` 他校区只读课程标出「他校区·只读」徽章与横幅，禁用拖动调课、改时间、取消、删除与点名；排课冲突时对外部顾问隐藏「强制保存」复选框并固定 `force: false`；外部顾问详情兼容 `participants[].name` 字段，待销课从 `lessons/:id/review` 的 `participants[].packages` 与 `can_take_attendance` 展示余量（不再发受限 `c2/lessons/:id/preview`），已销课课程隐藏「撤销销课」并提示联系总部内部顾问或教务；
  - `src/tenant/fq-students.js`：外部顾问查看可见学员直接展示明文手机号（含手机端），隐藏「收费方式」、课时包、缴费与跟进等相关入口及「暂无课时包」文案。
- **验证情况**（严格不改后端源码与迁移目录；在 PR #47 基础上额外建临时合流工作树与 PR #46 实测联调）：
  - PR #47 单分支复验：`npm run build` ✅；前端专项 4 个单测套件（`ui-v2` / `settings-institution` / `yx-frontend-stage2` / `read-batch-expand`）源码与 `TEST_BUNDLE=1` 打包态均 **41/41** ✅；`student-view-and-ext-consultant.spec.mjs`（含 `p.name` 与 `review.participants[].packages` 用例，桌面 + 手机）**4/4 通过（36.8s）** ✅。
  - PR #46 + PR #47 无冲突合流预验（临时工作树）：
    - `npm run test:migrations:preflight` **36 项通过**（84 表 / 4 视图 / 63 索引 / 70 触发器，`foreignKeys: 0`，`integrity: "ok"`）✅；
    - 7 个核心前后端单测套件（`student-view-campus`、`student-view-migration`、`credits`、`full-backup`、`read-batch-expand`、`ui-v2`、`settings-institution`）**80/80 通过** ✅；
    - 零 Mock `TEST_BUNDLE=1` 全真 Playwright 联调（真实建杭州校区教室、老师多选标签保存、创建外部顾问账号与改密重登、外部顾问默认落 `#schedule-week` 导航裁剪、总部课只读、`杭州校区` 课读取真实余量并提交「确认销课」、已销课禁止撤回、学员页仅见杭州锚点学生且手机号明文）：**1/1 通过（20.1s，0 控制台错误 / 0 非预期 4xx/5xx）** ✅。
- **下一步**：待用户合入 **PR #46** 与 **PR #47** 至 `main` 后，由 Antigravity 基于最新 `main` 补做全量 `0036` 临时库迁移演练，并按《部署手册》执行生产 D1 迁移与 Cloudflare 部署上线。

## 2026-12-02：`main@96004e4` 合并、`0036` 临时库演练与生产上线

- **主干验证**（`main@96004e4`，合入 PR #46 与 PR #47 后）：`npm run build`（SW `0db5457243fc`）、`npm run test:migrations:preflight`（36 份迁移、84 表 / 4 视图 / 63 索引 / 70 触发器、`foreignKeys: 0`、`integrity: "ok"`）、`npm test`（**402/402**）与 `TEST_BUNDLE=1 npm test`（**402/402**）全部通过。
- **临时库演练**：在 APAC 创建临时库 `fengqin-parity-tmp`（`bda0a9e1-241b-4d79-b6f4-61497303fc4e`），因生产 `tenant_branding` 含 324 KB 大字段超 D1 单句 100 KB 上限且历史行触发 `user_student_reference`，采用 `0001`–`0035` 分块建表 + 拓扑序分块回填重建 0035 基线（与生产库计数、字节 `1,740,800` 完全一致），成功执行 `0036`（16.29ms）并核对三列默认值与读写均通过；演练后已永久删除临时库与 `/tmp` 导出文件（详见 `docs/qa/迁移演练_2026-12-02.md`）。
- **生产部署与核对**：
  - 生产 D1 `fengqin-crm-prod` 迁移前 Time Travel 书签：`00000db4-00000000-00005135-a11ff951cb69faab317045a6fdaf2d53`；执行 `migrations/0036_student_view_and_external_consultant.sql`（34.84ms，三列就位、既有行数无异常）。
  - 紧接着部署备份 Worker `fengqin-backup-prod`（Version `5f1d5ed1-413d-4c0b-b620-900f5e6ce6e3`，`FULL_BACKUP_VERSION = 36`）与 Pages `fengqin-crm-prod`（Deployment `376f2bf7-5a6d-489c-90d7-c25cfcaefb17`，`stage: deploy / success`）。
  - 只读线上核对：`GET /api/setup` 返回 `{"initialized":true}`；`/login` 静态资源 `tenant.css?v=33868131cc21` 与 `tenant.js?v=4bab9947a4e1` SHA-256 与本地 `dist/` 完全一致；未登录访问 `/api/tools/leads`、`/api/c2/students`、`/api/teacher/today`、`/api/settings/institution`、`/api/c3/report/earned` 及 `/api/c3/students/s1/student-view` 均返回 `401`；Chrome 无头检查 `/login` 无横向溢出且无 `pageerror`。
- **PR #49 学生视角整页重做与部署更新（`main@984e83d`，2026-12-02 09:07 UTC）**：
  - 将顾问端「学生视角」由半页抽屉重构为 `#student-<hex>-student-view` 整体页面，采用 16:10（`1280×800`）与 `390:844` 真机比例自适应画布，补全 `data-view="home"` `-46px` 叠层、手机钉底导航、桌面留学申请导航以及真实「我的课表」周次/课卡与完整「我的」菜单。
  - 合并 PR #48 与 PR #49 至 `main@984e83d` 后：`npm run build`、源码 `npm test`（402/402）与打包 `TEST_BUNDLE=1 npm test`（402/402）全部通过；更新 Pages `fengqin-crm-prod`（Deployment `14d395d4-5d9c-4506-b6f6-34eecfc31488`，`status: success`）。
  - 线上只读核对：`tenant.css?v=9714a1260963`、`tenant.js?v=4d73c79c20b2` SHA-256 与 `dist/` 一致；5 个受保护接口未登录均返回 `401`；GraphQL 核对新版备份 Worker `fengqin-backup-prod`（`5f1d5ed1`）`08:45Z`–`09:05Z` 连续 5 次触发均 `status: success, errors: 0`。

## 2026-12-04：主控正式接手、状态同步至 `main@984e83d` 与多角色异步防阻塞协同底座落地（分支 `antigravity/handover-collab-sync`）

- **文档与台账收口**：
  - 承接并包含 PR #50（`5c8a5df`）关于 PR #49 Pages 上线与备份 Worker 连续 cron 核对记录，同时修复 `deployment/cloudflare/README.md` 部署记录表中残留旧段落导致的 Markdown 断表；
  - 将滞留在 `12-01` 的 `docs/fengqin/项目状态.md` 与 `docs/fengqin/任务板.md` 同步更新至最新 `main@984e83d`（#18/#19 已合入上线、生产 D1 已到 `0036`、`FULL_BACKUP_VERSION=36`）。
- **多角色分级与防堵塞底座**：
  - 更新 `AGENTS.md`：确立「主线自闭环（Antigravity 主控 + GPT 后端，零外部等待）+ 异步旁路工单池（Grok 专项审查/边界对抗单测/预研 + 协同同事 Gemini 异地异步日常 QA 与卫生工单）」规则，明确分支前缀（`antigravity/*`、`codex/*`、`grok/*`、`gemini/*`、`claude/*`）与物理文件隔离边界；
  - 新建 `docs/fengqin/异步工单池.md`（内置一键启动提示词及首批零耦合工单 `GM-01`～`GM-04`、`GK-01`～`GK-03`）、`docs/fengqin/进度_Gemini.md`、`docs/fengqin/进度_Grok.md`。
- **代码联动盘点备忘（留入主线下一批自闭环处理，不派异步方）**：
  - 核查发现 `src/server/read-batch.js` 已独立支持 `c3/students/[a-zA-Z0-9_-]+/student-view`，前端 `src/tenant/app.js` 的 `BATCH_PATTERN` 可在下一轮前端改动时顺手对齐；任务 #5 批次 2 中无需 DDL 的 Turnstile 前后端残留亦由「Antigravity + GPT」主线直接闭环。

## 2026-12-04：主线遗留尾巴一次性闭环（任务 #21，分支 `antigravity/mainline-tail-cleanup`）

- **前后端 `read-batch` 白名单完全对齐**：
  - `src/tenant/app.js`：`BATCH_PATTERN` 补入 `c3/students/[a-zA-Z0-9_-]+/student-view`；
  - `src/server/read-batch.js`：将过渡期独立的 `studentViewPattern` 正式收拢入 `patterns`，使前后端 `BATCH_EXACT` 与 `BATCH_PATTERN` 恢复 100% 镜像一致；
  - `tests/read-batch-expand.test.mjs`：将该动态路径加入三角色（`supervisor`/`academic` 200、`finance` 403）批量与单发一致性及零额外写入回归，移除过渡期 `expected` 豁免。
- **任务 #5 批次 2（GPT 审查确认移交项 `1.1` / `1.2` / `1.7` / `4.5`）清理**：
  - `1.1` & `1.2`：移除 `src/tenant/index.html` 中废弃的 `meta[name="turnstile-mode"]`、`meta[name="turnstile-key"]`，同步移除 `src/server/worker.js` 中 `/tenant.html` 的 `__TURNSTILE_MODE__`、`__SITEKEY__` 替换死字段，并在 `tests/single-tenant.test.mjs` 增加 `/login` HTML 不含 Turnstile 标签与未替换占位符的回归断言；
  - `1.7`：更新 `scripts/e2e/remote-public.mjs`，改为无条件断言 `turnstileMetaCount === 0` 与 `externalScripts` 为空，并修复原 URL 校验正则仅接受 `/slug/login` 而误拒单机构根路径 `/login`（`https://edu.fantasmearts.com/login`）的问题；
  - `4.5`：将仅离线拼音生成使用的 `src/console/vendor/pinyin-pro.{js,LICENSE}` 迁至 `scripts/vendor/`，彻底删除多租户遗留空壳目录 `src/console/`；更新 `scripts/generate-student-pinyin.mjs`（实测重新生成 `student-pinyin-data.js` 零字节差异）与 `tests/security.test.mjs` 前端静态扫描目录（扩充覆盖 `src/tenant`、`src/ui`、`src/shared`）。
- **门禁结果（Node `v22.23.5` + Google Chrome）**：
  - `npm run build` ✅、`npm run test:migrations:preflight`（36 份迁移，`foreignKeys: 0`，`integrity: "ok"`）✅；
  - 源码态单测 `402/402` ✅、`TEST_BUNDLE=1` 打包态单测 `402/402` ✅（0 失败，0 跳过）；
  - `TEST_BUNDLE=1` Playwright 双端（Desktop `1280×800` + Mobile `390×844`）`auth-and-pwa.spec.mjs` + `student-view-and-ext-consultant.spec.mjs`：**8/8 通过（1.1m）** ✅。

## 2026-12-04：全站一/二级页面与各级抽屉联合深度审阅及统一美化改造（任务 #22，分支 `antigravity/ui-polish-unified`）

- **审阅基线**：结合 Antigravity 无头 Chrome 多视口实测（34 项场景）与 Grok 独立源码审查（PR #53 `docs/fengqin/ui-ux-review-2026-12-04.md`），经用户确认全部推荐方案（A1 恢复财务「报表」第 6 页签、B1 统一移动端断点至 `900px`、全站抽屉统一枫琴纸色体系）。
- **核心改动**：
  1. **P0 缺陷清零**：
     - `src/tenant/fq-finance.js` / `fq-finance.css`：将「查看明细 →」移入 KPI 卡脚 `.fq-fin-ft` 根治「确认收入」4 行竖排断字，并在导航中恢复第 6 页签「报表」（`finance-reports`）；
     - `src/tenant/fq-schedule.js` / `fq-schedule.css`：全量修正 `.ui-sheet-head` / `.ui-sheet-foot` 误写为 `.ui-sheet-header` / `.ui-sheet-footer`（恢复课程详情抽屉左色条、实底底栏、紧凑 `⋯` 按钮与新建课程预填副标题），并在手机端 `paint(P)` 同步设置 `vHead.sub` 防止旧页副标题残留；
     - `src/tenant/fq-teachers.js`：「去财务 · 课酬结算 →」按 `supervisor || finance` 角色守卫，移除课酬标准行内重复「修改」链接；
     - `src/tenant/app.js`：`changePassword()` 抽屉态去掉重复 `<h2>`；`moveTabInk()` 增加 `requestAnimationFrame` + `ResizeObserver` 校准（兼容无 rAF 单测环境）；手机底栏「更多」始终内置当前账号卡（修改密码/登录设备/退出登录），无多余分组角色（如外部顾问）切换为「账号」入口；
     - `src/tenant/fq-settings.css` / `fq-settings.js`：`.fq-se-logo` 加 `flex: none` 防压扁，修复 `@media (max-width: 960px)` 覆写移动端单列布局的问题并监听 `900px` 断点变化重绘；
     - `src/tenant/fq-leads.js` / `fq-leads.css`：修正「本月还没有新线索」与 KPI 数值矛盾文案，清理未使用的静态原型样式并补齐手机端搜索框独占一行；
     - `src/tenant/v2.css` / `fq-students.css`：修正 `.v-pay-drawer` 死选择器 `.ui-overlay-body/footer` → `.ui-sheet-body/footer`，删除 `.v-bell` 与 `dialog.fq-st-sv-drawer.ui-sheet` 死规则，并拓宽桌面端学员课时包第一列防换行拥挤。
  2. **响应式断点统一（`760px` → `900px`）与窄桌面适配（`901–1100px`）**：
     - 全站 22 个 CSS/JS 文件统一移动壳层、底栏、日课表与列表切换断点至 `900px`（`768×1024` 竖屏 iPad 自动进入清爽宽屏移动壳层）；
     - `901–1100px` 横屏平板/窄桌面收窄 `--ui-sidebar: 200px`、眉题入文档流、4/5 列 KPI 折 2 列、看板横向可滚。
  3. **全局顶栏与全站抽屉视觉统一**：
     - `src/ui/components.js`：弹层打开自动锁背景滚动（`html.ui-scroll-lock`），嵌套抽屉自动标记 `.is-stacked-under` / `.is-stacked-top` 实现底层左移景深与防遮罩叠加过暗；
     - `src/tenant/v2.css` / `fq.css` / `v2f.js` / `fq-backup.js`：锁定桌面顶栏 `78px` 防切换抖动、弱化全局 `新建 +` 为浅色次按钮（修复 `+` 图标色值）并隐藏手机端 FAB 重复 `+`；统一所有抽屉为枫琴纸色底 + 桌面 3px 品牌渐变顶条 + `#fffdf9` 实底头尾 + S(`440px`)/M(`560px`)/L(`820px`) 三档宽度（确认收入明细与全量恢复升至 L 档）+ 粘性表单底栏对称留白与底部安全区；`confirmDialog` 手机端恢复居中弹窗。
- **门禁与截图复核（Node `v22.23.5` + Google Chrome）**：
  - `npm run build` ✅（SW `05e0c097d32a`）；
  - 全量单测源码态 `402/402` ✅、`TEST_BUNDLE=1` 打包态 `402/402` ✅（0 失败，0 跳过）；
  - `TEST_BUNDLE=1` Playwright 双端（Desktop + Mobile）5 个回归套件（`ui-audit-and-hover`、`redesign-pages`、`finance-earned-details`、`student-view-and-ext-consultant`、`usability-audit`）：**24/24 通过（3.5m）** ✅；
  - 重跑多视口截图巡检脚本并逐张核对财务概览、编辑学员抽屉、确认收入 L 档抽屉、竖屏 iPad 课表、手机设置、手机更多账号卡与登记缴费抽屉，全部视觉问题已闭环。
- **合并与自动部署上线（PR #54、PR #55）**：
  - PR #54 合入 `main@4046e11`，并新增 `.github/workflows/deploy-pages.yml`（PR #55，合入 `main@44e347b`），以后合入 `main`（非纯文档变更）即自动构建并部署 Cloudflare Pages；
  - GitHub Actions Run `47358783407`（33s）完成 Pages `fengqin-crm-prod` 部署（Deployment `ba1e8856-6ebf-409f-b2ac-8644a083a9d6`，D1 保持 `0036`）；线上只读核对 `/api/setup` → `{"initialized":true}`、`/login` 静态资源 `tenant.css?v=f905ba0752cb` & `tenant.js?v=1471fde9a78b` 一致、5 个受保护接口未登录均返回 `401`。


## 2026-12-06 · #23 枫琴助手设计定稿

- 参考 `Apply.fantasme` 的 AI 助手（浮动胶囊 + 卡片面板、程序算队列、只读工具、卡片采纳）与本仓库 AI 通用层，完成设计草案；用户拍板 D1–D6：P1 角色为主管/教务/顾问，只做“打开抽屉并预填”，姓名代号化，沿用 DeepSeek 80/50，P1 总结为我的日报周报/经营简报/月结检查/线索分诊，电脑端面板不遮挡。
- 新增契约 `docs/fengqin/AI助手设计.md` v1.0；`接口变更.md` 登记 `/api/assistant/*`；`迁移编号.md` 占号 `0037_assistant_feedback.sql`；任务板登记 #23；工单池新增 GK-04、GM-05（均在 P1 合入/上线后开放）。
- 下一步：GPT 开工 `codex/assistant-api`；Antigravity 并行 `antigravity/assistant-ui`（先接模拟接口）。

## 2026-12-06 · #23 枫琴助手 P1 前端实现与双端验收完成（`antigravity/assistant-ui`）

- 合并契约文档 PR #57 至 `main@537be92`，随后从最新 `main` 切出 `antigravity/assistant-ui` 完成前端全套实现：
  - 新增 `src/tenant/fq-assistant.js` 与 `src/tenant/fq-assistant.css`（并登记入 `scripts/frontend-bundle.mjs`）：
    - 电脑端（`>900px`）右下角悬浮胶囊「✦ 助手」+ `Ctrl/⌘+J` 开关 + `Esc` 关闭，非模态纸色浮动面板（不挡底层页面操作）；手机/竖屏平板（`≤900px`）顶栏右侧 `✦` 按钮 + 全屏底部弹层（带安全区，点击跳转或采纳后自动收起）；顾问整页「学生视角」预览时自动隐藏。
    - 严格按 `ai/use` + P1 角色（`supervisor`/`academic`/`consultant`，排除 `external_consultant`）挂载入口，并在面板打开时按需请求 `GET /api/assistant/status` 与 `/api/assistant/queue`（平时进入页面零额外请求）。
    - 实现纯 DOM 安全 Markdown 子集渲染（标题、粗体、行内代码、有序/无序列表、表格、已核对 `[[id]]` 内联引用按钮，零 `innerHTML` / 零行内样式）、SSE 分块流解析（`status`/`answer`/`cards`/`refs`/`done`/`error`）、`Idempotency-Key` 幂等头、`sessionStorage` 对话与草稿持久化（登出即清）、`localStorage`「今天不看」按账号和日期隔离、自动页面/对象上下文识别与 `×` 解除、未配密钥降级提示。
  - 扩展 `src/tenant/fq-leads.js`：导出 `FQLeads.openFollowupDrawer(leadId, prefill, opts)`、`openLeadDetail`、`activeContext`，支持助手卡片一键打开既有线索详情回访表单并预填 `channel`、`content`、`next_followup`，员工确认保存成功后自动触发 `saved` 反馈留痕。
  - 新增 `tests/assistant-ui.test.mjs`（4 项单测）与 `tests/e2e/assistant.spec.mjs`（桌面 `1280×800` + 手机 `390×844` 共 6 项端到端用例），同步刷新 `visual-regression.spec.mjs` 3 张受顶栏/胶囊影响的基线快照。
- 门禁结果：`npm run build` 通过；源码模式 `406/406` 通过；`TEST_BUNDLE=1` 打包模式 `406/406` 通过；`assistant.spec.mjs` `6/6` 通过；全站打包态 `@smoke` `36/36` 通过；`visual-regression.spec.mjs` `2/2` 通过。
- 发布衔接：因合入 `main` 会触发 `.github/workflows/deploy-pages.yml` 自动部署，前端 PR 暂挂起不单独合入，待 GPT 的 `codex/assistant-api` 提 PR 后统一审查、全栈联调、演练并执行生产 `0037` 迁移、配置 `DEEPSEEK_API_KEY` 后一起上线。

## 2026-12-06 · #23 全栈联调、红队加固、`0037` 演练与生产上线（`main@ea3a533`）

- **交叉审查与全栈联调（PR #58 × PR #60 × PR #59）**：
  - 前端 PR #58 追加 `16f9c69` 对齐后端严格的 RFC-4122 UUID `Idempotency-Key` 格式及 `#finance` → `#finance-overview`、`#settings` 员工引用路由；
  - 引入 Grok 的 PR #59（`tests/assistant-redteam.test.mjs`）交叉实测 PR #60，捕获 3 处边界缺陷（① 顾问/教务无 `accounts.read` 导致对话中同事真名明文发往模型；② 收回 `academic` 的 `leads.read` 导致整个助手抛 `tool_identity_permission` 不可用；③ 模型未调工具时用户自己提及的姓名被抹空及非 24 位 hex 伪造 ID 未剥离），交 GPT 于 `32dc0f6` 修复并保留严格 `seen` 授权边界；
  - 合流门禁全绿：`npm run build` ✅、`npm run test:migrations:preflight`（37 迁移、85 表、0 外键错误）✅、源码态单测 `431/431` ✅、`TEST_BUNDLE=1` 打包态单测 `431/431` ✅、Playwright 双端 `assistant.spec.mjs` `6/6` ✅。
- **`0037` 临时库全量演练、生产迁移与上线核对（Actions Run `47665284510`）**：
  - 新增 `deployment/cloudflare/d1-migrate-0037.mjs` 并升级 `.github/workflows/deploy-pages.yml`（PR #58、#61–#63）：
    1. 在 APAC 临时库 `fengqin-parity-tmp`（`f59f6dba-c897-4f55-b5e2-2e6a1ccb49b7`）完成 0001–0036 建表、生产数据拓扑分块回填（含 `tenant_branding.login_bg` / `audit_log.after_json` 超 16K 大字段分段与 70 个触发器暂挂重建）、基线对齐核对、`0037` 执行（`14.74ms`）与 `UNIQUE`/`CHECK` 约束探针验证，随后自动永久删除临时库与 `/tmp` 临时文件（见 `docs/qa/迁移演练_2026-12-06.md`）；
    2. 记录生产 D1 `fengqin-crm-prod` 迁移前 Time Travel 回滚书签：`000012b0-00000000-00005139-6c1b54fcb5452609761b74a450797648`；
    3. 执行生产 `0037_assistant_feedback.sql`（`15.45ms`，表数 `84→85`、触发器 `70`、既有行数 `students=2/users=5/teachers=7/lessons=29/leads=1` 零变化）；
    4. 紧接更新备份 Worker `fengqin-backup-prod`（Version `93083861-036d-44c3-8e13-f70f587078ae`，`FULL_BACKUP_VERSION = 37` + 180 天 `assistantCleanup`）与 Cloudflare Pages `fengqin-crm-prod`（Deployment `02d11010-73e2-41e8-8789-49d4f358aaba`，SW `31958c9ab807`）。
  - 线上只读核对：`GET /api/setup` 返回 `{"initialized":true}`；`test:remote:public` 桌面（`1440×900`）+ 手机（`390×844`）零报错零溢出，`/login` 静态资源 `tenant.css?v=0c64e7930f37`、`tenant.js?v=8cccc1521999` SHA-256 与本地 `dist/` 完全一致；7 个受保护接口（含 `/api/assistant/status`、`/api/assistant/queue`）未登录均返回 `401`。

## 2026-12-06 · #24 线上实测三项反馈修复：财务图表字号、主管直接锁月与枫琴助手收款/权限对齐（`antigravity/finance-chart-lock-assistant`）

- **根因彻查与产品确认**：
  1. **未锁月前助手读不到 11 月收款**：`month_close_check` 读取 `c3/receipts` 后未使用即丢弃；未锁月时 `finance/settlement` 无金额字段；`get_finance_month` 未整形易触发 12KB 上限裁剪且未包含当月收款明细工具；`business_brief` 默认仅查当月。同时核查全角色权限并经用户拍板：向 `finance` 角色开放枫琴助手与财务/月检能力（不含 `business_brief`），`academic` 严格跟随 CRM `can()`（默认开放线索工具，财务/收款金额仅在后台授予学费/课酬读取权限时放行）。
  2. **财务月度报表柱状图月份数字巨大**：`app.js` 切换路由时先设 `body.hidden = true`，导致 `v2f.js` `reports()` 读取 `c.clientWidth = 0`，`trendChart` 按最小 `viewBox="0 0 300 180"` 绘制后被 `.v-trend { width: 100% }` 放大 4~5 倍。
  3. **必须财务先提交才能主管锁月**：`permissions.js` 排除了主管的 `settlements.submit`，`finance.js` 写死了双人复核（`status !== "pending"` 与 `submitted_by === user.id` 拦截）。
- **前端修改与契约落盘**：
  - `src/tenant/v2f.js` + `src/tenant/v2.css`：将趋势图月份文字从 SVG `<text>` 移出为真实 HTML 等宽列 `.v-trend-labels`（固定 `12.5px`），并从可见父容器测量图表宽度、约束最大高度 `210px`。
  - `src/tenant/v2f.js` + `src/tenant/fq-finance.js` + `src/tenant/app.js`：未锁月（含 `draft`）状态下对主管直接展示「批准并锁定」一键入口。
  - `src/tenant/fq-assistant.js` + `tests/e2e/assistant.spec.mjs`：`P1_ROLES` 纳入 `finance`、对齐 `defaultRoleActions`、为 `business_brief` 与 `month_close_check` 增加「上月 / 本月」快捷切换胶囊，并补充报表月份字号与主管锁月按钮 E2E 断言。
  - 后端契约已写入 `docs/fengqin/接口变更.md`（#24 节）与 `AI助手设计.md`（§9），交 GPT 在 `codex/assistant-finance-and-supervisor-lock` 实现后合流上线。
- **PR #66 后端代码审查与前后端合流全栈联调（2026-12-07）**：
  - 逐文件审查 GPT 提交的 PR #66（`39b2a65`）：`permissions.js` 补齐主管 `settlements.submit` 与财务 `ai/use`；`worker.js` + `assistant.js` 同步放行财务助手入口；`finance.js` 支持主管 `draft` 一步批准锁月、自提自批及 `pending` 传入 `direct: true` 刷新指纹按最新数据锁月（保留未销课/待确认阻断与原子课酬快照）；`assistant-actions.js` 补齐 `closeFacts` 实时实收/笔数/课酬/成本事实与教务 `can("leads")` 对齐；`assistant-tools.js` 独立降级整形 `get_finance_month`（<8KB）并新增 `list_month_payments`（按分累加、北京月份筛选、D3 脱敏）；`assistant-queue.js` 按 `tuition.read` 放行收款核对队列。
  - 前端 `v2f.js` 联动补齐 `pending` 状态数据变更 `409` 时二次确认传入 `direct: true` 按当前最新数额直接锁定，`fq-assistant.js` 在 `business_brief` 指定月份时同步携带 `params.month`，并在 `tests/e2e/assistant.spec.mjs` 增补真实后端下「主管 `draft` 一步锁月」与「财务账号打开助手查看月结检查且隐藏经营简报/线索分诊」双端 E2E 闭环断言。
  - 合流门禁与生产上线（`main@4d90985`，Actions Run `47734733268`）：源码态 `439/439`、打包态 `439/439`、双端 E2E `6/6` 全部通过；合入 PR #65 + PR #66 后自动更新备份 Worker `fengqin-backup-prod`（Version `9e503d18-5976-4146-808b-22f419f20c95`）与 Pages `fengqin-crm-prod`（Deployment `5ce0720e-a902-4d49-b0eb-1c23b1e1d914`，`tenant.css?v=4849e22fb74e`、`tenant.js?v=7cabd3849567`、SW `1650ad429493`），`test:remote:public` 与 7 条受保护接口 `401` 核对全部通过。

## 2026-12-07：#25 线上实测五项 Bug 根因彻查、前端修复与后端契约（`antigravity/fix-schedule-drag-and-ui-bugs`）

- **五项根因定位**：
  1. **课表直接拖动课程卡片不跟手**：`fq-schedule.css` 将 `.c2-grid` 改为 `84px` 表头 + `15px` 每 15 分钟格，但 `calendar.js` `targetAt(x, y)` 仍按旧版 `60px` 表头 + `22px` 每格换算且未记录卡片内抓取纵向偏移 `grabY`，导致下午时段虚影卡片滞后鼠标 100–180px。
  2. **销课后流水只有 `-1` 无具体课程**：后端 `credits.js` 销课写 `package_transactions` 时 `note = ""`，`repo.js` `creditRead("transactions")` 未关联 `packages/course_types` 与 `lesson_participants/lessons/teachers`；前端 `fq-students.js` / `fq-student.js` 也未用本地 `packMap` 兜底课程名。
  3. **枫琴助手回答常缺学员/老师名且表格都需左右拉**：① `c2/home`、`schedule`、`c2/unchecked` 返回的课程通过 `addStudentSummaries` 只带 `participants_summary.names`（无 `student_id`），且 `c2/home` / `c2/unchecked` 无 `teacher_id`，导致 `AssistantAliases.observe()` 未将对应 `S*` / `T*` 记入 `seen`，而 `scrub()` 代号化后在 `filterAssistantOutput` 还原阶段因不在 `seen` 被替换为空串 `""`；`todo/inbox` 点名项也缺少学员名；② 全局 `app.css:219` 设有 `table { min-width: 680px }`，叠加 `.fq-ai-tw th { white-space: nowrap }`，把桌面助手内所有 Markdown 表格（哪怕 2 列）都强制撑到 `680px` 触发横向滚动。
  4. **周课表顶栏 `Schedule` 后连一大段话压缩标签**：桌面端 `fq-schedule.js` 在周课表、日视图、固定排课把已在下方展示的周次/说明重复写入顶栏 `.v-head-sub`（`white-space: nowrap`），挤压右侧 4 个分页标签。
  5. **学员视角移动端 UI 缺陷**：① `fq-students.css`（打包在 `fq-student.css` 之后）未将 `.fq-st-av`、`.fq-st-tab`、`.fq-st-row`、`.fq-st-hero` 限定在 `.fq-st` 下且 `.fq-st-sv-page` 外层带 `.fq-st`，叠加 `fq.css` `.fq-st-tab:hover`，导致移动端底栏出现方形悬停块、「我的」页琥珀圆头像被覆盖为深色方块；② 预览设备画布按 `2%` 向下取整缩放而外框高度独立计算，导致手机壳与电脑框右侧、底部露出米白底边；③ 手机屏幕打开顾问端「学生视角」时头部按钮孤行折行、开关区过高把预览挤出首屏。
- **前端修改与验证**：
  - 已完成 `calendar.js`、`fq-students.js/.css`、`fq-student.js/.css`、`fq-assistant.css`、`fq-schedule.js`、`fq.css`、`v2f.js`、`c3.js`、`v2m.js` 修复，并新增 `tests/e2e/schedule-drag-and-ui-bugs.spec.mjs` 双端 E2E 回归；
  - 后端契约已写入 `docs/fengqin/接口变更.md`（#25 节），交 GPT 在 `codex/fix-transactions-and-assistant-names` 补齐 `credits/transactions` SQL 关联与 `AssistantAliases` D3 姓名保留后合流上线。
- **PR #69 后端审查与前后端全栈合流联调（2026-12-07）**：
  - 逐文件审查 GPT 提交的 PR #69（`4e9dcf1`）：`repo.js` `creditRead("transactions")` 在保持原 6 个绑定参数、分页与 `packages` 权限裁剪不变下新增 6 个课程/课次派生字段（含软删参课行历史回溯），`workbench` 今日课程补选 `teacher_id`，`todo/inbox` 点名项单次批量查询派生前三参课学员 `student_names` / `student_ids` 与 `teacher_name` / `lesson_start_at` 并由 `assistantQueue` 同步透传；`assistant-alias.js` 新增 `nameEntries` + `named()` 复用已建索引真实代号认领结构化姓名 `seen`（同名歧义保守处理），并收紧仅身份字段认领 `seen`、严格排除 `note`/`content`/`public_text` 等自由文本污染；`assistant-actions.js` 补齐课程四要素与 `≤5` 列紧凑表格协议；新增 `tests/transactions-assistant-names.test.mjs` 与 `tests/assistant-tools.test.mjs` 回归用例。
  - 前端 `src/tenant/fq-assistant.js` 同步对接 `assistantQueue` 透传的 `student_names` 与 `lesson_start_at`，在「今天先做」点名销课条目中一并显示参课学员姓名与上课时间；并在 `tests/e2e/schedule-drag-and-ui-bugs.spec.mjs` 增补真实后端 `credits/transactions` 课次/老师渲染与 `todo/inbox` 参课学员字段双端 E2E 断言。
  - 合流门禁与生产上线（`main@8d4ae10`，Actions Run `47812134907`）：源码态 `444/444`、打包态 `444/444`、双端 E2E 全绿；合入 PR #68 + PR #69 后自动更新备份 Worker `fengqin-backup-prod`（Version `0aa5ecaa-3477-4b7b-8c8b-6416b9737a71`）与 Pages `fengqin-crm-prod`（Deployment `c4c545b5-6aed-4f0c-984f-0fa313449cee`，`tenant.css?v=51cee834bee1`、`tenant.js?v=dd4dc5571707`、SW `db4a5e05f649`），`test:remote:public` 与 7 条受保护接口 `401` 核对全部通过。
