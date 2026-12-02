import { test, expect } from "@playwright/test";
import { createHarness, topSheet, waitAppReady, assertNoOverflow } from "./helpers.mjs";

const MOCK_STUDENT_VIEW = {
  student: { id: "stu_1", name: "林思语", nickname: "", status: "active" },
  version: 2,
  view_options: { schedule: null, comments: null, balance: null, payments: null },
  org_defaults: { schedule: true, comments: true, balance: true, payments: false },
  effective_view: { schedule: true, comments: true, balance: true, payments: false },
  preview: {
    next_lesson: {
      id: "les_next",
      course_name: "钢琴一对一",
      teacher_name: "陈韵",
      start_at: "2099-05-01T14:00:00+08:00",
      duration: 60,
      location_name: "杭州校区 201",
      mode: "offline",
    },
    schedule: [
      {
        id: "les_next",
        course_name: "钢琴一对一",
        teacher_name: "陈韵",
        start_at: "2099-05-01T14:00:00+08:00",
        duration: 60,
        location_name: "杭州校区 201",
        mode: "offline",
        status: "planned",
      },
    ],
    comments: [
      {
        id: "cmt_1",
        lesson_id: "les_prev",
        at: "2026-11-12T15:00:00+08:00",
        course_name: "钢琴一对一",
        teacher_name: "陈韵",
        own_attendance: "attended",
        public_comment: "手指站立稳定很多，下周练习巴赫二部创意曲。",
      },
    ],
    packages: [
      {
        id: "pkg_1",
        course_name: "钢琴 20 课时包",
        units_total: 20,
        balance: 14,
        status: "active",
        valid_to: "2027-06-30",
      },
    ],
    package_transactions: [
      { id: "tx_1", date: "2026-11-12", type: "consume", delta: -1, note: "上课扣课" },
    ],
    payments: [
      { id: "pay_1", paid_at: "2026-10-01", amount: 6800, method: "微信", note: "秋季续费" },
    ],
  },
};

test.describe("#18 顾问端学生视角与 #19 外部顾问（杭州校区限定）前端回归", () => {
  test("@smoke #18 顾问端学生视角整体页面、电脑/手机真实比例预览与实时隔离", async ({ browser, request }, info) => {
    const h = await createHarness(browser, request, info, ["supervisor", "student"]);
    try {
      const page = await h.openApp("supervisor", "#students");
      if (info.project.use.isMobile) {
        const firstStudent = page.locator(".fq-st-row").first();
        await expect(firstStudent).toBeVisible();
        await firstStudent.click();
        await expect(page.locator(".fq-st-detail")).toBeVisible();
      }

      let savedBody = null;
      await page.route("**/api/c3/students/*/student-view", async (route) => {
        if (route.request().method() === "GET") {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(MOCK_STUDENT_VIEW),
          });
          return;
        }
        if (route.request().method() === "PUT") {
          savedBody = JSON.parse(route.request().postData() || "{}");
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              version: 3,
              view_options: savedBody.view_options,
              org_defaults: MOCK_STUDENT_VIEW.org_defaults,
              effective_view: {
                schedule: savedBody.view_options.schedule ?? true,
                comments: savedBody.view_options.comments ?? true,
                balance: savedBody.view_options.balance ?? true,
                payments: savedBody.view_options.payments ?? false,
              },
            }),
          });
          return;
        }
        await route.continue();
      });

      if (info.project.use.isMobile) {
        await page.locator('.fq-st-back button[aria-label="更多操作"]').click();
        await page.locator('button:has-text("学生视角")').first().click();
      } else {
        const svBtn = page.locator(".fq-st-ops button:has-text('学生视角')").first();
        await expect(svBtn).toBeVisible();
        await svBtn.click();
      }

      // 整体页面工作区（不使用半页抽屉），URL 进入 *-student-view
      await expect(page.locator("dialog.fq-st-sv-drawer")).toHaveCount(0);
      const svPage = page.locator(".fq-st-sv-page");
      await expect(svPage).toBeVisible();
      await expect(svPage).toContainText("学生视角");
      expect(page.url()).toContain("-student-view");
      await assertNoOverflow(page, "学生视角整体页面");

      // 1. 电脑端预览：16:10 比例、含留学申请(即将开放)与真实课表周视图
      const devGroup = svPage.locator('[role="group"][aria-label="预览设备"]');
      await devGroup.getByRole("button", { name: "电脑端" }).click();
      const deskStage = svPage.locator(".fq-st-scale-stage.is-desk");
      await expect(deskStage).toBeVisible();
      await expect(svPage.locator(".fq-student.fq-st-preview.is-desk")).toContainText("Next lesson");
      await expect(svPage.locator(".fq-student.fq-st-preview.is-desk .fq-st-side")).toContainText("留学申请");
      await expect(svPage.locator(".fq-student.fq-st-preview.is-desk .fq-st-side")).toContainText("即将开放");
      const deskRatio = await deskStage.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.width / r.height;
      });
      expect(deskRatio).toBeGreaterThan(1.52);
      expect(deskRatio).toBeLessThan(1.68);
      await svPage.locator('.fq-student.fq-st-preview.is-desk .fq-st-side [data-key="schedule"]').click();
      await expect(svPage.locator(".fq-student.fq-st-preview.is-desk .v-m-weeknav")).toBeVisible();
      await svPage.locator('.fq-student.fq-st-preview.is-desk .fq-st-side [data-key="home"]').click();

      // 2. 手机端预览：390×844 真实比例、首页 header 叠层 data-view="home"、底部导航钉底与「我的」完整菜单
      await devGroup.getByRole("button", { name: "手机端" }).click();
      const phoneStage = svPage.locator(".fq-st-scale-stage.is-phone");
      await expect(phoneStage).toBeVisible();
      const phoneBox = svPage.locator(".fq-student.fq-st-preview.is-phone");
      await expect(phoneBox).toHaveAttribute("data-view", "home");
      const phoneMetrics = await phoneStage.evaluate((stageEl) => {
        const sr = stageEl.getBoundingClientRect();
        const box = stageEl.querySelector(".fq-student.fq-st-preview.is-phone");
        const body = box.querySelector(".fq-st-body");
        const tabs = box.querySelector(".fq-st-tabs");
        const br = box.getBoundingClientRect();
        const tr = tabs.getBoundingClientRect();
        return {
          aspect: sr.width / sr.height,
          marginTop: parseFloat(getComputedStyle(body).marginTop),
          tabsBottomGap: Math.abs(br.bottom - tr.bottom),
        };
      });
      expect(phoneMetrics.aspect).toBeGreaterThan(0.43);
      expect(phoneMetrics.aspect).toBeLessThan(0.49);
      expect(phoneMetrics.marginTop).toBeLessThan(0);
      expect(phoneMetrics.tabsBottomGap).toBeLessThan(3);

      await phoneBox.locator('.fq-st-tabs [data-key="my"]').click();
      await expect(phoneBox).toContainText("修改密码");
      await expect(phoneBox).toContainText("登录设备");
      await expect(phoneBox).toContainText("退出登录");
      await phoneBox.locator('.fq-st-tabs [data-key="schedule"]').click();
      await expect(phoneBox.locator(".v-m-weeknav")).toBeVisible();
      await phoneBox.locator('.fq-st-tabs [data-key="home"]').click();

      // 3. 开关联动：隐藏「我的课表」-> 立即移除 Next lesson；开启「缴费记录」并保存后返回学员页
      const schedGroup = svPage.locator('[role="group"][aria-label="我的课表"]');
      await schedGroup.getByRole("button", { name: "隐藏" }).click();
      await expect(svPage.locator(".fq-student.fq-st-preview")).not.toContainText("Next lesson");

      const payGroup = svPage.locator('[role="group"][aria-label="缴费记录"]');
      await payGroup.getByRole("button", { name: "显示" }).click();

      await svPage.getByRole("button", { name: "保存设置" }).click();
      await expect.poll(() => savedBody?.view_options).toEqual({
        schedule: false,
        comments: null,
        balance: null,
        payments: true,
      });
      await svPage.getByRole("button", { name: "← 返回学员" }).click();
      await expect(page.locator(".fq-st-detail")).toBeVisible();

      // 验证学员端真正读取 me.student_view 并隐藏对应区块
      const stuPage = await h.openApp("student");
      const mePayload = await stuPage.evaluate(async () => (await fetch("/api/me")).json());
      await stuPage.route("**/api/me", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...mePayload,
            student_view: { schedule: false, comments: true, balance: false, payments: false },
          }),
        });
      });
      await stuPage.reload({ waitUntil: "domcontentloaded" });
      await waitAppReady(stuPage);
      await expect(stuPage.locator(".fq-student")).toBeVisible();
      await expect(stuPage.locator(".fq-student")).not.toContainText("Next lesson");
      await expect(stuPage.locator('.fq-student [data-key="schedule"]')).toHaveCount(0);
      await expect(stuPage.locator('.fq-student [data-key="credits"]')).toHaveCount(0);
      await expect(stuPage.locator('.fq-student [data-key="comments"]')).toBeVisible();

      await h.healthy();
    } finally {
      await h.close();
    }
  });

  test("@smoke #19 教师授课校区多选标签、外部顾问建号与校区限定防越权UI", async ({ browser, request }, info) => {
    const h = await createHarness(browser, request, info, ["supervisor"]);
    try {
      // 1. 教师多选校区/线上标签保存
      const page = await h.openApp("supervisor", "#settings-teachers");
      if (info.project.use.isMobile) {
        await page.locator(".fq-tp-lrow").first().click();
        await expect(page.locator(".fq-tp-detail")).toBeVisible();
      }
      await page.route("**/api/data/locations*", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            items: [
              { id: "loc_hz", name: "杭州201", campus: "杭州校区", status: "active" },
              { id: "loc_hq", name: "总部101", campus: "总部校区", status: "active" },
            ],
          }),
        });
      });
      let savedTeacherBody = null;
      await page.route("**/api/data/teachers/*", async (route) => {
        if (route.request().method() === "PATCH") {
          savedTeacherBody = JSON.parse(route.request().postData() || "{}");
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ record: { id: "tch_1", ...savedTeacherBody, version: 2 } }),
          });
          return;
        }
        await route.continue();
      });

      const editTeacherBtn = page.getByRole("button", { name: "编辑资料" }).first();
      if (await editTeacherBtn.isVisible().catch(() => false)) {
        await editTeacherBtn.click();
        const tSheet = topSheet(page);
        await expect(tSheet).toContainText("授课校区 / 线上");
        const hzChip = tSheet.locator("button.fq-tp-chip", { hasText: "杭州校区" }).first();
        const onlineChip = tSheet.locator("button.fq-tp-chip", { hasText: "线上" }).first();
        await hzChip.click();
        await onlineChip.click();
        await Promise.all([
          page.waitForResponse((r) => r.url().includes("/api/data/teachers/") && r.request().method() === "PATCH"),
          tSheet.getByRole("button", { name: "保存老师" }).click(),
        ]);
        await expect(tSheet).toBeHidden();
        expect(savedTeacherBody?.campuses).toEqual(expect.arrayContaining(["杭州校区", "线上"]));
      }

      // 2. 新建员工账号：外部顾问互斥 + 限定校区选择
      await page.evaluate(() => { location.hash = "#settings-accounts"; });
      await waitAppReady(page);
      let createdAccountBody = null;
      await page.route("**/api/accounts", async (route) => {
        if (route.request().method() === "POST") {
          createdAccountBody = JSON.parse(route.request().postData() || "{}");
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({ account: { id: "usr_ext", ...createdAccountBody }, temp_password: "TempPass123!" }),
          });
          return;
        }
        await route.continue();
      });
      await page.getByRole("button", { name: /新建员工账号/ }).click();
      const aSheet = topSheet(page);
      await aSheet.locator('input[name="name"]').fill("杭州顾问小王");
      await aSheet.locator('input[name="phone"]').fill("13900001122");
      await aSheet.locator('input[name="role_external_consultant"]').check();
      await expect(aSheet.locator('input[name="role_academic"]')).not.toBeChecked();
      await expect(aSheet.locator('select[name="scope_campus_pick"]')).toBeVisible();
      await aSheet.locator('select[name="scope_campus_pick"]').selectOption("杭州校区");
      await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname === "/api/accounts" && r.request().method() === "POST"),
        aSheet.getByRole("button", { name: "创建账号" }).click(),
      ]);
      expect(createdAccountBody?.roles).toEqual(["external_consultant"]);
      expect(createdAccountBody?.scope_campus).toBe("杭州校区");
      await page.keyboard.press("Escape").catch(() => {});

      // 3. 外部顾问视角：导航裁剪、他校区只读、已销课禁止撤回
      const baseMe = await page.evaluate(async () => (await fetch("/api/me")).json());
      const nowDay = new Date(h.manifest.now).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
      const extLessons = [
        {
          id: "les_hq_ro",
          course_type_id: "ct_1",
          course_name: "总部声乐课",
          teacher_id: "t_1",
          teacher_name: "李老师",
          location_id: "loc_hq",
          location_name: "总部101",
          mode: "offline",
          start_at: `${nowDay}T10:00:00+08:00`,
          duration: 60,
          units: 1,
          status: "planned",
          campus_editable: false,
          participants_summary: { count: 1, names: ["林思语"] },
        },
        {
          id: "les_hz_plan",
          course_type_id: "ct_1",
          course_name: "杭州线上陪练课",
          teacher_id: "t_1",
          teacher_name: "李老师",
          location_id: null,
          location_name: "",
          mode: "online",
          start_at: `${nowDay}T16:00:00+08:00`,
          duration: 45,
          units: 1,
          status: "planned",
          campus_editable: true,
          participants_summary: { count: 1, names: ["林思语"] },
        },
        {
          id: "les_hz_done",
          course_type_id: "ct_1",
          course_name: "杭州钢琴课",
          teacher_id: "t_1",
          teacher_name: "李老师",
          location_id: "loc_hz",
          location_name: "杭州201",
          mode: "offline",
          start_at: `${nowDay}T14:00:00+08:00`,
          duration: 60,
          units: 1,
          status: "completed",
          campus_editable: true,
          participants_summary: { count: 1, names: ["林思语"] },
        },
      ];
      await page.route("**/api/me", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...baseMe,
            user: { ...baseMe.user, name: "杭州顾问", roles: ["external_consultant"], scope_campus: "杭州校区" },
            capabilities: {
              schedule: { read: true },
              lessons: { read: true, create: true, update: true, delete: true },
              attendance: { read: true, create: false, update: true, delete: true, confirm: false },
              students: { read: true, create: false, update: false, delete: false },
              comments: { read: true, create: true, update: true, correct: true },
              teachers: { read: true },
            },
          }),
        });
      });
      await page.route("**/api/schedule*", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ items: extLessons, next_offset: null }),
        });
      });
      await page.route("**/api/read-batch", async (route) => {
        const reqBody = JSON.parse(route.request().postData() || "{}");
        const paths = reqBody.paths || reqBody.requests || [];
        const results = paths.map((raw) => {
          const p = String(raw?.path || raw || "");
          if (p.startsWith("schedule")) return { status: 200, body: { items: extLessons, next_offset: null } };
          if (p.startsWith("data/locations")) return { status: 200, body: { items: [{ id: "loc_hz", name: "杭州201", campus: "杭州校区", status: "active" }] } };
          if (p.startsWith("data/teachers") || p.startsWith("c3/teachers")) {
            return { status: 200, body: { items: [{ id: "t_1", name: "李老师", status: "active", campuses: ["杭州校区", "线上"] }] } };
          }
          if (p === "c2/students/counts") {
            return { status: 200, body: { active: 1, paused: 0, archived: 0 } };
          }
          if (p.startsWith("c2/students/stu_1/history") || p.startsWith("c2/students/stu_1/blocks")) {
            return { status: 200, body: { items: [] } };
          }
          if (p.startsWith("c2/students/stu_1")) {
            return {
              status: 200,
              body: {
                record: { id: "stu_1", name: "林思语", status: "active", parent_name: "林妈妈", parent_phone: "13800138000", phone: "13800138001" },
                facts: {},
                recent: [],
                renewal_groups: [],
              },
            };
          }
          if (p.startsWith("data/students/stu_1")) {
            return {
              status: 200,
              body: {
                record: { id: "stu_1", name: "林思语", status: "active", parent_name: "林妈妈", parent_phone: "13800138000", phone: "13800138001", version: 1 },
              },
            };
          }
          if (p.startsWith("c2/students") || p.startsWith("data/students")) {
            return {
              status: 200,
              body: {
                items: [{ id: "stu_1", name: "林思语", status: "active", parent_phone: "13800138000", phone: "13800138001" }],
                total: 1,
                next_offset: null,
              },
            };
          }
          if (p.startsWith("data/course_types")) return { status: 200, body: { items: [{ id: "ct_1", name: "钢琴课", duration_min: 60 }] } };
          return { status: 200, body: { items: [] } };
        });
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results }) });
      });
      await page.route("**/api/data/lessons/les_hq_ro", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            record: {
              id: "les_hq_ro",
              course_name: "总部声乐课",
              teacher_name: "李老师",
              location_name: "总部101",
              start_at: `${nowDay}T10:00:00+08:00`,
              duration: 60,
              units: 1,
              status: "planned",
              campus_editable: false,
              version: 1,
              participants: [{ id: "lp_1", student_id: "stu_1", name: "林思语", attendance: "planned" }],
            },
          }),
        });
      });
      await page.route("**/api/data/lessons/les_hz_plan", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            record: {
              id: "les_hz_plan",
              course_type_id: "ct_1",
              course_name: "杭州线上陪练课",
              teacher_name: "李老师",
              location_id: null,
              location_name: "",
              mode: "online",
              start_at: `${nowDay}T16:00:00+08:00`,
              duration: 45,
              units: 1,
              status: "planned",
              campus_editable: true,
              version: 1,
              participants: [{ id: "lp_3", student_id: "stu_1", name: "林思语", attendance: "planned" }],
            },
          }),
        });
      });
      await page.route("**/api/data/lessons/les_hz_done", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            record: {
              id: "les_hz_done",
              course_name: "杭州钢琴课",
              teacher_name: "李老师",
              location_name: "杭州201",
              start_at: `${nowDay}T14:00:00+08:00`,
              duration: 60,
              units: 1,
              status: "completed",
              campus_editable: true,
              version: 2,
              participants: [{ id: "lp_2", student_id: "stu_1", name: "林思语", attendance: "attended", deducted: 1 }],
            },
          }),
        });
      });
      await page.route("**/api/lessons/*/review", async (route) => {
        const url = route.request().url();
        const isPlan = url.includes("les_hz_plan");
        const isRo = url.includes("les_hq_ro");
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            campus_editable: !isRo,
            can_take_attendance: !isRo,
            can_review: false,
            submission: null,
            published: [],
            participants: isPlan
              ? [
                  {
                    id: "lp_3",
                    student_id: "stu_1",
                    name: "林思语",
                    packages: [{ id: "pkg_hz", course_type_id: "ct_1", course_name: "杭州钢琴包", remaining_units: 8, valid_to: "2027-06-30" }],
                  },
                ]
              : [],
          }),
        });
      });

      await page.evaluate(() => { location.hash = ""; });
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitAppReady(page);
      await expect(page.locator(".v-content")).toHaveAttribute("data-route", "schedule-week");
      await expect(page.locator('[data-group="today"]')).toHaveCount(0);
      await expect(page.locator('[data-group="todo"]')).toHaveCount(0);
      await expect(page.locator('[data-group="finance"]')).toHaveCount(0);
      await expect(page.locator('[data-group="settings"]')).toHaveCount(0);
      await expect(page.locator('[data-tab-key="schedule-fixed"]')).toHaveCount(0);

      // 点开他校区只读课程：确认不可销课、不可改时间、显示只读说明
      const roLesson = page.locator(info.project.use.isMobile ? '.fq-lc:has-text("总部声乐课")' : '[data-lesson="les_hq_ro"]').first();
      await expect(roLesson).toBeVisible();
      await expect(roLesson).toContainText("他校区·只读");
      await (info.project.use.isMobile ? roLesson.locator(".fq-lc-who") : roLesson).click();
      const roDrawer = topSheet(page);
      await expect(roDrawer).toContainText("他校区 · 只读");
      await expect(roDrawer.getByRole("button", { name: "确认销课" })).toHaveCount(0);
      await expect(roDrawer.getByRole("button", { name: "改时间" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(roDrawer).toBeHidden();

      // 点开杭州可编辑线上课：按 review.participants[].packages 展示剩余课时与确认销课按钮，不发 403 preview 请求
      const planLesson = page.locator(info.project.use.isMobile ? '.fq-lc:has-text("杭州线上陪练课")' : '[data-lesson="les_hz_plan"]').first();
      await (info.project.use.isMobile ? planLesson.locator(".fq-lc-who") : planLesson).click();
      const planDrawer = topSheet(page);
      await expect(planDrawer).toContainText("林思语");
      await expect(planDrawer).toContainText("课时余 8");
      await expect(planDrawer.getByRole("button", { name: "确认销课" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(planDrawer).toBeHidden();

      // 点开杭州已销课课程：确认隐藏「撤销销课」并提示联系总部
      const doneLesson = page.locator(info.project.use.isMobile ? '.fq-lc:has-text("杭州钢琴课")' : '[data-lesson="les_hz_done"]').first();
      await (info.project.use.isMobile ? doneLesson.locator(".fq-lc-who") : doneLesson).click();
      const doneDrawer = topSheet(page);
      await expect(doneDrawer).toContainText("外部顾问不可撤销");
      await expect(doneDrawer.getByRole("button", { name: "撤销销课" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(doneDrawer).toBeHidden();

      // 进入学员页：确认明文手机号展示且无收费/课时包/学生视角入口
      await page.route("**/api/students/stu_1/fixed-rules*", async (route) => {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
      });
      await page.route("**/api/data/students/stu_1*", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            record: { id: "stu_1", name: "林思语", status: "active", parent_name: "林妈妈", parent_phone: "13800138000", phone: "13800138001", version: 1 },
          }),
        });
      });
      await page.route("**/api/c2/students/stu_1*", async (route) => {
        const url = route.request().url();
        if (url.includes("/blocks")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
        if (url.includes("/history")) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            record: { id: "stu_1", name: "林思语", status: "active", parent_name: "林妈妈", parent_phone: "13800138000", phone: "13800138001" },
            facts: {},
            recent: [],
            renewal_groups: [],
          }),
        });
      });
      await page.evaluate(() => { location.hash = "#students"; });
      await waitAppReady(page);
      if (info.project.use.isMobile) {
        await page.locator(".fq-st-row").first().click();
      }
      const detail = page.locator(".fq-st-detail");
      await expect(detail).toBeVisible();
      await expect(detail).toContainText("13800138000");
      await expect(detail).toContainText("13800138001");
      await expect(detail).not.toContainText("收费方式");
      await expect(detail.getByRole("button", { name: "学生视角" })).toHaveCount(0);
      await expect(detail.getByRole("button", { name: /课时包/ })).toHaveCount(0);

      await h.healthy();
    } finally {
      await h.close();
    }
  });
});
