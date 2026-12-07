import { test, expect } from '@playwright/test';
import { createHarness, gotoHash, topSheet, closeAllSheets, assertNoOverflow } from './helpers.mjs';

function sseBody(events) {
  return events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
}

test.describe('#23 枫琴助手（AI 助手）桌面与移动端全流程验收', () => {
  test('@smoke 面板开关、今天先做跳转、线索分诊 SSE 与采纳预填保存闭环', async ({ browser, request }, info) => {
    const isMobile = Boolean(info.project.use.isMobile);
    const h = await createHarness(browser, request, info, ['supervisor']);
    const recordedRuns = [];
    const feedbacks = [];

    try {
      const { page } = h.actors.supervisor;
      const trialLeadId = h.manifest.leads.trial;
      const xuStudentId = h.manifest.students.xu;

      await page.route('**/api/assistant/**', async route => {
        const req = route.request();
        const pathname = new URL(req.url()).pathname;

        if (pathname.endsWith('/api/assistant/status')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              enabled: true,
              configured: true,
              model: { fast: 'deepseek-chat', deep: 'deepseek-reasoner' },
              quota: { fast: { used: 5, limit: 80 }, deep: { used: 0, limit: 50 } },
              actions: ['my_brief', 'business_brief', 'month_close_check', 'lead_triage', 'followup_from_chat'],
              forms: ['lead_followup'],
            }),
          });
        }

        if (pathname.endsWith('/api/assistant/queue')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              generated_at: '2026-12-06T09:00:00+08:00',
              totals: { attendance: 1, lead_followup: 1, renewal: 1, makeup: 0, payment_check: 0 },
              items: [
                {
                  id: `renewal:${xuStudentId}`,
                  kind: 'renewal',
                  title: '许嘉宁 · 课时快用完',
                  detail: '剩余 1.5 课时 · 建议沟通续费',
                  urgency: 3,
                  route: `#students?id=${xuStudentId}`,
                  ref: { type: 'student', id: xuStudentId, label: '许嘉宁', route: `#students?id=${xuStudentId}` },
                },
                {
                  id: `lead:${trialLeadId}`,
                  kind: 'lead_followup',
                  title: '周小乐 · 试听后待回访',
                  detail: '今天到期',
                  urgency: 2,
                  route: '#enrol-leads',
                },
              ],
            }),
          });
        }

        if (pathname.endsWith('/api/assistant/run')) {
          recordedRuns.push({
            idemKey: req.headers()['idempotency-key'] || '',
            body: JSON.parse(req.postData() || '{}'),
          });
          return route.fulfill({
            status: 200,
            headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
            body: sseBody([
              ['status', { text: '正在读取线索与回访记录…' }],
              [
                'answer',
                {
                  markdown: [
                    '### 线索分诊结论',
                    `重点跟进试听学员 **周小乐** [[${trialLeadId}]]，转化意向高：`,
                    '| 线索 | 阶段 | 下一步 |',
                    '| --- | --- | --- |',
                    '| 周小乐 | 已试听 | 微信确认周六固定时段 |',
                  ].join('\n'),
                },
              ],
              [
                'refs',
                {
                  refs: [{ type: 'lead', id: trialLeadId, label: '周小乐', route: `#enrol-leads?id=${trialLeadId}` }],
                },
              ],
              [
                'cards',
                {
                  cards: [
                    {
                      id: 'card_fu_1',
                      kind: 'prefill',
                      title: '记录周小乐试听后回访',
                      body: '已整理好回访摘要与下次回访日期，核对后保存即可。',
                      form: 'lead_followup',
                      target: { type: 'lead', id: trialLeadId },
                      fields: {
                        channel: 'wechat',
                        content: '家长认可试听表现，希望确认周六排课时段',
                        next_followup: '2026-12-09',
                      },
                    },
                  ],
                },
              ],
              [
                'done',
                {
                  request_id: 'air_e2e_1',
                  quota: { fast: { used: 6, limit: 80 }, deep: { used: 0, limit: 50 } },
                },
              ],
            ]),
          });
        }

        if (pathname.endsWith('/api/assistant/feedback')) {
          feedbacks.push(JSON.parse(req.postData() || '{}'));
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true }),
          });
        }

        return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      });

      await h.openApp('supervisor', '#today');

      // 1. 桌面与移动端入口形态及开关校验
      if (isMobile) {
        await expect(page.locator('.fq-ai-topbtn')).toBeVisible();
        await expect(page.locator('.fq-ai-fab')).toBeHidden();
        await page.locator('.fq-ai-topbtn').click();
      } else {
        await expect(page.locator('.fq-ai-fab')).toBeVisible();
        await expect(page.locator('.fq-ai-topbtn')).toBeHidden();
        await page.keyboard.press('Control+j');
        await expect(page.locator('.fq-ai-panel')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.fq-ai-panel')).toBeHidden();
        await page.locator('.fq-ai-fab').click();
      }

      const panel = page.locator('.fq-ai-panel');
      await expect(panel).toBeVisible();
      await expect(panel.locator('.fq-ai-quota')).toHaveText('今日 5/80');
      await assertNoOverflow(page, 'assistant-open-today');

      // 2. 「今天先做」隐藏、恢复与跳转定位
      await expect(panel.locator('.fq-ai-qitem')).toHaveCount(2);
      await panel.locator('.fq-ai-qitem').nth(1).getByRole('button', { name: '今天不看' }).click();
      await expect(panel.locator('.fq-ai-qitem')).toHaveCount(1);
      await panel.getByRole('button', { name: '恢复显示' }).click();
      await expect(panel.locator('.fq-ai-qitem')).toHaveCount(2);

      await panel.locator('.fq-ai-qitem').first().getByRole('button', { name: '去处理' }).click();
      if (isMobile) {
        await expect(panel).toBeHidden();
      } else {
        // 电脑版面板不加遮罩，后面页面照常切换为许嘉宁档案
        await expect(panel).toBeVisible();
      }
      await expect(page.locator('.v-content')).toContainText('许嘉宁');

      // 3. 切到线索页：自动识别页面上下文并将「线索分诊」排在首位
      await gotoHash(page, '#enrol-leads');
      if (isMobile) {
        await page.locator('.fq-ai-topbtn').click();
        await expect(panel).toBeVisible();
      }
      await expect(panel.locator('.fq-ai-ctx')).toContainText('线索');
      const firstAction = panel.locator('.fq-ai-qcard').first();
      await expect(firstAction).toHaveAttribute('data-action', 'lead_triage');

      // 4. 触发一键「线索分诊」，验证 SSE 渲染、幂等键与预填卡片采纳
      await firstAction.click();
      await expect(panel.locator('.fq-ai-md')).toContainText('线索分诊结论');
      await expect(panel.locator('.fq-ai-md table')).toBeVisible();
      await expect(panel.locator('.fq-ai-quota')).toHaveText('今日 6/80');
      expect(recordedRuns.length).toBe(1);
      expect(recordedRuns[0].idemKey.length).toBeGreaterThan(8);
      expect(recordedRuns[0].body.action).toBe('lead_triage');

      const prefillCard = panel.locator('.fq-ai-card[data-card-kind="prefill"]');
      await expect(prefillCard).toContainText('家长认可试听表现，希望确认周六排课时段');
      await prefillCard.getByRole('button', { name: '采纳', exact: true }).click();

      // 5. 验证真实回访抽屉已打开且方式、内容、下次日期均已预填，保存后写入数据库并上报 saved
      if (isMobile) await expect(panel).toBeHidden();
      const drawer = topSheet(page);
      await expect(drawer).toBeVisible();
      const followForm = drawer.locator('.fq-ld-follow');
      await expect(followForm).toBeVisible();
      await expect(followForm).toContainText('助手已预填');
      await expect(followForm.getByRole('button', { name: '微信', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(followForm.locator('textarea')).toHaveValue('家长认可试听表现，希望确认周六排课时段');

      const [fuRes] = await Promise.all([
        page.waitForResponse(
          r => /\/api\/tools\/leads\/[^/]+\/followups$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST',
        ),
        followForm.getByRole('button', { name: '保存回访', exact: true }).click(),
      ]);
      expect(fuRes.status()).toBe(200);
      await closeAllSheets(page);

      const dbState = await h.state();
      expect(dbState.leads.find(l => l.id === trialLeadId)?.next_followup).toBe('2026-12-09');
      const fuListRes = await h.actors.supervisor.context.request.get(`/api/tools/leads/${trialLeadId}/followups`);
      expect(fuListRes.ok()).toBeTruthy();
      const fuList = await fuListRes.json();
      const savedFu = (fuList.items || []).find(f =>
        String(f.content || '').includes('家长认可试听表现，希望确认周六排课时段'),
      );
      expect(savedFu).toBeTruthy();
      expect(savedFu.channel).toBe('wechat');
      expect(savedFu.next_followup).toBe('2026-12-09');

      await expect.poll(() => feedbacks.map(f => f.action)).toEqual(['adopted', 'saved']);
      await h.healthy();
    } finally {
      await h.close();
    }
  });

  test('未配置密钥时降级保留队列，财务可用助手与月检、老师学员不显示入口，且主管可在draft状态一步直接锁月', async ({ browser, request }, info) => {
    const isMobile = Boolean(info.project.use.isMobile);
    const h = await createHarness(browser, request, info, ['supervisor', 'finance', 'teacher', 'student']);
    try {
      const sup = h.actors.supervisor.page;
      await sup.route('**/api/assistant/**', async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname.endsWith('/api/assistant/status')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              enabled: true,
              configured: false,
              model: { fast: 'deepseek-chat', deep: 'deepseek-reasoner' },
              quota: { fast: { used: 0, limit: 80 }, deep: { used: 0, limit: 50 } },
              actions: ['my_brief', 'business_brief', 'month_close_check', 'lead_triage'],
              forms: ['lead_followup'],
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            generated_at: '2026-12-06T09:00:00+08:00',
            totals: { attendance: 1 },
            items: [
              {
                id: 'att:1',
                kind: 'attendance',
                title: '钢琴一对一 · 未点名',
                detail: '已过 1 天',
                urgency: 3,
                route: '#todo-unchecked',
              },
            ],
          }),
        });
      });

      await h.openApp('supervisor', '#today');
      await (isMobile ? sup.locator('.fq-ai-topbtn') : sup.locator('.fq-ai-fab')).click();
      const panel = sup.locator('.fq-ai-panel');
      await expect(panel).toBeVisible();
      await expect(panel.locator('.fq-ai-quota')).toHaveText('未配密钥');
      await expect(panel.locator('.fq-ai-unconf')).toContainText('设置 › AI');
      await expect(panel.locator('.fq-ai-qitem')).toHaveCount(1);
      await expect(panel.locator('.fq-ai-qcard').first()).toBeDisabled();
      await expect(panel.locator('.fq-ai-input')).toBeDisabled();
      await panel.getByRole('button', { name: '关闭助手' }).click();

      // 1. 验证「财务 › 月度报表」趋势柱状图月份文字为真实 HTML 12.5px，绝不被 SVG 放大成巨字
      await gotoHash(sup, '#finance-reports');
      const monthLabel = sup.locator('.v-trend-labels > span').first();
      await expect(monthLabel).toBeVisible();
      const fontSize = await monthLabel.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      expect(fontSize).toBeGreaterThanOrEqual(11);
      expect(fontSize).toBeLessThanOrEqual(15);

      // 2. 真实后端联调：主管在未提交（draft）月份直接点「批准并锁定」一步锁月成功
      await gotoHash(sup, '#finance-pay');
      // 切到无待销课的过往月份（连点两次上月），验证 draft 一步锁月闭环
      await sup.locator('.v-fin-bar button').first().click();
      await sup.locator('.v-fin-bar button').first().click();
      const approveBtn = sup.locator('.v-fin-banner').getByRole('button', { name: '批准并锁定' });
      await expect(approveBtn).toBeVisible();
      await approveBtn.click();
      await sup.getByRole('dialog').last().getByRole('button', { name: '确认' }).click();
      await expect(sup.locator('.v-fin-banner')).toContainText('已锁定');
      await expect(sup.locator('.v-fin-banner').getByRole('button', { name: '解锁' })).toBeVisible();

      // 3. 真实后端联调：财务角色直连真实 /api/assistant/status 与 queue，可见月结检查与我的简报，不可见经营简报与线索分诊
      const fin = await h.openApp('finance', '#finance-overview');
      await (isMobile ? fin.locator('.fq-ai-topbtn') : fin.locator('.fq-ai-fab')).click();
      const finPanel = fin.locator('.fq-ai-panel');
      await expect(finPanel).toBeVisible();
      await expect(finPanel.locator('.fq-ai-qcard[data-action="month_close_check"]')).toBeVisible();
      await expect(finPanel.locator('.fq-ai-qcard[data-action="my_brief"]')).toBeVisible();
      await expect(finPanel.locator('.fq-ai-qcard[data-action="business_brief"]')).toHaveCount(0);
      await expect(finPanel.locator('.fq-ai-qcard[data-action="lead_triage"]')).toHaveCount(0);

      const tch = await h.openApp('teacher');
      await expect(tch.locator('.fq-ai-fab')).toHaveCount(0);
      await expect(tch.locator('.fq-ai-topbtn')).toHaveCount(0);

      const stu = await h.openApp('student');
      await expect(stu.locator('.fq-ai-fab')).toHaveCount(0);
      await expect(stu.locator('.fq-ai-topbtn')).toHaveCount(0);

      await h.healthy();
    } finally {
      await h.close();
    }
  });

  test('线索上下文粘贴转回访、解除上下文与自由问答草稿复制闭环', async ({ browser, request }, info) => {
    const isMobile = Boolean(info.project.use.isMobile);
    const h = await createHarness(browser, request, info, ['supervisor']);
    const runs = [];
    const chats = [];
    const feedbacks = [];

    try {
      const { page } = h.actors.supervisor;
      const trialLeadId = h.manifest.leads.trial;

      await page.route('**/api/assistant/**', async route => {
        const req = route.request();
        const pathname = new URL(req.url()).pathname;

        if (pathname.endsWith('/api/assistant/status')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              enabled: true,
              configured: true,
              model: { fast: 'deepseek-chat', deep: 'deepseek-reasoner' },
              quota: { fast: { used: 1, limit: 80 }, deep: { used: 0, limit: 50 } },
              actions: ['my_brief', 'lead_triage', 'followup_from_chat'],
              forms: ['lead_followup'],
            }),
          });
        }
        if (pathname.endsWith('/api/assistant/queue')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ generated_at: '2026-12-06T09:00:00+08:00', totals: {}, items: [] }),
          });
        }
        if (pathname.endsWith('/api/assistant/run')) {
          runs.push(JSON.parse(req.postData() || '{}'));
          return route.fulfill({
            status: 200,
            headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
            body: sseBody([
              ['answer', { markdown: '已将聊天记录整理为结构化回访摘要。' }],
              ['done', { request_id: 'air_chat_fu_1', quota: { fast: { used: 2, limit: 80 }, deep: { used: 0, limit: 50 } } }],
            ]),
          });
        }
        if (pathname.endsWith('/api/assistant/chat')) {
          chats.push(JSON.parse(req.postData() || '{}'));
          return route.fulfill({
            status: 200,
            headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
            body: sseBody([
              ['answer', { markdown: '为您起草了续费沟通文案：' }],
              [
                'cards',
                {
                  cards: [
                    {
                      id: 'card_copy_1',
                      kind: 'copy',
                      title: '家长续费提醒话术',
                      text: '家长您好，孩子近期钢琴学习状态很稳，目前课时剩余 1.5 节，可提前安排续期。',
                    },
                  ],
                },
              ],
              ['done', { request_id: 'air_chat_2', quota: { fast: { used: 3, limit: 80 }, deep: { used: 0, limit: 50 } } }],
            ]),
          });
        }
        if (pathname.endsWith('/api/assistant/feedback')) {
          feedbacks.push(JSON.parse(req.postData() || '{}'));
          return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
        }
        return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      });

      await h.openApp('supervisor', '#enrol-leads');
      if (isMobile) {
        await page.locator('.fq-ld-prow').filter({ hasText: '周小乐' }).first().click();
        await expect(page.locator('.fq-ld-pdetail')).toBeVisible();
        await page.locator('.fq-ai-topbtn').click();
      } else {
        await page.locator('.fq-ld-lead').filter({ hasText: '周小乐' }).first().click();
        await expect(topSheet(page)).toBeVisible();
        await closeAllSheets(page);
        await page.locator('.fq-ai-fab').click();
      }

      const panel = page.locator('.fq-ai-panel');
      await expect(panel).toBeVisible();
      await expect(panel.locator('.fq-ai-ctx')).toContainText('正在看：线索 周小乐');
      const chatFuBtn = panel.getByRole('button', { name: '整理成回访', exact: true });
      await expect(chatFuBtn).toBeVisible();

      // 1. 粘贴微信聊天记录并点击「整理成回访」
      await panel.locator('.fq-ai-input').fill('家长：周六上午 10 点没问题，下周定下来。');
      await chatFuBtn.click();
      await expect(panel.locator('.fq-ai-md').last()).toContainText('已将聊天记录整理为结构化回访摘要');
      expect(runs.length).toBe(1);
      expect(runs[0].action).toBe('followup_from_chat');
      expect(runs[0].params.lead_id).toBe(trialLeadId);

      // 2. 点击 × 解除上下文后，「整理成回访」隐藏，且自由提问不再携带 context
      await panel.getByRole('button', { name: '解除当前上下文' }).click();
      await expect(panel.locator('.fq-ai-ctx')).toContainText('本次不附带页面上下文');
      await expect(chatFuBtn).toBeHidden();

      await panel.locator('.fq-ai-input').fill('帮我起草一段续费提醒话术');
      await panel.locator('.fq-ai-input').press('Enter');
      await expect(panel.locator('.fq-ai-card[data-card-kind="copy"]')).toBeVisible();
      expect(chats.length).toBe(1);
      expect(chats[0].context).toBeUndefined();
      expect(chats[0].messages.at(-1)).toEqual({ role: 'user', content: '帮我起草一段续费提醒话术' });

      // 3. 复制草稿并校验 copied 反馈留痕
      await panel.getByRole('button', { name: '复制草稿', exact: true }).click();
      await expect(panel.locator('.fq-ai-card[data-card-kind="copy"]')).toContainText('已复制');
      await expect.poll(() => feedbacks.map(f => f.action)).toEqual(['copied']);

      await h.healthy();
    } finally {
      await h.close();
    }
  });
});
