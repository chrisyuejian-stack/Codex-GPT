# 枫琴教务中心 · Cloudflare 线上部署记录

首次部署：2026-11-20（Claude）。代码版本：`claude/fengqin-internal-crm-dqg2c9` 分支 b1db8a2。

## 资源（账户 a9d8fe2813029e34c9a30534a1d05551）

| 类型 | 名称 | 说明 |
|---|---|---|
| Pages | `fengqin-crm-prod` | 站点，正式地址 https://edu.fantasmearts.com（腾讯云 DNS：`edu` CNAME → `fengqin-crm-prod.pages.dev`）；`pages.dev` 地址因 APP_HOST 限制返回 404 |
| D1 | `fengqin-crm-prod`（f4eaf652-ce6d-4098-909b-0f6563dbfd31，APAC） | 已执行迁移 0001–0037 |
| R2 | `fengqin-media-prod`、`fengqin-backups-prod` | 私有 |
| Worker | `fengqin-backup-prod` | 定时备份，cron `0 19 * * *`、`*/5 * * * *`，无公开地址 |

Pages 生产环境变量：`APP_HOST=edu.fantasmearts.com`（2026-11-20 起）、`AI_FAST_MODEL`、`AI_DEEP_MODEL`、`AI_FAST_DAILY_LIMIT`、`AI_DEEP_DAILY_LIMIT`；
密钥：`FIELD_KEY`、`BACKUP_KEY`、`HMAC_KEY`、`PW_PEPPER`、`SETUP_KEY`（暂未配置 `DEEPSEEK_API_KEY` 时枫琴助手自动降级保留「今天先做」队列；配置 `DEEPSEEK_API_KEY` 后即刻开启 AI 总结与问答）。
备份 Worker 密钥：`FIELD_KEY`、`BACKUP_KEY`、`HMAC_KEY`、`PW_PEPPER`（与 Pages 相同）。密钥值由用户自行保管，不在仓库中。
兼容日期 2026-11-16，与原艺界星途线上一致。

注意：`edu.fantasmearts.com` 已于 2026-11-20 从旧站点 Pages `fantasme-academic` 解绑并绑定到本项目；`edu.yijiexingtu.com` 属于艺界星途站点，不要占用。

## 更新站点

```sh
npm run build
node deployment/cloudflare/make-bundle.mjs dist /tmp/fq-bundle
```

`make-bundle.mjs` 把 `dist/` 的静态文件（tenant.html、tenant.js、tenant.css）内嵌进 `_worker.js`，用内存 `ASSETS` 代替 Pages 静态资源。
原因：Claude 的云端会话经代理访问 api.cloudflare.com 时，认证头会被统一替换成 API 令牌，而 Pages 静态资源上传接口只接受临时 JWT。
在普通电脑上也可以直接用 `npx wrangler pages deploy dist --project-name fengqin-crm-prod --branch main`，两种方式效果相同。

单文件上传（只需 API 令牌）：

```sh
curl -X POST "https://api.cloudflare.com/client/v4/accounts/<账户ID>/pages/projects/fengqin-crm-prod/deployments" \
  -H "Authorization: Bearer <令牌>" \
  --form-string "manifest={}" --form-string "branch=main" \
  -F "_worker.js=@/tmp/fq-bundle/_worker.js;type=application/javascript+module" \
  -F "_routes.json=@/tmp/fq-bundle/_routes.json;type=application/json"
```

新迁移：`npx wrangler d1 execute fengqin-crm-prod --remote --file migrations/00xx_*.sql`（先在站点停用期或低峰执行，再部署代码）。

## 更新备份 Worker

```sh
npm run build
npx wrangler deploy --config deployment/cloudflare/backup-wrangler.toml
```

## 部署记录

D1 没有 `d1_migrations` 表，迁移是逐个文件手动或由部署脚本幂等执行的；新增迁移后在下表及 `docs/fengqin/迁移编号.md` 登记（当前生产已执行至 `0037`）。

| 时间（UTC） | 代码 | 内容 |
|---|---|---|
| 2026-11-20 07:58 | b1db8a2 | 首次部署，迁移 0001–0031 |
| 2026-11-20 08:20 | d4938f6 | 修复账号页席位上限报错 |
| 2026-11-20 11:02 | d82b8b0 | 合入 main（PR #7：备份行数/大小、单条待办操作）；线上执行迁移 0032；同时重新部署备份 Worker。执行 0032 前的 D1 书签：`0000002a-00000000-00005129-b75c43ccc381025bb320986e102e9f3e` |
| 2026-11-20 11:46 | e9dd0bc | 手机端提速（字体/登录图延迟加载、老师学员首屏预取） |
| 2026-11-20 11:50 | e9dd0bc | 自定义域名切到 `edu.fantasmearts.com`，APP_HOST 同步修改并重新部署 |
| 2026-11-20 13:47 | 新提交 | 新增自定义域 `origin.fantasmearts.com`（DNSPod CNAME → pages.dev，供 EdgeOne 回源，始终不改）；设置 `ORIGIN_HOST=origin.fantasmearts.com`；Smart Placement 已开启 |
| 2026-11-22 13:2x | 本提交 | **第三期上线**：学员/课表/线索/老师/设置重做、线索回访、学员手机尾号搜索、机构信息编辑。生产 D1 执行迁移 0033（Time Travel 回滚书签 `000002a0-00000000-0000512b-199329542096b945854722f0de15e299`，表数 83→84）；重新部署 Pages 与备份 Worker（版本 `739eabbe`，备份版本 32→33，首次定时运行成功）。注意：0032 及更早生成的全量备份不能再恢复，须上线后导出一次新的全量备份（主管在「设置 › 数据备份」操作） |
| 2026-11-23 06:21 | fe731ef | Antigravity 临时授权上线（含 PR #22–#29：设置三区、设计稿差距、E2E、登录页背景、课程形式合并 0034、排课总时长 0035）。临时库 `fengqin-parity-tmp` 全量演练与 6 触发器验证通过后删除（见 `docs/qa/迁移演练_2026-11-23.md`）。生产 D1 迁移前书签：`0000036b-00000000-0000512c-6da72a156445b4be267602dabdd2b602`；依次执行 `0034`（2.63ms）与 `0035`（17.22ms，回填 29 课程 + 5 模板）；同步部署备份 Worker `fengqin-backup-prod`（Version `a8fd6b17-ad15-459c-adda-3bf129b109a4`）与 Pages `fengqin-crm-prod`（Deployment `a62bb759`，环境变量与绑定未改动）。上线核对：`/api/setup` `{"initialized":true}`、`/login` 资源版本与 `dist/tenant.html` 一致、4 个受保护接口未登录均 401。 |
| 2026-11-23 08:05 | 5b251da | PR #32 P0 热更新：`fq-settings.css:849` 补齐未闭合 `@media (max-width: 760px)` 右花括号并新增全仓库 CSS 花括号配平测试；Pages `fengqin-crm-prod`（Deployment `054f38a2`）恢复登录页与主页卡片样式。 |
| 2026-11-23 09:00 | 1d29e4a | PR #33 任务 #14 上线：`UI.datePicker` 支持键盘多格式手动输入与日历「上/下个月」防失焦翻月、年月快选面板；Pages `fengqin-crm-prod`（Deployment `ea427c1f`）。 |
| 2026-11-24 07:40 | fee425a | PR #34/#35/#36（#12 平板溢出清零与菜单视口夹紧、#11 全站按钮交互反馈、#4 死代码第 5 批、`#15` 可用性回归）合入 `main` 后更新 Pages `fengqin-crm-prod`（Deployment `2af262cb`）；只读核对线上 `/login` 资源 `tenant.css?v=8468806870ad`、`tenant.js?v=535dc52e35e9` SHA-256 与本地构建一致、桌面/手机零报错零溢出、`/api/setup` 正常、`/api/tools/leads` 返回 401。 |
| 2026-11-24 12:52 | 25194ee | PR #37–#43（`#5` 后端清理批次 1、#14 日期 E2E 修复、财务「确认收入来源明细」前后端与 `read-batch` 联动及双表导出、后端补审与尾号搜索 422/503 加固）合入 `main` 后部署，无新迁移（保持 0035）：更新备份 Worker `fengqin-backup-prod`（Version `d42a0b99-90ff-41c3-9b13-581efbac0c99`）与 Pages `fengqin-crm-prod`（Deployment `75074c20`，环境变量与绑定未改动）。上线只读核对：`/api/setup` 返回 `{"initialized":true}`；`/login` 静态资源 `tenant.css?v=283bc3ac3867`、`tenant.js?v=928a7b46c157` SHA-256 与本地 `dist/` 完全一致；5 个受保护接口（含新接口 `/api/c3/report/earned`）未登录均返回 401；已下线接口 `/api/public/theme.css`、`/api/workbench`、`/api/renewals` 返回 404；桌面 `1440×900` 与手机 `390×844` 零报错零溢出。 |
| 2026-12-02 07:01 | 96004e4 | Antigravity 临时授权上线（含 PR #46、PR #47：#18 顾问端学生视角控制与预览、#19 外部顾问角色限定杭州校区及教师授课校区标签、`FULL_BACKUP_VERSION` 35→36、0036 迁移）。临时库 `fengqin-parity-tmp`（`bda0a9e1-241b-4d79-b6f4-61497303fc4e`）基线对齐与 `0036` 演练核对通过后已删除（见 `docs/qa/迁移演练_2026-12-02.md`）。生产 D1 迁移前 Time Travel 书签：`00000db4-00000000-00005135-a11ff951cb69faab317045a6fdaf2d53`；执行 `0036`（34.84ms，三列就位、既有行数 `students=2/users=5/teachers=7/lessons=29` 无异常）；同步部署备份 Worker `fengqin-backup-prod`（Version `5f1d5ed1-413d-4c0b-b620-900f5e6ce6e3`）与 Pages `fengqin-crm-prod`（Deployment `376f2bf7`，环境变量与绑定未改动）。上线核对：`/api/setup` `{"initialized":true}`；`/login` 资源 `tenant.css?v=33868131cc21`、`tenant.js?v=4bab9947a4e1` SHA-256 与本地 `dist/` 一致；6 个受保护接口（含 `/api/c3/students/s1/student-view`）未登录均 401；桌面/手机 `/login` 无 `pageerror` 无横向溢出。 |
| 2026-12-02 09:07 | 984e83d | PR #48（上线台账）与 PR #49（学生视角整体页面重做 + 1280×800 电脑/390×844 手机真实比例及课表/我的菜单完整度对齐）合入 `main` 后更新 Pages `fengqin-crm-prod`（Deployment `14d395d4`，环境变量与绑定未改动，D1 保持 0036）。只读核对：`/api/setup` `{"initialized":true}`；`/login` 资源 `tenant.css?v=9714a1260963`、`tenant.js?v=4d73c79c20b2` SHA-256 与本地 `dist/` 完全一致；5 个受保护接口（含 `/api/c3/students/s1/student-view`）未登录均 401；GraphQL 核对备份 Worker `fengqin-backup-prod`（`5f1d5ed1`）`08:45Z`–`09:05Z` 连续 5 次 cron 均 `status: success, errors: 0`。 |
| 2026-12-04 14:53 | 44e347b | PR #51–#55（多角色异步协同底座、#21 主线尾巴清理、`#22` 全站一/二级页面与各级抽屉联合审阅与统一美化改造、GitHub Actions 自动部署工作流）合入 `main` 后通过 Actions Run `47358783407` 自动部署 Pages `fengqin-crm-prod`（Deployment `ba1e8856-6ebf-409f-b2ac-8644a083a9d6`，环境变量与绑定未改动，D1 保持 0036）。上线自动核对：`/api/setup` 返回 `{"initialized":true}`；`/login` 静态资源 `tenant.css?v=f905ba0752cb`、`tenant.js?v=1471fde9a78b` 与构建 `dist/tenant.html` 完全一致；5 个受保护接口（`/api/tools/leads`、`/api/c2/students`、`/api/teacher/today`、`/api/settings/institution`、`/api/c3/report/earned`）未登录均返回 401。 |
| 2026-12-06 15:12 | ea3a533 | **#23「枫琴助手（AI 助手）P1」上线**（PR #57–#63：五条 `/api/assistant/*` 接口、工具注册表与只读 `read-batch` 扩展、D3 全机构代号脱敏与 `seen` 授权边界、悬浮胶囊/手机顶栏面板与线索回访抽屉预填、`FULL_BACKUP_VERSION` 36→37、`0037` 迁移）。通过 Actions Run `47665284510` 执行：临时库 `fengqin-parity-tmp`（`f59f6dba-c897-4f55-b5e2-2e6a1ccb49b7`）全量基线对齐与 `0037` 约束演练通过后自动销毁（见 `docs/qa/迁移演练_2026-12-06.md`）；记录生产 D1 迁移前 Time Travel 书签 `000012b0-00000000-00005139-6c1b54fcb5452609761b74a450797648`；执行生产 `0037`（15.45ms，表数 `84→85`、触发器 `70`、既有行数 `students=2/users=5/teachers=7/lessons=29/leads=1` 零变化）；紧接更新备份 Worker `fengqin-backup-prod`（Version `93083861-036d-44c3-8e13-f70f587078ae`）与 Pages `fengqin-crm-prod`（Deployment `02d11010-73e2-41e8-8789-49d4f358aaba`，环境变量与绑定未改动）。线上核对：`/api/setup` `{"initialized":true}`；`test:remote:public` 桌面+手机零报错零溢出，静态资源 `tenant.css?v=0c64e7930f37`、`tenant.js?v=8cccc1521999` SHA-256 与本地 `dist/` 字节级一致；7 个受保护接口（含 `/api/assistant/status`、`/api/assistant/queue`）未登录均返回 401。 |
| 2026-12-07 02:19 | 4d90985 | **#24 线上实测三项反馈修复上线**（PR #65、#66：财务月报趋势图月份字号修复、主管补齐 `settlements.submit` 与 `draft`/`direct` 一键批准锁月、枫琴助手未锁月实时收款/流水读取及主管/财务/教务/顾问四角色权限对齐，无新迁移，D1 保持 `0037`）。通过 Actions Run `47734733268` 更新备份 Worker `fengqin-backup-prod`（Version `9e503d18-5976-4146-808b-22f419f20c95`）与 Pages `fengqin-crm-prod`（Deployment `5ce0720e-a902-4d49-b0eb-1c23b1e1d914`，环境变量与绑定未改动）。线上只读核对：`/api/setup` `{"initialized":true}`；`test:remote:public` 桌面+手机零报错零溢出，静态资源 `tenant.css?v=4849e22fb74e`、`tenant.js?v=7cabd3849567` SHA-256 与本地 `dist/` 完全一致；7 个受保护接口未登录均返回 401。 |
| 2026-12-07 11:39 | 8d4ae10 | **#25 线上实测五项 Bug 全栈修复上线**（PR #68、#69：课表卡片直接拖动跟手与防误触排课、销课流水派生课程/课次时间/授课老师回溯修复历史 `-1` 流水、枫琴助手 D3 结构化姓名保留与表格 `min-width: 0` 免横滑、周课表顶栏防挤压分页标签、学生视角移动端 `1%` 无白边缩放与样式作用域隔离，无新迁移，D1 保持 `0037`）。通过 Actions Run `47812134907` 更新备份 Worker `fengqin-backup-prod`（Version `0aa5ecaa-3477-4b7b-8c8b-6416b9737a71`）与 Pages `fengqin-crm-prod`（Deployment `c4c545b5-6aed-4f0c-984f-0fa313449cee`，环境变量与绑定未改动）。线上只读核对：`/api/setup` `{"initialized":true}`；`test:remote:public` 桌面+手机零报错零溢出，静态资源 `tenant.css?v=51cee834bee1`、`tenant.js?v=dd4dc5571707`（SW `db4a5e05f649`）与本地构建一致；7 个受保护接口（含 `/api/credits/transactions`、`/api/todo/inbox`、`/api/assistant/status`、`/api/assistant/queue`）未登录均返回 401。 |
