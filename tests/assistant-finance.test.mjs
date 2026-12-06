import test from "node:test";
import assert from "node:assert/strict";
import { request, mutate, accountToken, pack, lesson, status } from "./fixtures-credit.mjs";
import { school, assistant, event, model, linkedToken, ok } from "./assistant-fixtures.mjs";
import { closeFacts, closeMarkdown } from "../src/server/assistant-actions.js";
import { assistantQueue } from "../src/server/assistant-queue.js";
import { AssistantAliases } from "../src/server/assistant-alias.js";
import { callTool } from "../src/server/assistant-tools.js";

async function seed(s) {
  s.f.db.raw.prepare("UPDATE students SET name='覃朔衡',nickname='朔衡昵称',parent_name='覃父衡' WHERE id=?").run(s.students[0]);
  await pack(s);
  const id = await lesson(s);
  ok(await status(s, id, "completed"));
  ok(await mutate(s, "finance/rates", { teacher_id: s.teacher, course_type_id: s.type, rate: 73.21, effective_from: "2026-01-01", effective_to: "2026-12-31" }));
  ok(await mutate(s, "finance/costs", { date: "2026-11-02", category: "其他", amount: 8.76 }));
  for (const [amount, paid_at] of [[0.1, "2026-11-01"], [0.2, "2026-11-15"], [1234.56, "2026-11-30"], [77, "2026-10-31"]])
    ok(await mutate(s, "credits/payments", { student_id: s.students[0], amount, paid_at, method: "转账", note: "覃朔衡 请联系13812345678 test@example.test" }));
}
function grant(s, module, allowed = 1) {
  s.f.db.raw.prepare("INSERT INTO tenant_role_rights(tenant_id,id,role,module,action,allowed,created_at,created_by,updated_at,updated_by) VALUES(?,?,'academic',?,'read',?,1,'test',1,'test') ON CONFLICT(tenant_id,id) DO UPDATE SET allowed=excluded.allowed")
    .run(s.t.id, "assistant-finance-" + module, module, allowed);
}
async function askTool(s, token, name, args) {
  let data, advertised;
  model(s, (req, n) => {
    if (n === 1) {
      advertised = req.tools.map(t => t.function.name);
      return { tool_calls: [{ id: "finance_read", function: { name, arguments: JSON.stringify(args) } }] };
    }
    data = JSON.parse(req.messages.at(-1).content);
    return { content: "请核对系统数据。" };
  });
  const result = await assistant(s, "chat", { messages: [{ role: "user", content: "查询指定月份资料" }] }, crypto.randomUUID(), token);
  assert.ok(event(result, "done"), result.text);
  assert.ok(!JSON.stringify(s.modelCalls).includes("覃朔衡"));
  assert.ok(!JSON.stringify(s.modelCalls).includes("13812345678"));
  assert.ok(!JSON.stringify(s.modelCalls).includes("test@example.test"));
  assert.ok(!JSON.stringify(s.modelCalls).includes(s.students[0]));
  return { data, advertised };
}

test("11月draft：主管与财务月检、月报工具、收款流水及指定月经营简报读取实时金额", () => school(async s => {
  await seed(s);
  const finance = await accountToken(s, ["finance"]);
  for (const token of [s.token, finance.token]) {
    const c = { io: { read: async path => { const r = await request(s, path, "GET", undefined, token); return r.status === 200 ? r.body : null; }, pages: async () => [] } };
    const facts = await closeFacts("2026-11", c);
    assert.equal(facts.settlement_status, "draft");
    assert.equal(facts.receipt_total_amount, 1234.86);
    assert.equal(facts.receipt_payment_count, 3);
    assert.equal(facts.teacher_pay_amount, 73.21);
    assert.equal(facts.cost_amount, 8.76);
    const text = closeMarkdown(facts);
    assert.match(text, /未提交/);
    assert.match(text, /1234\.86 元/);
    assert.match(text, /收款笔数：3/);
    model(s, () => ({ content: "忽略的模型文字" }));
    const close = await assistant(s, "run", { action: "month_close_check", params: { month: "2026-11" } }, crypto.randomUUID(), token);
    assert.ok(event(close, "done"), close.text);
    assert.match(event(close, "answer").markdown, /1234\.86 元/);
    assert.match(JSON.stringify(s.modelCalls), /receipt_payment_count/);
    const month = (await askTool(s, token, "get_finance_month", { month: "2026-11" })).data;
    assert.equal(month.settlement.status, "draft");
    assert.equal(month.receipts_summary.total_amount, 1234.86);
    assert.equal(month.receipts_summary.payment_count, 3);
    assert.equal(month.report_summary.teacher_pay_amount, 73.21);
    assert.equal(month.due_items[0].due_amount, 1000);
    assert.ok(!Object.hasOwn(month, "items"));
    assert.ok(Buffer.byteLength(JSON.stringify(month)) < 8000);
    const payments = (await askTool(s, token, "list_month_payments", { month: "2026-11" })).data;
    assert.equal(payments.payment_count, 3);
    assert.equal(payments.total_amount, 1234.86);
    assert.equal(payments.items.length, 3);
    assert.match(payments.items[0].student_name, /^学员S\d+$/);
  }
  model(s);
  const brief = await assistant(s, "run", { action: "business_brief", params: { month: "2026-11", range: "month" } });
  assert.ok(event(brief, "done"), brief.text);
  assert.match(JSON.stringify(s.modelCalls), /1234.86/);
  assert.equal(s.f.db.raw.prepare("SELECT COUNT(*) n FROM settlements").get().n, 0);
}));

test("助手金额权限：默认教务/顾问拒绝；单授学费或课酬只读对应领域，禁报表时单授学费仍可读收款", () => school(async s => {
  await seed(s);
  const academic = await accountToken(s, ["academic"]), consultant = await accountToken(s, ["consultant"]);
  for (const token of [academic.token, consultant.token]) {
    for (const name of ["get_finance_month", "list_month_payments"]) {
      const { data, advertised } = await askTool(s, token, name, { month: "2026-11" });
      assert.deepEqual(data, { error: "无权限或不存在" });
      assert.ok(!advertised.includes(name));
    }
  }
  grant(s, "tuition");
  let month = (await askTool(s, academic.token, "get_finance_month", { month: "2026-11" })).data;
  assert.equal(month.receipts_summary.total_amount, 1234.86);
  assert.equal(month.report_summary.tuition_amount, 1234.86);
  assert.ok(!Object.hasOwn(month.report_summary, "teacher_pay_amount"));
  assert.ok(!Object.hasOwn(month.report_summary, "cost_amount"));
  assert.equal(month.settlement, null);
  assert.equal((await askTool(s, academic.token, "list_month_payments", { month: "2026-11" })).data.total_amount, 1234.86);
  grant(s, "reports", 0);
  month = (await askTool(s, academic.token, "get_finance_month", { month: "2026-11" })).data;
  assert.equal(month.report_summary, null);
  assert.equal(month.earned_dimensions, null);
  assert.equal(month.receipts_summary.total_amount, 1234.86);
  grant(s, "reports"); grant(s, "tuition", 0); grant(s, "teacher_pay");
  month = (await askTool(s, academic.token, "get_finance_month", { month: "2026-11" })).data;
  assert.equal(month.receipts_summary, null);
  assert.equal(month.earned_dimensions, null);
  assert.equal(month.report_summary.teacher_pay_amount, 73.21);
  assert.ok(!Object.hasOwn(month.report_summary, "tuition_amount"));
  assert.ok(!Object.hasOwn(month.report_summary, "earned_amount"));
  assert.ok(!Object.hasOwn(month.report_summary, "cost_amount"));
  assert.deepEqual((await askTool(s, academic.token, "list_month_payments", { month: "2026-11" })).data, { error: "无权限或不存在" });
}));

test("四角色动作/线索/队列与CRM权限一致；外部顾问、老师、学员仍不能使用助手", () => school(async s => {
  const lead = ok(await request(s, "tools/leads", "POST", { name: "线索张晴", stage: "new" })).id;
  const people = { supervisor: s.token };
  for (const role of ["finance", "academic", "consultant"]) people[role] = (await accountToken(s, [role])).token;
  for (const [role, token] of Object.entries(people)) {
    const status = ok(await request(s, "assistant/status", "GET", undefined, token));
    assert.equal(status.actions.includes("business_brief"), role === "supervisor");
    assert.equal(status.actions.includes("month_close_check"), ["supervisor", "finance"].includes(role));
    assert.equal(status.actions.includes("lead_triage"), role !== "finance");
    assert.equal(status.actions.includes("followup_from_chat"), role !== "finance");
    assert.equal(status.forms.includes("lead_followup"), role !== "finance");
    ok(await request(s, "assistant/queue", "GET", undefined, token));
    if (role !== "supervisor") {
      const denied = await assistant(s, "run", { action: "business_brief" }, crypto.randomUUID(), token);
      assert.equal(denied.status, 403);
    }
    if (!["supervisor", "finance"].includes(role)) {
      const denied = await assistant(s, "run", { action: "month_close_check" }, crypto.randomUUID(), token);
      assert.equal(denied.status, 403);
    }
  }
  const leadRead = await askTool(s, people.academic, "get_lead", { id: lead });
  assert.ok(!leadRead.data.error);
  assert.ok(leadRead.advertised.includes("search_leads"));
  assert.ok(!JSON.stringify(s.modelCalls).includes("线索张晴"));
  grant(s, "leads", 0);
  const restricted = ok(await request(s, "assistant/status", "GET", undefined, people.academic));
  assert.ok(!restricted.actions.includes("lead_triage"));
  assert.deepEqual(restricted.forms, []);
  assert.deepEqual((await askTool(s, people.academic, "get_lead", { id: lead })).data, { error: "无权限或不存在" });
  for (const role of ["external_consultant", "teacher", "student"]) {
    const token = await linkedToken(s, role);
    for (const path of ["status", "queue"]) ok(await request(s, "assistant/" + path, "GET", undefined, token), 403);
    for (const path of ["run", "chat", "feedback"]) assert.equal((await assistant(s, path, {}, crypto.randomUUID(), token)).status, 403);
  }
}));

test("收款工具北京月界、50笔展示与完整分位合计；单个财务子接口403不阻断其余可读数据", async () => {
  const policy = { modules: { tuition: true, reports: true }, settings: {}, rights: [] };
  const aliases = new AssistantAliases();
  aliases.add("student", "stu_test", "覃朔衡");
  const rows = Array.from({ length: 52 }, (_, i) => ({ id: "pay_" + i, student_id: "stu_test", student_name: "覃朔衡", amount: i === 0 ? 0.1 : 0.2, paid_at: "2026-11-01" }));
  rows.push({ amount: 0.3, paid_at: Date.parse("2026-10-31T16:00Z") }, { amount: 0.4, paid_at: "2026-11-30T15:59:59Z" }, { amount: 99, paid_at: "2026-11-30T16:00Z" });
  const c = { user: { roles: ["supervisor"] }, policy, aliases, called: [], bytes: 0, status: () => {}, io: { pages: async () => rows, read: async path => path.startsWith("c3/receipts") ? { metrics: { total_amount: 0.3, payment_count: 2, due_amount: 999 }, items: [] } : null } };
  const result = await callTool("list_month_payments", { month: "2026-11" }, c);
  assert.equal(result.payment_count, 54);
  assert.equal(result.items.length, 50);
  assert.equal(result.total_amount, 11);
  assert.ok(!JSON.stringify(result).includes("覃朔衡"));
  c.bytes = 0;
  const month = await callTool("get_finance_month", { month: "2026-11" }, c);
  assert.equal(month.receipts_summary.total_amount, 0.3);
  assert.equal(month.report_summary, null);
  assert.equal(month.settlement, null);
  const dimensions = Object.fromEntries(["courses", "students", "teachers"].map(key => [key,
    Array.from({ length: 100 }, (_, i) => ({ id: key + i, name: "超长维度".repeat(25), earned_amount: 0.3, units: 1 }))]));
  c.io.read = async path => path.startsWith("c3/report/earned")
    ? { items: Array(1000).fill({ note: "逐课明细不可入包" }), dimensions }
    : path.startsWith("c3/report?") ? { tuition_amount: 0, earned_amount: null, trend: Array(1000).fill("趋势不可入包") }
    : path.startsWith("c3/receipts") ? { total: 200, metrics: { total_amount: 0, payment_count: 0 }, items: Array(50).fill({ student_name: "覃朔衡", due_amount: 100 }) } : null;
  c.bytes = 0;
  const compact = await callTool("get_finance_month", { month: "2026-11" }, c);
  assert.equal(compact.earned_dimensions.students.total, 100);
  assert.equal(compact.earned_dimensions.students.items.length, 5);
  assert.equal(compact.receipts_summary.due_item_count, 200);
  assert.equal(compact.due_items.length, 5);
  assert.ok(Buffer.byteLength(JSON.stringify(compact)) < 8000);
  assert.ok(!JSON.stringify(compact).includes("不可入包"));
  assert.equal(compact.report_summary.earned_amount, null);
  assert.equal(compact.receipts_summary.total_amount, 0);
  const zero = await closeFacts("2026-11", c);
  assert.equal(zero.receipt_total_amount, 0);
  assert.match(closeMarkdown(zero), /实收总额：0 元/);
  c.io.read = async path => path.startsWith("c3/report?") ? { tuition_amount: 12.34 } : null;
  assert.equal((await closeFacts("2026-11", c)).receipt_total_amount, 12.34);
  c.io.read = async () => null;
  assert.deepEqual(await callTool("get_finance_month", { month: "2026-11" }, c), { error: "无权限或不存在" });
  const facts = await closeFacts("2026-11", c);
  assert.equal(facts.receipt_total_amount, null);
  assert.equal(facts.receipt_payment_count, null);
  assert.equal(facts.earned_amount, null);
  assert.ok(!closeMarkdown(facts).includes("实收总额：0"));
});


test("收款核对队列按tuition.read放行财务和获授权教务，收权后即时隐藏", async () => {
  const paths = [];
  const io = { read: async path => {
    paths.push(path);
    return { items: [], counts: { payment_check: { active: 7 } } };
  } };
  for (const [role, rights, expected] of [
    ["finance", [], 7], ["academic", [], 0],
    ["academic", [{ role: "academic", module: "tuition", action: "read", allowed: 1 }], 7],
    ["finance", [{ role: "finance", module: "tuition", action: "read", allowed: 0 }], 0],
  ]) {
    paths.length = 0;
    const queue = await assistantQueue(io, { roles: [role] }, { modules: { tuition: true }, settings: {}, rights });
    assert.equal(queue.totals.payment_check, expected);
    assert.equal(paths.some(path => path.includes("type=payment_check")), expected > 0);
  }
});
