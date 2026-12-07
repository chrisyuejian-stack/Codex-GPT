import { test, expect } from "@playwright/test";
import { createHarness, gotoHash, assertNoOverflow } from "./helpers.mjs";

function sseBody(events) {
  return events.map(([ev, data]) => `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`).join("");
}

test.describe("#25 课表拖动跟手、销课流水课程名、助手表格自适应、课表顶栏与学生视角移动端 UI 回归", () => {
  test("@smoke 课表拖动跟手 + 顶栏标签不挤压 + 销课流水含课程名 + 助手表格无横向滚动 + 学生视角移动端无白边串染", async ({ browser, request }, info) => {
    const isMobile = !!info.project.use.isMobile;
    const h = await createHarness(browser, request, info, ["supervisor", "student"]);
    try {
      const supPage = h.actors.supervisor.page;
      const xuStudentId = h.manifest.students.xu;
      await supPage.route("**/api/assistant/status", async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            enabled: true,
            configured: true,
            model: { fast: "deepseek-chat", deep: "deepseek-reasoner" },
            quota: { fast: { used: 0, limit: 80 }, deep: { used: 0, limit: 50 } },
            actions: ["my_brief", "business_brief", "month_close_check", "lead_triage", "followup_from_chat"],
            forms: ["lead_followup"],
          }),
        });
      });

      const page = await h.openApp("supervisor", "#schedule-week");

      // 1 & 4. 桌面端：顶栏 Schedule 后无长段副标题、4 个标签不挤压；直接拖动课程卡片跟手（误差 <= 半格 10px）
      if (!isMobile) {
        const subInfo = await page.evaluate(() => {
          const sub = document.querySelector(".v-head .v-head-sub");
          const tabs = document.querySelector(".v-head .v-head-tabs");
          const subStyle = sub ? getComputedStyle(sub) : null;
          return {
            subHidden: !sub || subStyle.display === "none" || !(sub.textContent || "").trim(),
            tabsOverflow: tabs ? tabs.scrollWidth - tabs.clientWidth : 0,
            tabCount: tabs ? tabs.querySelectorAll(".ui-button").length : 0,
          };
        });
        expect(subInfo.subHidden).toBe(true);
        expect(subInfo.tabCount).toBeGreaterThanOrEqual(4);
        expect(subInfo.tabsOverflow).toBeLessThanOrEqual(1);

        // 切到固定排课再核对一次顶栏不出现长副标题挤压标签
        await page.locator(".v-head-tabs .ui-button", { hasText: "固定排课" }).click();
        await page.waitForTimeout(300);
        const tplSubHidden = await page.evaluate(() => {
          const sub = document.querySelector(".v-head .v-head-sub");
          return !sub || getComputedStyle(sub).display === "none" || !(sub.textContent || "").trim();
        });
        expect(tplSubHidden).toBe(true);
        await page.locator(".v-head-tabs .ui-button", { hasText: "周课表" }).click();
        await page.locator(".fq-sc-cal .c2-grid").waitFor({ timeout: 15_000 });
        await page.waitForTimeout(350);

        const plannedCard = page.locator(".fq-sc-cal .c2-grid .b-course.status-planned:not(.is-campus-readonly)").first();
        await expect(plannedCard).toBeVisible();
        await plannedCard.scrollIntoViewIfNeeded();
        const cardBox = await plannedCard.boundingBox();
        expect(cardBox).not.toBeNull();

        const grabOffset = Math.round(cardBox.height * 0.5);
        const startX = Math.round(cardBox.x + cardBox.width * 0.5);
        const startY = Math.round(cardBox.y + grabOffset);
        const deltaY = 90; // 1.5 小时 = 6 个 15 分钟格 * 15px

        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(startX, startY + 12, { steps: 3 });
        await page.mouse.move(startX, startY + deltaY, { steps: 6 });

        const ghost = page.locator(".fq-sc-cal .c2-grid .move-ghost");
        await expect(ghost).toBeVisible();
        await expect
          .poll(async () => {
            const top = await page.evaluate(() => {
              const g = document.querySelector(".fq-sc-cal .c2-grid .move-ghost");
              return g ? g.getBoundingClientRect().top : null;
            });
            return top === null ? 999 : Math.abs((top + grabOffset) - (startY + deltaY));
          })
          .toBeLessThanOrEqual(10);

        await page.keyboard.press("Escape");
        await page.mouse.up();
        await expect(ghost).toHaveCount(0);
      }

      // 2. 销课流水包含具体课程、课次时间与老师（真实后端 SQL 关联 + 前端渲染）
      const txVerify = await page.evaluate(async () => {
        const res = await (await fetch("/api/credits/transactions")).json();
        const consume = (res.items || []).find((x) => x.type === "consume");
        return consume
          ? {
              studentId: consume.student_id,
              courseName: consume.course_name,
              lessonId: consume.lesson_id,
              lessonStartAt: consume.lesson_start_at,
              teacherName: consume.teacher_name,
            }
          : null;
      });
      expect(txVerify).not.toBeNull();
      expect(Boolean(txVerify.courseName)).toBe(true);
      expect(Boolean(txVerify.lessonId)).toBe(true);
      expect(Boolean(txVerify.teacherName)).toBe(true);

      await gotoHash(page, "#students");
      await page.evaluate((id) => globalThis.ChannelRebuild.goStudent(id, "packages"), txVerify.studentId);
      await page.locator(".fq-st-pkgs").waitFor({ timeout: 10_000 });
      const flowTexts = await page.locator(".fq-st-flow").allTextContents();
      const consumeRow = flowTexts.find((t) => t.includes("销课"));
      expect(consumeRow).toBeTruthy();
      expect(consumeRow).toContain(txVerify.courseName);
      expect(consumeRow).toContain(txVerify.teacherName);

      // 3A & 3B. 枫琴助手：真实「今天先做」点名队列同时带出课程+老师+学员名，且 Markdown 多列表格无需横向拖动
      await page.route("**/api/assistant/chat", async (route) => {
        const md = [
          "今日待点名与排课核对如下：",
          "",
          "| 时间 | 课程 | 学员 | 老师 | 状态 |",
          "|---|---|---|---|---|",
          `| 14:00–15:00 | 钢琴 1 对 1 | 王一然 [[${xuStudentId}]] | 李嘉文 | 待点名 |`,
          "| 16:00–17:00 | 乐理与视唱练耳 | 陈思语 | 周舟 | 待上课 |",
        ].join("\n");
        await route.fulfill({
          status: 200,
          headers: { "Content-Type": "text/event-stream; charset=utf-8" },
          body: sseBody([
            ["answer", { markdown: md }],
            [
              "refs",
              {
                refs: [{ type: "student", id: xuStudentId, label: "王一然", route: `#students?id=${xuStudentId}` }],
              },
            ],
            ["done", { run_id: "run_table_fit", quota: { fast: { used: 1, limit: 80 }, deep: { used: 0, limit: 50 } } }],
          ]),
        });
      });

      const inboxVerify = await page.evaluate(async () => {
        const res = await (await fetch("/api/todo/inbox?scope=all&type=attendance")).json();
        const first = (res.items || [])[0];
        return first
          ? {
              title: first.title,
              studentNames: first.student_names,
              teacherName: first.teacher_name,
              lessonStartAt: first.lesson_start_at,
            }
          : null;
      });
      expect(inboxVerify).not.toBeNull();
      expect(Array.isArray(inboxVerify.studentNames) && inboxVerify.studentNames.length > 0).toBe(true);
      expect(Boolean(inboxVerify.teacherName)).toBe(true);
      expect(Boolean(inboxVerify.lessonStartAt)).toBe(true);

      const aiTrigger = isMobile ? page.locator(".v-head .fq-ai-topbtn") : page.locator(".fq-ai-fab");
      await aiTrigger.click();
      const aiPanel = page.locator(".fq-ai-panel");
      await expect(aiPanel).toBeVisible();

      await aiPanel.locator(".fq-ai-input").fill("列出今天全部课程表格");
      await aiPanel.locator(".fq-ai-send").click();
      const tw = aiPanel.locator(".fq-ai-tw").first();
      await expect(tw).toBeVisible();
      await expect(tw).toContainText("王一然");
      await expect(tw).toContainText("李嘉文");
      const tableFit = await tw.evaluate((el) => ({
        sw: el.scrollWidth,
        cw: el.clientWidth,
      }));
      expect(tableFit.sw).toBeLessThanOrEqual(tableFit.cw + 1);
      await aiPanel.locator('button[aria-label="关闭枫琴助手"], .fq-ai-head .fq-ai-iconbtn').last().click();

      // 5. 学生视角：手机端/电脑端预览无缝贴合（0 白边）、移动端按钮同行不溢出、头像保持琥珀圆标
      if (isMobile) {
        await page.locator('.fq-st-back button[aria-label="更多操作"]').click();
        await page.locator('button:has-text("学生视角")').first().click();
      } else {
        await page.locator(".fq-st-ops button:has-text('学生视角')").first().click();
      }
      const svPage = page.locator(".fq-st-sv-page");
      await expect(svPage).toBeVisible();
      await assertNoOverflow(page, "学生视角页面");

      if (isMobile) {
        const headMetrics = await svPage.evaluate((root) => {
          const right = root.querySelector(".fq-st-sv-head-right");
          const children = [...(right?.children || [])].map((c) => c.getBoundingClientRect());
          const ys = children.map((r) => r.top + r.height / 2);
          const followBtns = [...root.querySelectorAll(".fq-st-sv-tri.is-full button:first-child")];
          const clipped = followBtns.some((b) => b.scrollWidth > b.clientWidth + 1);
          return {
            sameRow: ys.length >= 3 && Math.max(...ys) - Math.min(...ys) < 8,
            clipped,
          };
        });
        expect(headMetrics.sameRow).toBe(true);
        expect(headMetrics.clipped).toBe(false);
      }

      const devGroup = svPage.locator('[role="group"][aria-label="预览设备"]');
      await devGroup.getByRole("button", { name: "手机端" }).click();
      const phoneStage = svPage.locator(".fq-st-scale-stage.is-phone");
      await expect(phoneStage).toBeVisible();

      const gapMetrics = await phoneStage.evaluate((stageEl) => {
        const sr = stageEl.getBoundingClientRect();
        const box = stageEl.querySelector(".fq-student.fq-st-preview.is-phone");
        const br = box.getBoundingClientRect();
        return {
          rightGap: Math.abs(sr.right - br.right),
          bottomGap: Math.abs(sr.bottom - br.bottom),
        };
      });
      expect(gapMetrics.rightGap).toBeLessThanOrEqual(1.5);
      expect(gapMetrics.bottomGap).toBeLessThanOrEqual(1.5);

      const phoneBox = svPage.locator(".fq-student.fq-st-preview.is-phone");
      await phoneBox.locator('.fq-st-tabs [data-key="my"]').click();
      const previewAvRadius = await phoneBox.locator(".fq-st-av.is-big").evaluate((el) => getComputedStyle(el).borderRadius);
      expect(previewAvRadius).toBe("50%");

      // 真实学员账号移动端/桌面端：我的 › 头像圆标 + 课时与缴费含课程名及移动端返回链接
      const stuPage = await h.openApp("student");
      if (isMobile) {
        await stuPage.locator('.fq-st-tabs [data-key="my"]').click();
        const stuAvRadius = await stuPage.locator(".fq-st-av.is-big").evaluate((el) => getComputedStyle(el).borderRadius);
        expect(stuAvRadius).toBe("50%");
        const creditsMenuBtn = stuPage.locator(".fq-st-menu-item", { hasText: "课时与缴费" });
        if (await creditsMenuBtn.count()) {
          await creditsMenuBtn.click();
          await expect(stuPage.locator(".fq-st-pback")).toBeVisible();
        }
      }
    } finally {
      await h.close();
    }
  });
});
