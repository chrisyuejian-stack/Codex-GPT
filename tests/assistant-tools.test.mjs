import test from "node:test";
import assert from "node:assert/strict";
import { AssistantAliases } from "../src/server/assistant-alias.js";
import {
  assistantTools,
  callTool,
  takeToolData,
  AssistantReadIO,
  buildAliasIndex,
} from "../src/server/assistant-tools.js";
import { filterAssistantOutput } from "../src/server/assistant-output.js";
import { sortQueue, assistantQueue } from "../src/server/assistant-queue.js";
import {
  closeFacts,
  closeMarkdown,
  defaultCloseMonth,
} from "../src/server/assistant-actions.js";
import { validateReadPaths } from "../src/server/read-batch.js";
const policy = {
  modules: Object.fromEntries(
    [
      "students",
      "leads",
      "settings",
      "home",
      "reports",
      "packages",
      "tuition",
      "schedule",
      "ai",
    ].map((k) => [k, true]),
  ),
  settings: {},
  rights: [],
};
const ctx = (role = "supervisor") => ({
  user: { id: "u", roles: [role] },
  policy,
  aliases: new AssistantAliases(),
  called: [],
  status: () => {},
  bytes: 0,
});

test("工具结果12KiB、总48KiB、50行限制；被裁剪对象不能变成引用，越界查询不分发", async () => {
  const c = ctx(),
    rows = [];
  for (let i = 1; i <= 60; i++) {
    const id = "stu_" + String(i).padStart(24, "0");
    c.aliases.add("student", id, "学生测试" + i);
    rows.push({ id, name: "学生测试" + i, note: "长".repeat(2000) });
  }
  const first = takeToolData({ items: rows }, c);
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= 12 * 1024);
  assert.ok(first.items.length <= 50);
  const seen = new Set(c.aliases.seen);
  assert.ok(seen.size > 0 && seen.size < 50);
  assert.ok(!seen.has("S60"));
  for (let i = 0; i < 12; i++) takeToolData({ items: rows }, c);
  assert.ok(c.bytes <= 48 * 1024);
  assert.ok(!c.aliases.seen.has("S60"));
  let dispatched = 0;
  c.io = {
    read: async () => {
      dispatched++;
      return { items: [] };
    },
  };
  for (const [name, args] of [
    ["get_schedule", { from: "2026-12-01", to: "2027-01-01" }],
    ["get_student", { id: "S999" }],
    ["nonexistent", {}],
  ])
    assert.deepEqual(await callTool(name, args, c), {
      error: "无权限或不存在",
    });
  assert.equal(dispatched, 0);
  const blocked = ctx("consultant");
  blocked.io = c.io;
  assert.deepEqual(
    await callTool("get_finance_month", { month: "2026-12" }, blocked),
    { error: "无权限或不存在" },
  );
  for (const path of [
    "credits/transactions?student_id=stu_0123456789abcdef01234567",
    "tools/leads/rec_0123456789abcdef01234567",
    "tools/leads/rec_0123456789abcdef01234567/followups",
    "data/teachers/rec_0123456789abcdef01234567",
  ])
    validateReadPaths([path]);
  for (const path of [
    "tools/leads/x/followups/evil",
    "data/teachers/x/contact",
    "credits/transactions/anything",
  ])
    assert.throws(() => validateReadPaths([path]));
  const io = new AssistantReadIO(
    new Request("https://school.test/api/assistant/chat"),
    () => {
      throw Error("must not dispatch");
    },
  );
  await assert.rejects(() => io.read("backups"));
});

test("卡片种类/日期/表单/路由/目标白名单，错误卡片不污染refs，库内未读取姓名与代号剔除", () => {
  const c = ctx(),
    known = c.aliases.add("lead", "rec_0123456789abcdef01234567", "李子晴");
  c.aliases.add("student", "stu_0123456789abcdef01234567", "王一然");
  c.aliases.seen.add(known.code);
  const input = {
    cards: [
      {
        id: "card_wrong",
        kind: "prefill",
        title: "[[L1]]",
        form: "evil",
        target: { type: "lead", id: "L1" },
        fields: { channel: "wechat", content: "x" },
      },
      {
        id: "card_old",
        kind: "prefill",
        title: "过期",
        form: "lead_followup",
        target: { type: "lead", id: "L1" },
        fields: { channel: "phone", content: "x", next_followup: "2000-01-01" },
      },
      {
        id: "card_url",
        kind: "open",
        title: "恶意跳转",
        route: "javascript:alert(1)",
      },
      {
        id: "card_copy",
        kind: "copy",
        title: "话术",
        text: "请核对 [[L1]] 的情况",
      },
    ],
  };
  const output = filterAssistantOutput(
    "王一然 [[S1]] [[S999]]\n```cards\n" + JSON.stringify(input) + "\n```",
    c,
  );
  assert.deepEqual(
    output.cards.map((x) => x.id),
    ["card_copy"],
  );
  assert.equal(output.refs.length, 1);
  assert.equal(output.refs[0].id, known.id);
  assert.ok(!output.markdown.includes("王一然"));
  assert.ok(!output.markdown.includes("S1"));
  assert.ok(output.cards[0].text.includes("李子晴"));
  const none = filterAssistantOutput(
    "无需引用\n```cards\n" +
      JSON.stringify({ cards: [input.cards[0]] }) +
      "\n```",
    c,
  );
  assert.deepEqual(none.refs, []);
  c.requiredTarget = "different";
  assert.deepEqual(
    filterAssistantOutput(
      "内容\n```cards\n" +
        JSON.stringify({
          cards: [{ ...input.cards[0], form: "lead_followup" }],
        }) +
        "\n```",
      c,
    ).cards,
    [],
  );
});

test("今天先做按类别/逾期稳定排序并限20，完整计数独立；财务只主管，读取不依赖模型", async () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    id: "attendance:" + i,
    rank: i % 6,
    due: "2026-12-" + String((i % 28) + 1).padStart(2, "0"),
    title: "t",
  }));
  const sorted = sortQueue(rows);
  assert.equal(sorted.length, 20);
  assert.ok(!Object.hasOwn(sorted[0], "rank"));
  const paths = [],
    mk = (type, id, due, group) => ({
      type,
      id,
      title: id,
      reason: "已过期",
      group,
      due_at: due,
      effective_due_at: due,
      primary_action: { id, student_id: "s", lesson_id: "l" },
    });
  const io = {
    read: async (path) => {
      paths.push(path);
      const kind = new URL("https://school.test/" + path).searchParams.get(
        "type",
      );
      return {
        counts: Object.fromEntries(
          [
            "attendance",
            "lead_followup",
            "renewal",
            "makeup",
            "payment_check",
          ].map((k) => [k, { active: 31 }]),
        ),
        items:
          kind === "attendance"
            ? [
                mk(kind, "late", "2026-12-01", "overdue"),
                mk(kind, "early", "2026-11-01", "overdue"),
              ]
            : kind === "lead_followup"
              ? [
                  mk(kind, "today", "2026-12-06", "today"),
                  mk(kind, "overdue", "2026-12-02", "overdue"),
                  mk(kind, "future", "2099-01-01", "later"),
                ]
              : kind
                ? [mk(kind, kind, "2026-12-06", "today")]
                : [],
      };
    },
  };
  const result = await assistantQueue(io, { roles: ["supervisor"] }, policy);
  assert.deepEqual(
    result.items.slice(0, 4).map((x) => x.id),
    [
      "attendance:early",
      "attendance:late",
      "lead_followup:overdue",
      "lead_followup:today",
    ],
  );
  assert.equal(result.totals.attendance, 31);
  assert.ok(!result.items.some((x) => x.id === "lead_followup:future"));
  const restricted = await assistantQueue(
    io,
    { roles: ["consultant"] },
    policy,
  );
  assert.equal(restricted.totals.payment_check, 0);
  assert.ok(!restricted.items.some((x) => x.kind === "payment_check"));
});

test("月结事实按来源计数、月份过滤；模型不参与缺项，未知数据不伪装成零", async () => {
  const c = ctx();
  c.io = {
    read: async (path) =>
      path.startsWith("finance/settlement")
        ? { record: { locked: 0 } }
        : path.startsWith("finance/payroll")
          ? { locked: false, items: [{ id: "t1" }, { id: "t2" }] }
          : { metrics: { unresolved: 100 } },
    pages: async (path) =>
      path.startsWith("c2/unchecked")
        ? [
            { start_at: "2026-11-01T09:00" },
            { start_at: "2026-12-01T09:00" },
            { start_at: "2026-12-05T09:00" },
          ]
        : [
            { subtype: "payment" },
            { subtype: "price" },
            { subtype: "payment" },
          ],
  };
  const facts = await closeFacts("2026-12", c);
  assert.deepEqual(facts, {
    month: "2026-12",
    settlement_status: null,
    receipt_total_amount: null,
    receipt_payment_count: null,
    due_amount: null,
    earned_amount: null,
    teacher_pay_amount: null,
    cost_amount: null,
    unchecked_lessons: 2,
    unresolved_payments: 2,
    unconfirmed_payroll: 2,
    locked: false,
  });
  assert.match(closeMarkdown(facts), /未点名课程：2/);
  c.io.pages = async () => {
    throw Error();
  };
  const unavailable = await closeFacts("2026-12", c);
  assert.equal(unavailable.unchecked_lessons, null);
  assert.match(closeMarkdown(unavailable), /无法完整核对/);
  assert.equal(
    defaultCloseMonth(Date.parse("2026-12-25T12:00:00+08:00")),
    "2026-11",
  );
  assert.equal(
    defaultCloseMonth(Date.parse("2026-12-26T12:00:00+08:00")),
    "2026-12",
  );
  assert.equal(
    defaultCloseMonth(Date.parse("2027-01-01T00:00:00+08:00")),
    "2026-12",
  );
});


test("私有姓名目录不触发读取或seen；用户提及只还原正文，不能生成引用或卡片目标", async () => {
  const c = ctx("academic");
  c.policy = { ...policy, modules: { ...policy.modules, students: false, leads: false } };
  const id = "stu_0123456789abcdef01234567";
  c.r = { assistantAliasDirectory: async () => ({
    students: [{ id, name: "覃朔衡", nickname: "朔衡昵称", parent_name: "覃父衡" }],
    leads: [], teachers: [], users: [{ id: "usr_colleague", name: "顾清晏" }],
  }) };
  c.io = { read: () => assert.fail("private directory must not dispatch") };
  await buildAliasIndex(c);
  assert.equal(c.aliases.seen.size, 0);
  assert.equal(c.aliases.userText("S1 " + id), "S1 S1");
  assert.equal(c.aliases.userMentioned.size, 0);
  assert.equal(c.aliases.userText("覃朔衡和朔衡昵称，顾清晏"), "学员S1和学员S1，员工U2");
  const result = filterAssistantOutput("学员S1家长您好 [[S1]] " + id +
    '\n```cards\n' + JSON.stringify({ cards: [{ id: "card_1", kind: "open", route: "#students", title: "学员S1", target: { type: "student", id: "S1" } }] }) + '\n```', c);
  assert.match(result.markdown, /覃朔衡家长您好/);
  assert.deepEqual(result.refs, []);
  assert.deepEqual(result.cards, []);
  assert.ok(!JSON.stringify(result).includes(id));
  assert.equal(c.aliases.seen.size, 0);
});

test("所有业务前缀伪造ID被剥离；真实ID仍须seen，猜代号不授权姓名还原", () => {
  const a = new AssistantAliases(), refs = new Map();
  const e = a.add("student", "stu_0123456789abcdef01234567", "覃朔衡");
  a.userText("S1");
  assert.equal(a.text("S1 [[S1]] " + e.id, true, refs).trim(), "");
  const forged = ["stu", "lead", "tch", "usr", "les", "pkg", "pay", "rec", "cls", "air", "asf"].map(p => p + "_forged_gk04");
  assert.equal(a.text(forged.join(" "), true, refs).trim(), "");
  a.seen.add(e.code);
  assert.equal(a.text(e.id, true, refs), "覃朔衡");
  assert.equal(refs.get(e.code).id, e.id);
});

test("仅结构化姓名可以认领seen且复用真实代号；备注中的姓名/原始ID/代号不能授权", () => {
  const fields = [
    ["student_name", "student"], ["teacher_name", "teacher"], ["lead_name", "lead"],
    ["assistant_name", "teacher"], ["owner_name", "employee"], ["actor_name", "employee"], ["actor_label", "employee"],
  ];
  for (const [field, type] of fields) {
    const c = ctx(), e = c.aliases.add(type, "rec_0123456789abcdef01234567", "李嘉文");
    const result = takeToolData({ [field]: "李嘉文" }, c);
    assert.equal(c.aliases.entries.size, 1);
    assert.ok(c.aliases.seen.has(e.code));
    assert.ok(!JSON.stringify(result).includes("李嘉文"));
    const restored = filterAssistantOutput("[[" + e.code + "]]", c);
    assert.equal(restored.markdown, "李嘉文");
    assert.equal(restored.refs[0].id, e.id);
  }
  const c = ctx(), e = c.aliases.add("employee", "usr_real", "顾清晏");
  takeToolData({ assignee: { name: "顾清晏" } }, c);
  assert.equal(c.aliases.entries.size, 1);
  assert.ok(c.aliases.seen.has(e.code));
  for (const value of ["沈不见", "S1", "stu_secret", ["S1", "stu_secret"], { student_name: "沈不见", student_id: "stu_secret" }]) {
    const restricted = ctx();
    restricted.aliases.add("student", "stu_secret", "沈不见");
    takeToolData({ note: value, content: value, public_text: value, notes: value, text: value }, restricted);
    assert.equal(restricted.aliases.seen.size, 0);
    const output = filterAssistantOutput("沈不见 学员S1 [[S1]] stu_secret", restricted);
    assert.deepEqual(output.refs, []);
    assert.ok(!output.markdown.includes("沈不见"));
    assert.ok(!output.markdown.includes("stu_secret"));
  }
});

test("同名学员无ID时安全回退，明确参课ID时命中对应真实代号；裁掉的姓名不能生成引用", () => {
  const c = ctx();
  const a = c.aliases.add("student", "stu_first", "同名学员"), b = c.aliases.add("student", "stu_second", "同名学员");
  takeToolData({ student_names: ["同名学员"] }, c);
  assert.equal(c.aliases.seen.size, 0);
  takeToolData({ participant_student_ids: [b.id], participants_summary: { names: ["同名学员"] } }, c);
  assert.ok(c.aliases.seen.has(b.code));
  assert.ok(!c.aliases.seen.has(a.code));
  const output = filterAssistantOutput("学员" + b.code, c);
  assert.equal(output.markdown, "同名学员");
  assert.equal(output.refs[0].id, b.id);
  assert.equal(c.aliases.entries.size, 2);
  const limited = ctx();
  for (let i = 0; i < 70; i++) limited.aliases.add("student", "stu_" + i, "姓名测试" + i);
  takeToolData({ rows: Array.from({ length: 70 }, (_, i) => ({ student_name: "姓名测试" + i, notes: "长".repeat(1900) })) }, limited);
  assert.ok(!limited.aliases.seen.has("S70"));
});
