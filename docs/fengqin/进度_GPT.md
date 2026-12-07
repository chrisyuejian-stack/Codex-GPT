# 进度：GPT（Codex）

追加式，按日期写：审查意见、后端改动、发现的问题。恢复工作后，先补审 Antigravity 代管期间的后端改动：迁移 0033/0034/0035、`/api/teacher/today`、学员尾号搜索、机构信息编辑、课程形式合并、排课时长换算。不要改 `任务板.md`、`项目状态.md`（由 Claude 统一维护）。


## 恢复后的第一步清单（2026-11-23，Claude 写）
1. 读 `AGENTS.md`、`项目状态.md` 第 4 节、`任务板.md` 末尾、`部署手册.md`、`进度_Antigravity.md`。
2. 补审后端改动（按风险从高到低）：迁移 0035（加列 + 重建 6 个 `course_limits_*` 触发器，旧数据与「已存在的行」的触发器行为）；迁移 0034（课酬标准合并冲突规则，已结算月份的课酬不得变化）；排课总时长换算（`scheduling.js` 的 `unitMinutes`，所有创建课程入口是否走同一套）；`normalizeFormat` 全覆盖（导入、AI、备份恢复）；迁移 0033 回访接口；学员手机尾号搜索（Worker 内解密比对，上限 5000 条）；机构信息编辑（联系说明加密）；`/api/teacher/today`、read-batch 白名单；机构记录缓存。
3. 审查 #22 的后端清理清单（`docs/fengqin/后端清理清单_2026-11-22.md`，33 项候选），确认后由 Antigravity 执行（任务板 #5）。
4. 发现问题写进本文件并通知用户；改动走 `codex/<主题>` 分支与 PR。


## GPT：本轮两PR的共同记录（2026-11-24）

为避免并行PR在追加文档上冲突，两个分支携带完全相同的本轮记录。补审修复对应`codex/backend-review`，12项清理对应`codex/backend-cleanup-batch1`；各自的行为/接口变化只在对应PR合入后生效，记录不表示已经部署。


## 2026-11-24：恢复后补审与任务 #5 的33项裁定（main@7d2bfe3）

基线：从最新 `origin/main@7d2bfe3`（PR #37，业务代码含 PR #21–#36）开 `codex/backend-review`；按用户顺序读 AGENTS、交接进度、0034/0035 演练、接口末节、迁移登记和清理清单。以下为源码及本地模拟器结论，既有生产部署/临时库演练只引用 Antigravity 的记录，本人没有连接或改写生产。

### 一、按风险排序的书面结论

1. **0035与排课/课酬：通过，补测试加固。** 新建/编辑课程和模板共用 `resolveScheduleDuration`，批量生成再走同一 normalizer，补课预查和写入经 `prepareMakeupLesson` 共用校验。`45×2=90`；`0.5×45=23` 为已确认的四舍五入规则；跨午夜400，非法半课时步进422。Excel导入当前仅有学员/老师/余额，没有另一个课表导入入口；不把不存在的课表导入宣称为已验证。新增测试实际生成模板课程、预查并保存半课时补课、按课次计200而非100；原测试保留按units计酬与后半段冲突验证。
   - 真实0035脚本的独立触发器测试核对六个触发器：历史duration/units不被回写；不改非法旧值时可更新note，新增/改变非法值时拒绝，`unit_minutes=NULL` 的新增兼容分支仍只允许旧式30/45/60分钟。
   - 边界说明：回填无法从旧值推断30/45/60时用60兜底（例旧duration23、units0.5→unit_minutes60，但duration仍23）；触发器不强制历史duration等于新乘积。业务编辑会按新规则重算，不是纯note直写；历史异常值若将来需要纠偏，应单独预览处理，不能修改已上线迁移或锁月数据。
2. **0034课程形式合并与历史已结算金额：通过，原测试存在覆盖缺口，已补实测。** 写入、费率匹配/重叠检查、导入中文别名、导出标签统一class→group；当前AI上下文读取工具目录的form字段，不读取lessons.format，不存在另一个class分支；不把工具目录form（one_to_one/group/small_class/package/camp）混同于排课format强改。院校库扩展点保留。
   - 原 `format-merge` 标称已结算不变的测试实际没有提交/批准锁月，且没有注入重叠旧费率。新增回归通过财务提交→主管批准，注入class旧费率及新group重叠费率，再执行真实0034，逐字段比对锁月快照、settlements及payroll响应完全不变；rateLocks仍409阻止回改。恢复归一化另测多条冲突、created_at相同的id决胜及不改snapshot；真实预览→整体恢复另测兼容0035备份中的class和45×0.5=23。
   - 兼容范围是**当前结构35中的旧枚举**；结构33及更早明确422拒绝，不承诺跨结构自动升级。清理清单仍写33/下一迁移35已经过时，当前占用至0035，下一个可用号0036。
3. **机构信息、背景和安全：通过。** contact_text用AES-GCM及机构`:contact` AAD；GET/PATCH/409最新值、续费通知均正确解密，空串清空。写入只允许主管且白名单字段；version预读检查+批次guard防并发过写。login_bg校验PNG/JPEG/WebP魔数、base64及解码后≤204800字节；不是完整图像解码器。审计只写是否设置/变更等摘要，未写contact明文/密文和原图。现有settings-institution测试覆盖409、权限、边界、脱敏与备份往返。
4. **0033线索回访：通过。** tenant作用域、leads.read/update、operation_id归属、乐观锁及lead+followup+audit原子批次齐全；lost时记录与线索均清空next_followup；转换学员完整保留。相同operation_id、相同作者及线索重放不再次落记录；并发竞争可能先409，重试可得到重放结果。lead_followups已纳入全量备份、外键拓扑恢复；当前版本35的备份往返测试覆盖它（不是回退BACKUP_VERSION到33）。
5. **学员尾号搜索：两项P2，已复现并修复。** ①5001条有号码候选时原LIMIT5000返回成功但遗漏记录；②用另一个合法32字节FIELD_KEY或损坏密文时，原catch吞错误返回无匹配。新增测试先复现200/静默漏搜，再修为5001哨兵→422 phone_search_limit、解密失败→503 phone_search_unavailable；非法密钥仍走全局503 CONFIG_INVALID。不返回敏感内容，5000条完整搜索及普通文本/状态过滤仍通过。接口约定已追加，供Antigravity处理提示。此问题影响结果可信度，不涉及已落账金额或权限泄露。
6. **聚合读、缓存及其它提速改动：通过。** teacher/today要求teacher与teacher_id，课表/点名复用原鉴权，仅本人主讲的已结束未提交课程可带review，最多8条且多的由前端按原接口读。read-batch仅GET白名单，每条仍鉴权，排除有审计副作用的renewal-brand；并行读取没有移除锁月/权限复核。机构缓存按原始D1绑定隔离60秒、每次检查TENANT_ID、初始化和整体恢复主动失效，缓存不存授权信息。财务6个月并行计算和点名并行读取的业务计算路径、原子写入及D1限制未变。

**审查意见**：本地范围未发现P0/P1阻塞问题；合入本轮P2加固后可通过后端补审。触发器直接SQL测试、模拟器及浏览器冒烟不能替代真实D1恢复事务/生产验收；继续由Antigravity按部署手册执行上线和核对。0035新基准备份与次日03:00 R2落盘仍以其线上记录为准。

### 二、33项逐项裁定（先裁定，后另分支执行低/中风险清理）

已重新用rg交叉检索当前src/tenant、src/ui、src/shared、scripts、tests，包括动态字符串拼接和页面回退/导出链，不沿用清单的“#4完成即可删”假设。

| 编号 | 裁定 | 当前依据与调整原因 |
|---|---|---|
| 1.1 | 暂留，交Antigravity | tenant/index.html属前端，meta仍在；不越权修改。 |
| 1.2 | 暂留，随1.1联动 | Worker仍替换上述占位；单删会把模板token送到HTML。 |
| 1.3 | 可删，批次1 | secureResponse的login形参体内零使用，唯一调用固定false。 |
| 1.4 | 可删，批次1 | 登录夹具turnstile字段无人读取；保留所有登录断言。 |
| 1.5 | 可删，批次1 | 两个性能脚本TURNSTILE_MODE变量服务端零读取。 |
| 1.6 | 可删，批次1 | ACCESS_MODE测试赋值零读取；保留原控制台域名、权限及404防回归断言。 |
| 1.7 | 暂留，交Antigravity | remote-public仍检验1.1，待前端meta联动撤除；不可现在削弱公开页检查。 |
| 1.8 | 暂留历史脚本 | 同4.6；历史验收证据不做批量删改。 |
| 2.1 | 可删，批次1 | teacher_can_publish_reports无调用；GET也须隐藏库中残留键，PUT拒绝；不删设置表/历史行。 |
| 2.2 | 可删，批次1 | public/theme.css全仓无运行调用，只有旧缓存断言；新前端主题为静态CSS。 |
| 2.3 | 只删HTTP旧入口，批次1 | GET workbench零运行调用；**repo.workbench仍被c2/home调用，必须保留**，原清单不可泛化为整方法死代码。 |
| 2.4 | 只删HTTP旧入口，批次1 | GET renewals零运行调用；repo.renewals仍被c2/renewals调用，保留，remind/generate等写路由不动。 |
| 2.5 | 暂留兼容 | schedule-templates别名仍在前端read-batch白名单和性能用例；待前端同步移除后再撤。 |
| 2.6 | 暂留财务核对 | finance/report仍被seed-verify和多项财务对账/精度测试使用，不能为减代码删除核对能力。 |
| 2.7 | 暂留书签兼容 | 旧/app子路径仍安全返回同一SPA；没有证据证明外部书签已消失，收益小。 |
| 2.8 | 暂留实际调用 | PR35后fq-students仍DELETE data/packages/:id，v2f/c3仍有对应操作；app.js仍DELETE data/lessons/:id。整组删除会破坏真实页面。暂不拆同组其他方法以免出现不对称兼容。 |
| 2.9 | 暂留实际回退 | app.js needSummary与v2t.js仍调用todo/summary，收件箱已替换侧栏并不代表旧回退无人用。 |
| 2.10 | 全组保留，当前无可安全整删项 | c3.generationDialog调用templates/preview；fq-teacher→ChannelC3.teacherStudents→teacher-students及详情，点名余额也读该接口；v2s班级详情调用classes/:id/roster。PR35没有删除这些活跃链。 |
| 2.11 | 暂留实际调用/AI配置依赖 | fq-settings仍复用ChannelToolSettings，yx-settings的动态分区保留courses/stages/calendar/profile/changes/gallery；feedback仍有yx-growth调用，AI目录引用课程/阶段/班型。#6完成不等于整组弃用。 |
| 3.1 | 可删，批次1 | source_course_id已随方案下线；只移除teacherToday死谓词，不碰前端残留。 |
| 3.2 | 暂留维护写锁守卫 | 当前确无创建data_jobs的新入口，但可能阻止遗留ready/staging任务状态下误写；与3.3做一次明确的运维退役更可审，不为少两条SQL先移安全守卫。 |
| 3.3 | 高风险待用户确认，不执行 | data_job_rows/data_jobs/one_data_job涉及DDL，先确定遗留任务/导入处置，再占0036或后续号；本轮不占号。 |
| 3.4 | 必须保留 | trusted_imports仍被活跃触发器/夹具依赖，删除会破坏销课、排课、快照。 |
| 3.5 | 高风险待用户确认，不执行 | users.platform_phone_hmac无业务读取但DROP COLUMN仍是线上DDL，本轮不改。 |
| 3.6 | 必须保留 | tenants旧列属于产品决定1保留结构，且在备份列清单中；禁止为了清理破坏备份契约。 |
| 3.7 | 暂留，若要删先确认 | purged_*守卫仍提供机构存在性校验，删触发器需迁移，收益不足。 |
| 4.1 | 可移到tests，批次1 | IMPORT_SHAPES仅fixtures-original-data使用；移动不是删除夹具覆盖，生产双Worker不再携带约30KB测试形状。 |
| 4.2 | 可移到tests，批次1 | LEGACY_ROW_BUDGET只用于历史预算用例；常量移测试本地，原超限断言保留。 |
| 4.3 | 可删，批次1 | build先复制的tenant.js/css立即被生成文件覆盖，console-assets死分支一并移除。 |
| 4.4 | 暂留拒绝路径计时 | 单机构只有根/api，但拒绝的旧slug仍用这两处标记验证0次D1；正则不参与机构解析，不为清理降低测试要求。 |
| 4.5 | 暂留，交Antigravity | console/vendor是前端目录且离线拼音生成、安全测试仍用；如迁至scripts/vendor需前端负责人另PR。 |
| 4.6 | 暂留历史归档 | package-stage/旧预览脚本不参与运行；项目要求源码、验收脚本存档，未经归档整理决定不批量销毁。 |
| 4.7 | 暂留历史部署说明 | 历史升级材料作为溯源，不修改deployment前端负责记录；现行部署按部署手册。 |

**第5节保留项全部保留**：applications命名、tenant_id/表结构、密码/会话/AES/同源/限流、主管全量备份及每日R2、AI通用层与schoolDatabaseContext、renewals/generate与makeups/skip、auth/status、trusted_imports、反Turnstile/旧平台拒绝等安全断言。没有新增迁移，没有删表/删列。

### 三、验证记录

- 定向复现：新增尾号测试在修复前分别得到错误的200截断成功、200空结果；修复后通过5000/5001、错误密钥、损坏密文与状态/文本过滤。
- 增补迁移/锁月/模板/补课/恢复测试不删除现有用例，不降低D1/R2限制。完整门禁结果待本分支执行后追加。

- 清理执行前的补充裁定：**4.4改为暂留**。实际回归发现 `/unknown-school/api/me` 的404仍要求 `Server-Timing` 显示0次D1，这是有效的拒绝路径性能/隔离断言；可选slug正则只用于只读标记和计时，不参与租户解析或恢复旧入口。保留两处正则及全部断言，不为清理放宽测试。4.1实际当前对象为575行，清单的981行是旧统计，按当前导出对象完整迁到测试。
- 其它改动复核补充：`unionAll`递归分组保持每个compound SELECT≤5；备份GC空cursor省略、UTC19:00对应北京时间03:00及30天保留逻辑正确。ORIGIN_HOST仅在匹配明确配置的回源主机时映射APP_HOST，不信任任意转发头，直接回源域名写请求的Origin仍被拒绝；学员点评补字段继续按本人学生关联查询。对应原有D1/R2、同源、学员接口测试保留。


## 2026-11-24：任务 #5 · 后端清理批次1（codex/backend-cleanup-batch1）

独立工作树从最新main@7d2bfe3开分支；33项风险裁定和后端补审全文见同日`codex/backend-review` PR。本批仅执行其中12项：1.3/1.4/1.5/1.6、2.1/2.2/2.3/2.4、3.1、4.1/4.2/4.3。

- 移除secureResponse废弃login形参和固定false实参；仅清除测试/性能脚本中的Turnstile/Access失效字段，原有登录、安全、旧控制台主机及拒绝路径计时断言完整保留。HTML meta与Worker占位仍待Antigravity联动；4.4正则不删。
- 退役GET /api/public/theme.css、GET /api/workbench、GET /api/renewals；替代分别是静态主题/公共品牌、c2/home、c2/renewals或todo/inbox。保留c2/home调用的repo.workbench、c2/renewals调用的repo.renewals和全部续费写接口。前端（包括PR35后仍活跃的2.8–2.11）不变。
- GET设置不再返回teacher_can_publish_reports（包括已持久化旧键），PUT拒绝该键；历史设置行保留在库及备份中，不做DDL或数据清理。移除teacherToday对已删source_course_id的死判断。
- IMPORT_SHAPES从backup-model整体移到tests/fixtures-import-shapes.mjs，仍由100人原始数据夹具调用；不是删除备份模型或测试数据。LEGACY_ROW_BUDGET移到原测试本地，500000字节超限断言保留。移除构建时会立即被覆盖的app.js/css复制与console-assets死分支；生产运行、恢复表清单与格式版本仍35。
- **测试调整清单**：不删除任何测试文件；tools.test的workbench/renewals请求迁到c2/home/c2/renewals，原无财务金额泄露、余额断言保留；tools-budget同迁两个查询预算请求；ui-backend的已提醒次数/时间断言改查c2/renewals，保留原断言。page-performance仅删除已下线theme.css的no-store断言，新增backend-cleanup中的三个404/no-store及替代接口/写路由存续断言。d1-limits只改常量来源，fixtures-original-data只改形状来源；其它文件仅删无用环境/请求字段。
- **保留/待确认**：3.3遗留data_job两表/索引与3.5旧用户列若要删除，须用户明确确认后占0036或更后号，先演练再由Antigravity部署。本轮不发迁移；trusted_imports、tenants列、purged守卫、AI通用层、applications及所有安全/备份基础设施保留。历史验收与部署材料不批量销毁。
- 此PR仅后端/测试/构建脚本及指定追加文档，无前端、任务板、项目状态、生产部署改动。完整门禁结果执行后追加。

- 全量源码首跑还发现debt-and-balance的带查询串旧续费入口（renewals?group=debt）；同样改查c2/renewals?group=debt，保留未购包欠课可提醒/不可伪造提醒、total=1和reminded_count=1所有断言。修正后重跑完整门禁，不跳过用例。


### 2026-11-24：本轮验证与交接（两个PR共同记录）

环境为Node v24.22.1、Playwright 1.65.0；最终浏览器采用该版本配套Chromium 158.0.8127.18（原配置自动优先选择，不改测试配置）。

| 分支 | build | npm test | TEST_BUNDLE=1 npm test | migrations:preflight | 双端smoke |
|---|---|---|---|---|---|
| codex/backend-review | 通过 | 385/385，0 skip | 385/385，0 skip | 35项通过 | 串行24通过、2日期用例失败、2项原有skip；QA辅助函数待授权修复 |
| codex/backend-cleanup-batch1 | 通过 | 380/380，0 skip | 380/380，0 skip | 35项通过 | 26通过、2项原有手机skip、0失败，命令退出0 |

- 两分支迁移预检均为84表、4视图、63索引、70触发器，foreign_key_check=0、integrity=ok；没有占用0036，没有新的DDL。
- 清理后的备份运行时导出对象与main逐字段相同，移出的IMPORT_SHAPES与原对象也逐字段相同。main/补审/清理构建的12个前端静态产物SHA256逐项相同（不包含有意修改的_worker.js）。
- **E2E已观察问题（供Antigravity复核）**：并行负载下，日期输入用例`tests/e2e/date-input.spec.mjs:115`的discardDrawer点击确认按钮时发生DOM detached超时。系统Chromium156的两次完整运行分别为25通过/1失败、24通过/2失败；配套158并行运行也曾手机日期用例失败（25通过/1失败）。main原样单独日期用例和“认证→日期”两个桌面用例均通过，配套158单独日期亦通过，尚未确认后端因果。请QA检查Escape后固定200ms等待与确认弹窗卸载的竞态；本轮未改该目录、断言、timeout或retries，失败没有计为通过。
- 两项smoke skip来自main已有的`finance-leads.spec.mjs:6,92`（完整财务/线索流程只在桌面执行），本轮没有增加skip或放宽测试；原样报告其数量，不声称28/28全通过。后端源码/打包测试全部零跳过。
- 本轮仅本地模拟器/浏览器验证，无生产写入或部署。合入后由Antigravity按部署手册发布，主管0035新基准备份/每日03:00落盘仍需据线上记录核对。


### 2026-11-24：日期E2E阻塞的精确定位与待授权改动

最终空闲环境串行也在日期用例失败（24通过、桌面/手机日期2失败、原有2 skip），不能计作全绿。截图显示缴费抽屉已经关闭，源码定位到`discardDrawer`的选择器`dialog[open] button:has-text('确认')`误匹配正在卸载的缴费表单提交按钮；它不是放弃修改确认按钮。后端接口四门禁全绿，清理分支smoke全绿；补审分支smoke暂受这个QA辅助函数阻塞，未定位为接口回归。

建议仅修改`tests/e2e/date-input.spec.mjs`中的辅助函数：将宽泛的三个按钮文本选择器替换为下面两行，保留原click及全部业务断言，并在四轮关闭循环后增加抽屉清空断言：

```js
const confirmBtn = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
  .getByRole('button', { name: '放弃修改', exact: true });
// 保留原 count/isVisible/click 分支；循环后新增：
await expect(page.locator('.ui-sheet')).toHaveCount(0);
```

没有调整timeout、retries、skip或业务断言；不改src/tenant、src/ui、design。因AGENTS把tests/e2e归Antigravity，实际写入该文件须获用户单文件授权或由Antigravity执行。此处先给出可审查方案，授权前不改该目录。


### 2026-11-24：提交与当前交接点

- [PR #38：后端清理批次1](https://github.com/chrisyuejian-stack/Codex-GPT/pull/38)：12项安全清理；四门禁与原有smoke套件均通过，未合并/未部署。
- [PR #39：后端补审与加固（草稿）](https://github.com/chrisyuejian-stack/Codex-GPT/pull/39)：两项尾号P2修复、7项新回归和完整书面补审；四项后端门禁通过，但原样smoke的日期辅助函数仍失败，暂不标记可合并。
- 日期辅助函数方案已在`work/`临时副本用原有业务断言验证：桌面/手机两项均通过（2/2）；只限定放弃确认对话框并增加最终所有抽屉关闭断言。正式`tests/e2e/date-input.spec.mjs`完全未改，等待用户单文件授权或Antigravity执行。临时副本通过不替代正式套件门禁。
- 两PR携带同一份追加报告/接口说明，原main文档前缀未改，后续合并不需要在两份不同的尾部追加中二选一。未改任务板、项目状态、前端或任何数据库结构。


### 2026-11-24：用户澄清统筹权限与Antigravity交接

- 整体控制与规划仍归Claude；Claude额度不足期间，由Antigravity暂代统筹。GPT负责后端实现，与Antigravity协作处理跨目录改动、QA验收及部署交接。
- 本节取代上文“等待用户单文件授权”的处理方式：日期E2E辅助函数交Antigravity审查并执行，或由其确认GPT代修，不再要求用户逐项处理团队目录授权。正式测试文件仍未改，#39保持草稿直至正式门禁通过。
- 已在[PR #39协作交接评论](https://github.com/chrisyuejian-stack/Codex-GPT/pull/39#issuecomment-7128059071)提供精确选择器修复、加强断言、临时副本验证及正式回归要求，并同步更新PR描述。评论已发布，不代表Antigravity已经阅读或确认。
- 高风险删表/删列仍按用户原要求等待其明确确认；不把日常协作统筹等同于该项数据库操作授权。任务板、项目状态和前端目录保持职责边界。

## 2026-11-24：确认收入明细后端（codex/finance-earned-details）

- 从最新main@0248779建立独立分支。用户指定的契约当时尚未进入main，已读取Antigravity分支`antigravity/finance-earned-details@3a9f4efa11e35cb3992bd0c0cf55191fffb16e7c`的接口变更末节；只实现后端，不合入该分支前端文件、不修改接口契约文档、任务板或项目状态。
- 新增GET c3/report/earned及read-batch白名单，沿用reports.read；从租户内消课账本和其他收入归类查逐笔明细，返回分类汇总、课程/学员/教师维度。归属课程优先用实际课次课程，避免跨课程大类包被误算到购买时的锚点课程。历史归档关联保留，不过滤掉账本已确认金额。
- 入账日期而非课次日期决定收入截止；与c3/report相同，历史月截到月末，进行中月截到北京当天。锁月earned_amount/unpriced_units继续读occurredReport快照，明细/summary来自实时账本供核对；旧快照缺字段时保留null。整体收费无包流水的出勤按occurredReport相同规则生成只读无单价行，不写表。
- 金额只在HTTP/导出边界转元，新增lesson_amount/reversal_amount货币字段。明细按日期/id倒序；全部读取限定tenant_id，每条SQL参数远少于100，不增加compound SELECT；月明细超过20000明确拒绝，禁止静默截断。
- scope=occurred报表导出保留第一张教务数据原有布局，新增第二张确认收入明细（10列）；金额为数值并设置两位小数样式，用户文本始终inlineStr，避免公式执行。workbook新增可选附加工作表；readWorkbook默认仍只接受单表导入，新增显式sheet/singleSheet选项用于读取多表导出的指定页，不改变业务导入保护。
- 新回归覆盖主管/教务/财务200，顾问/老师/学员403、只读批量与租户隔离、入账日截止、消课/其他/冲红/无单价与overall分类、原报表金额对齐、1分钱及跨课程包、锁月实时与快照差异和旧快照null、历史空月、Excel明细和文本安全；沿用严格D1模拟器和40次查询预算，无新表、新迁移或前端改动。
- 定向4项测试通过。完整门禁和端到端结果将在执行后追加；线上未验证、未部署。

- 首轮全量源码暴露read-batch的前后端名单完全相等断言与本轮“仅后端新增路径、不改前端”的分阶段契约冲突。已更新服务端测试为严格比较“当前前端精确名单∪{c3/report/earned}”与后端精确名单（只有这个指定路径可先行，既有路径与动态正则仍完整相等），并将新路径加入原有批量/单独响应一致、权限及无额外写入的运行回归。没有跳过用例或放宽到任意子集。请Antigravity在前端app.js的BATCH_EXACT联动加入该路径；加入后同一测试仍通过且无需再改。首轮失败不计入通过，调整后重跑全部门禁。
- 与Antigravity协作：已在前端PR #41发布对接说明（comment-7129123363），请联动app.BATCH_EXACT。另只读审查3a9f4efa前端发现null被`Number(...||0)`归零及`<0.02`核对容差接受1分钱差异，已留言请其分别处理未知快照和整数分精确核对；本分支不改其目录，不通过改变后端null/金额语义迁就显示。源码完整回归已384/384通过、零跳过，打包/迁移预检/冒烟继续执行。
- 最终验证（Node v24.22.1）：npm run build通过；npm test **384/384**、TEST_BUNDLE=1 npm test **384/384**，均0失败/0跳过；npm run test:migrations:preflight **35项通过**（84表/4视图/63索引/70触发器，foreign_key_check=0，integrity=ok）；现有双端smoke **26通过/0失败/2项main原有手机skip**。初次冒烟启动缺少本工作树Playwright依赖，安装既定依赖后原样重跑通过；没有调整测试超时、重试或skip。
- 未删除测试文件或既有业务断言；仅扩充read-batch的路径案例和精确预期集合，4项新增综合测试都通过严格D1模拟器。本轮结果为本地验证，不代表生产验收或前端PR #41已完成实际接口联调。
- 已提交[PR #42：确认收入明细接口与双工作表报表导出](https://github.com/chrisyuejian-stack/Codex-GPT/pull/42)，并在前端PR #41补上后端链接及验证结果，交Antigravity复核接口、处理前端名单/null/分级核对联动并安排实际联调；本轮未合并或部署。

## 2026-12-02：#18 学生视角与 #19 校区外部顾问（0036）

- 从最新 `origin/main=f9f7c2f` 创建 `codex/student-view-and-external-consultant`。主干暂未包含用户指定的 12-01 契约；已读取 Antigravity 的 `antigravity/spec-0036-student-view-ext@5a559d2c9da16028f8a55d35962e0cd586050b18` 中完整契约与 0036 占号，按其实现。不合入该分支的其他文件，不修改任务板、项目状态或前端目录。Claude 下线期间由 Antigravity 统筹、前端/E2E/演练与部署，GPT 负责本 PR 后端。
- 新增 0036，仅给 students/view_options、users/scope_campus、teachers/campuses 增列；0001–0035 未改。完整备份升级 36，导出/恢复含全部新增列，恢复校验角色独占、员工档案关联、校区、显示设置和老师标签；版本 35 及以前文件明确拒绝，不能宣称兼容恢复。新增完整 0035 旧库升级保值检查及加密文件实际恢复往返检查。
- 学员 `/api/me.student_view` 依契约四个公式计算；`can()` 和真实接口同步拦截，批量读取同样不能绕过；课后点评媒体也跟随 comments 开关。GET/PUT `c3/students/:id/student-view` 仅主管/教务/内部顾问；PUT 可选版本，写入带学生版本与机构数据版本保护，审计不记录联系方式。预览复用目标学员的实际只读接口，并叠加调用者模块读取权限；默认展示北京当天起 30 天排课，列表沿用首屏分页，不混入其他学员。
- 外部顾问只能单角色，创建/编辑必填 1–50 字 scope_campus，不可关联教师/学员档案；其他角色禁止非空范围。账号编辑兼容现有 PATCH 并支持契约 PUT；修改角色/校区沿用原账号修改逻辑撤销旧会话。老师 campuses 规范化去重，GET data/teachers 与 c3/teachers 均返回数组；新增 PUT teacher 编辑兼容原 PATCH。
- 外部顾问在认证后进入端点白名单，默认拒绝；可见学生由本校区未删除教室课及未删除参与者 SQL 计算，不展开大量 IN 参数。明文电话仅在范围已收窄后解密，不向数据库写明文；数字手机号搜索限定可见学员，超过 5000 明确要求缩小状态范围。学生、老师、教室、课表和点名均显式 DTO 白名单，`/me.policy.settings` 只保留缺勤规则，不暴露财务配置。未授权的财务、报表、导出、线索、固定模板/报名/生成均拒绝；review 中可选包只有契约五字段。
- 所有单节写入复用原排课/销课、0035 时长和全机构冲突检查；原课程只读时 403，最终参与者（含 class_id 隐式名册）、老师/助教、教室及关联变更在 commitBusiness 再核查，并以同一事务的机构数据版本与账号角色/校区守卫防止范围变化后写入。外部账号不能 force 覆盖冲突或改课酬；undo 及通过其他写接口减少已销课时/删除已销记录均 403，需总部处理。
- Antigravity 前端联动：在 app.js 的 `BATCH_PATTERN` 加入精确动态 GET `c3/students/[a-zA-Z0-9_-]+/student-view`；后端已独立增加该白名单（原正则继续与现有前端一致，新增路径另有精确测试），未改前端。按 `/me.student_view` 控制学生端入口，账号表单传 scope_campus，老师表单传 campuses 数组；排课按钮用 campus_editable。外部 review 的可选包在 `participants[].packages`；直接点名用 credits/lessons/:id/attendance，`can_take_attendance` 表示可直接点名，`can_review=false`，不开放老师提议确认路由。
- 测试调整：未删除测试文件或断言；full-backup/lead-followups 的当前版本预期从 35 升 36，0029 历史测试增加当前服务所需的 0036 夹具列；credits 锁月测试固定到其 2026-11 样本月份，修复跨到 12 月后误测未锁月份的问题，仍保留原有 409 与一致性断言。新增权限、隔离、明文手机号、混合/线上课只读、最小课时包 DTO、跨校区冲突、锁月、126 人 D1 参数预算、预览一致及迁移/备份恢复测试。
- 当前定向回归与迁移预检通过；最终全量源码、打包、冒烟结果完成后继续追加。本轮没有生产写入、演练部署或线上验收，交 Antigravity 安排。
- 最终门禁（Node v24.22.1，冻结后的同一份代码）：`npm run build` 通过；`npm test` **402/402**，`TEST_BUNDLE=1 npm test` **402/402**，两套均 0 失败/0 跳过；`npm run test:migrations:preflight` **36 项通过**，84 表/4 视图/63 索引/70 触发器，`foreign_key_check=0`、`integrity=ok`。现有桌面/手机 smoke **30 通过、0 失败、2 项主干原有手机 skip**，未改 E2E 测试、重试或超时。旧版本备份与原角色回归均保留，没有删除任何测试文件或既有业务断言。
- 已验证外部顾问通过取消/删除/出勤改回 planned 等撤回旁路均 403；账号校区在进行中请求期间变化时，事务完整回滚，课程及机构版本不变。请 Antigravity 在演练环境先给老师配置精确校区或「线上」标签，再由总部排入本校区首节以建立学员可见锚点；迁移后默认空标签与无锚点学员不自动向外部账号开放。以上为本地测试结果，不代表新角色前端/E2E 或线上已验收。
- 已提交并推送 PR [#46](https://github.com/chrisyuejian-stack/Codex-GPT/pull/46)。创建后检查发现主干已合入契约 PR #45（`5f48a25`）；本机 remote.origin.fetch 仅跟踪 HEAD，普通 `git fetch origin main` 只更新 FETCH_HEAD。已显式更新 origin/main 并同步该仅文档的主干提交，接口文档冲突按「Antigravity 完整契约 + GPT 后端补充」全部保留；没有改写任务板/项目状态。同步前后 src/server、tests、migrations 内容完全一致，上述门禁仍对应同一份功能代码。请 Antigravity 继续前端接入与新角色 E2E/0036 临时库演练。

## 2026-12-06：#23 枫琴助手 v1.0 后端

- 从显式更新后的 `origin/main=df97da0` 建立 `codex/assistant-api`（独立工作树）。已读 AGENTS、项目状态；main 尚无设计稿，读取主控 `antigravity/assistant-spec@fa8b19a` 的完整 #23 契约和 0037 占号，以其 §5–7 为准。契约差异先追加接口变更，不改任务板/项目状态或前端。
- 新增 assistant 的 status/queue/run/chat/feedback、P1 九个只读工具、五种固定动作、SSE 一次性 answer/cards/refs/done；所有工具及姓名索引只走当前用户鉴权的 GET 子请求，限制日期范围、50 行、12KiB/工具、48KiB 总结果与六次模型工具执行。白名单只添加精确的四类只读路径；既有前后端名单/动态正则仍保持原样且继续精确对照。
- D3 映射仅在请求内存中，最长姓名优先，手机号/邮箱/证件与相应字段删除；已知姓名与 ID 只以 S/L/T/U 代号传模型。姓名索引不完整时拒绝调用并退回占用。别名存在不代表已取到事实，引用和 target 还必须在真正送入模型的裁剪结果中出现；被裁剪、无权限、未知与伪造对象不能成为引用。卡片严格白名单，跟进草稿不调用写业务接口。
- 复用原 aiAcquire/aiFinish/aiFailure 原子额度、并发/跨日/超时与 ai_usage；每次 run/chat 仅结算一次，失败退回。助手结果以 AES-GCM 加密的两天幂等凭据重放，审计只保存输入哈希、工具名、token、耗时与卡片元数据。角色/模块授权变化拒绝旧结果重放，结束前复核有效账号与当前权限。旧 /api/ai/* 路由、输出和原有配额行为保持，已有 AI 定向回归通过。
- 0037 新增反馈表与保留 180 天的每日清理；补 ai_usage 的三列元数据及请求检索索引，备份模型/校验/夹具升级37，拒绝36及以前恢复。已新增真实旧库迁移保值与加密导出/整体恢复往返用例。没有删除任何测试；既有备份/线索版本断言升37，0029历史夹具补当前服务列，其余断言保留。
- 已覆盖角色矩阵/无配置降级、只读与越权、脱敏/伪造、队列、程序月结、额度和并发、45/90秒硬截止、迟到结果、六次调用、真实 DeepSeek 适配器、反馈归属/幂等/保留、备份与严格 D1 限制。定向回归通过，完整门禁继续执行后追加结论；不部署，交 Antigravity 审查、前端联调与0037临时库演练。
- 首轮完整门禁：`npm run build` 通过，源码 **422/422、0失败/0跳过**；37 个迁移预检通过（85表/4视图/65索引/70触发器，foreign_key_check=0，integrity=ok）。期间主控契约 PR #57 合入 main（`537be92`），已同步这次纯文档更新并保留双方接口追加；把已先登记的 API/审计/幂等/范围澄清写回唯一设计稿。同步前后服务端、迁移、测试与刚通过版本逐字一致，打包门禁继续执行。
- 第一轮源码/打包均422/422、零失败零跳过。最后复核补正北京午夜的助手额度展示：计费继续归预占日，done首次展示当前日，重放保持原快照；已新增跨日回归。该修正只涉及助手包装层，不改原AI，最终完整门禁重新运行后记录。
- 最终冻结版本验证（Node v24.22.1）：`npm run build` 通过；`npm test` **423/423**、`TEST_BUNDLE=1 npm test` **423/423**，均0失败/0跳过；`npm run test:migrations:preflight` **37项通过**，85表/4视图/65索引/70触发器，foreign_key_check=0、integrity=ok。新增跨日用例与旧AI用例均在两套完整门禁中通过。未删除测试文件、未跳过或放宽任何既有业务断言。
- 本轮全部模型验证均为离线 AI_PROVIDER 或模拟 DeepSeek HTTP；未使用真实密钥、未验证线上AI效果、未部署。Antigravity 请重点联调五条新路由、fetch POST SSE、lead_followup 预填/保存后的反馈、无密钥队列及「库外姓名可能原样发送」提示，并先演练/应用0037后更新 Pages 与备份Worker，再导出37基线备份。共享文档修改仅接口变更、唯一设计稿与本进度，不改前端、任务板或项目状态。
- 已推送 [PR #60：枫琴助手只读 API、代号脱敏与0037反馈审计](https://github.com/chrisyuejian-stack/Codex-GPT/pull/60)，目标 main，已同步契约 PR #57，当前无合并冲突。由 Antigravity 接手审查与联调；GPT 本轮未部署、未执行生产迁移。

## 2026-12-06：PR #60 红队边界修复追加

- 按本轮用户确认，将 D3 姓名索引从分页业务子请求改为 `repo.assistantAliasDirectory()`：四张表均按 tenant_id 限定，只投影 id/name/nickname/parent_name（无对应列时为 NULL），包含归档身份以免漏脱敏，总计超过10000行时在调用模型前拒绝。此私有目录只在请求内存构造替换映射，不作为上下文/工具数据返回，也不调用 observe 或加入 seen；业务工具仍只经当前用户鉴权的 GET 子请求取数。本条替代上节「姓名索引只走鉴权 GET、模块权限不足则拒绝整个助手」的旧实现说明。
- 无 accounts.read 的顾问/教务亦能脱敏其他员工姓名；关闭 students 模块或 academic 的 leads.read 不再导致整个 chat/my_brief tool_error。单项工具继续拒绝，并且未授权、未经工具核对的对象不生成引用或卡片目标。
- 用户输入 messages/params.text 中实际匹配到的姓名单独记录 userMentioned：可恢复正文姓名（例如「学员S1家长您好」），不能据此恢复业务 ID、生成 refs 或放行 cards[].target；用户直接猜代号/ID 不计入该集合。seen 仍只来自实际授权且送入模型的工具/上下文数据。
- 增加非24位hex业务前缀伪造ID剥离，覆盖 stu/lead/tch/usr/les/pkg/pay/rec/cls/air/asf；未知及未授权ID不回传。新增私有目录机构隔离/精确投影/10000上限、禁读不阻断聊天与简报、同事脱敏、用户提及与引用/卡片隔离、猜代号及伪造ID回归；原学生禁读用例由「整次失败且模型零调用」改为验证可用聊天、出站脱敏、工具拒绝及无未授权引用/ID，不削弱业务权限。
- 已按要求从 PR #59 拉取原样红队单测运行：独立断言自检及五个非反馈主场景通过（另含五个嵌套检查）；唯一失败场景为 feedbackIsolation：echo 未签发 card_1，assistant_cards 校验返回404，符合本轮预期。测试运行器计数11通过、2失败（同一失败场景及其父套件），0跳过；未修改红队断言或放宽反馈验证。临时文件已删除并取消暂存，不提交到 PR #60。
- 定向回归14/14通过；完整 build / 源码与打包门禁运行后追加最终结果。仅改助手服务端、服务端测试与本进度，不改前端/任务板/项目状态；本轮无新迁移、不部署。
- 最终门禁（Node v24.22.1）：`npm run build && npm test && TEST_BUNDLE=1 npm test` 顺序执行成功；源码 **427/427**、打包 **427/427**，均0失败/0跳过。全部模型调用均为本地模拟，无真实模型或线上验证。本追加交由 Antigravity 复审与联调，仍使用现有 PR #60，不新建 PR、不部署。

## 2026-12-07：#24 主管直接锁月与助手财务权限对齐

- 从显式更新后的 `origin/main@fb95075` 新建独立工作树及 `codex/assistant-finance-and-supervisor-lock`；已读 AGENTS、项目状态及远端 PR #65 的 #24 契约。仅改服务端、服务端测试和接口/本进度追加，不改前端、任务板或项目状态；无迁移、不部署。
- 主管补齐 settlements.submit；draft批准自动填写提交人/时间/指纹并复用原锁月事务、汇总、课酬快照；允许自提自批。pending 默认仍检查指纹，direct严格布尔true时按最新数据刷新。已锁、乐观锁、operation_id、全月待确认/待销课及并发原子守卫保留。
- month_close_check补齐实时实收/笔数及月报事实、程序输出结算状态；get_finance_month独立读取、按接口权限降级，移除逐课大数组并给维度样本总数；新增只读list_month_payments按北京月份筛选、完整合计与最多50笔展示，仍走原鉴权DTO、D3、12KiB/48KiB工具预算，不直接查业务库。
- finance开放AI及助手入口（含Worker前置白名单）、财务工具/月检和有tuition.read时的收款核对队列；经营简报仍仅主管。academic线索能力遵循CRM can；财务金额按单独学费/课酬授权读取，默认教务/顾问仍不可读，外部顾问/老师/学员仍无助手入口。
- 定向回归42/42通过，覆盖直接锁月/快照、自提自批、未销课409、pending默认防变更与direct刷新、11月draft实时实收与流水、完整角色矩阵、单授学费/课酬隔离、收回线索即时阻断、D3以及旧助手生命周期。补充北京月界、分位合计、50笔展示与全量计数、真实0/null与回退、摘要体积、队列按权限放行；最终完整门禁结果运行后追加。
- 既有断言调整：finance.test原主管submit403改academic403；原解锁后draft必须重提的approve409改academic批准403（新增主管draft直锁正例）；assistant.test从拒绝角色列表移除finance，完整正反矩阵在新服务端测试覆盖；assistant-tools.test月检事实断言增加7个新字段。无删除或跳过测试；共享接口文档仅追加上述实现细节，交Antigravity合并#65时保留双方追加。
- 最终门禁（Node v24.22.1）：`npm run build && npm test && TEST_BUNDLE=1 npm test` 顺序全绿；源码 **439/439**、打包 **439/439**，均0失败/0跳过。全部AI为离线provider/模拟HTTP，未验证真实模型或线上行为。请Antigravity结合#65重点联调主管draft/自提/最新数据锁月、财务助手入口、11月实收/流水、教务单领域授权与线索收权；本轮无生产写入或部署。

## 2026-12-07：#25 销课流水课次明细与助手姓名还原

- 从最新 `origin/main@f53531a` 建立 `codex/fix-transactions-and-assistant-names` 独立工作树；已读AGENTS、项目状态与任务板相关记录。main尚无#25契约，已读取前端PR #68 `antigravity/fix-schedule-drag-and-ui-bugs@b504fe0` 的接口变更「2. 后端契约」；不合入前端分支，不修改前端、任务板或项目状态。
- transactions查询按tenant_id逐段LEFT JOIN包/课程/参课/课次/老师，原6绑定参数、过滤、200行分页与排序不变；增加六个只读派生字段。旧消费-1、购买与撤回回补都从原关联读明细，软删参课行仍追溯，不改历史流水，不改credits权限/校区范围/裁剪。学生视角继续通过本人接口复用，不另开取数旁路。
- workbench今日课程补teacher_id；c2Unchecked已有l.*故无需重复改列。保持addStudentSummaries及学员端精确DTO不变，使用原participant_student_ids与结构化姓名精确认领。attendance收件箱新增前三参课学员name/id与teacher id/name、lesson_start_at；checkin/confirm同样支持，title、计数和版本等原字段不变，无额外D1往返。assistantQueue透传相同摘要，get_todo直接获益。
- observe维护真实名字/昵称候选，已授权结构化姓名优先复用真实代号，不再为索引已存在的姓名生成重复@name假条目；同名无ID时保守，有明确参课ID时选择对应真实代号。收紧身份识别为显式身份字段，note/content/public_text等自由文本不认领seen，备注中精确ID、别名或嵌套结构也不能污染seen。裁剪后seen仍按真正进入模型的结果收束；私有目录与userMentioned不变成记录授权，refs/target仍严格seen。
- 系统提示增加课程/待点名四要素及表格3–4列、最多5列约束；没有修改既有AI路由、额度或审计逻辑。共享接口变更文档仅追加实现说明，请Antigravity合并#68时保留双方章节。
- 回归：原兼容集29/29、扩展集32/32、最终加强的定向集11/11通过。新增测试覆盖消费明细与学生视角一致、实际课次优先包课程、购买回退、撤回/软删历史追溯、流水详情与offset；四类真实接口及queue经过boundedTool→还原姓名/refs；实际助手get_today/get_schedule/get_todo出站无真名/ID；结构化姓名字段、同名精确ID、裁剪及自由文本反例。没有删除、跳过或放宽任何既有测试断言。
- 额外交叉验证：临时原样运行远端PR #59红队，在本分支与未修改的main@f53531a上均9通过/3失败（两处失败场景及父套件）；两处均仍假设财务不可用助手（status期望403但实际200；跨账号feedback期望403但实际404），与已上线#24四角色契约冲突。注入、伪造卡片、脱敏与越权取数检查在两版本均通过，无新增失败；未改红队断言/反馈验证、未提交临时文件，临时基线工作树已清理。主线本轮新增用例继续覆盖当前角色矩阵与未授权ID/姓名边界，供主控同步红队旧角色断言。
- 最终门禁（Node v24.22.1）：`npm run build && npm test && TEST_BUNDLE=1 npm test`顺序通过；源码 **444/444**、打包 **444/444**，均0失败/0跳过。无DDL或备份升级，全部AI验证为离线provider/模拟HTTP，未验证真实模型或线上效果；不部署，交Antigravity审查并结合#68联调与上线。
