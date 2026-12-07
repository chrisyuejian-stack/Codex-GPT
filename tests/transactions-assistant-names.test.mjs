import test from "node:test";
import assert from "node:assert/strict";
import { request, mutate, pack, lesson, details, status, accountToken } from "./fixtures-credit.mjs";
import { school, ok, assistant, event, model } from "./assistant-fixtures.mjs";
import { teacherToken, proposal } from "./fixtures-mobile.mjs";
import { AssistantAliases } from "../src/server/assistant-alias.js";
import { buildAliasIndex, boundedTool } from "../src/server/assistant-tools.js";
import { filterAssistantOutput } from "../src/server/assistant-output.js";
import { assistantQueue } from "../src/server/assistant-queue.js";

async function atSchool(fn) {
  const old = Date.now;
  Date.now = () => Date.parse("2026-11-10T15:00:00+08:00");
  try { await school(fn); } finally { Date.now = old; }
}
async function context(s) {
  const c = { r: s.r, aliases: new AssistantAliases(), user: { ...s.user, roles: ["supervisor"] }, policy: await s.r.policy(), bytes: 0, called: [], status: () => {} };
  await buildAliasIndex(c);
  return c;
}
function restore(c, data, student, teacher, denied) {
  const scrubbed = boundedTool(data, c);
  assert.ok(!JSON.stringify(scrubbed).includes("王一然"));
  assert.ok(!JSON.stringify(scrubbed).includes("李嘉文"));
  const studentCode = c.aliases.entry(student).code, teacherCode = c.aliases.entry(teacher).code;
  const deniedCode = c.aliases.entry(denied).code;
  assert.ok(c.aliases.seen.has(studentCode), JSON.stringify(data));
  assert.ok(c.aliases.seen.has(teacherCode), JSON.stringify(data));
  assert.ok(!c.aliases.seen.has(deniedCode));
  const output = filterAssistantOutput(`09:00 钢琴（学员${studentCode}，老师${teacherCode}），[[${studentCode}]] [[${teacherCode}]]，未核对：[[${deniedCode}]] 学员${deniedCode}`, c);
  assert.match(output.markdown, /王一然/);
  assert.match(output.markdown, /李嘉文/);
  assert.ok(!output.markdown.includes("沈不见"));
  assert.deepEqual(new Set(output.refs.map(r => r.id)), new Set([student, teacher]));
  return output;
}

test("历史销课、撤回和软删参课行均能关联课次；购买流水回退包课程，学生视角共用同一查询", () => atSchool(async s => {
  const packageId = await pack(s);
  const id = await lesson(s, "2026-11-10T09:00", [s.students[0]]);
  ok(await status(s, id, "completed"));
  const expected = { course_name: "班课", package_course_name: "班课", lesson_id: id, lesson_start_at: "2026-11-10T09:00+08:00", teacher_name: "教师", attendance: "attended" };
  const read = async () => ok(await request(s, "credits/transactions?student_id=" + s.students[0])).items;
  let items = await read();
  const original = items.find(x => x.type === "consume");
  assert.equal(original.delta, -1);
  for (const [key, value] of Object.entries(expected)) assert.equal(original[key], value, key);
  const buy = items.find(x => x.type === "purchase");
  assert.equal(buy.course_name, "班课");
  assert.equal(buy.lesson_id, null);
  const preview = ok(await request(s, "c3/students/" + s.students[0] + "/student-view")).preview.package_transactions;
  const shown = preview.find(x => x.id === original.id);
  for (const [key, value] of Object.entries(expected)) assert.equal(shown[key], value, key);
  const alternate = await s.create("course_types", { name: "钢琴实课", category_id: s.cat, format: "group", capacity: 40 });
  s.f.db.raw.prepare("UPDATE lessons SET course_type_id=? WHERE tenant_id=? AND id=?").run(alternate, s.t.id, id);
  const actual = (await read()).find(x => x.id === original.id);
  assert.equal(actual.course_name, "钢琴实课");
  assert.equal(actual.package_course_name, "班课");
  s.f.db.raw.prepare("UPDATE lessons SET course_type_id=? WHERE tenant_id=? AND id=?").run(s.type, s.t.id, id);
  const student = await accountToken(s, ["student"], s.students[0]);
  const self = ok(await request(s, "credits/transactions", "GET", undefined, student.token)).items;
  assert.equal(self.find(x => x.id === original.id).lesson_id, id);
  assert.ok(self.every(x => x.student_id === s.students[0]));
  let d = await details(s, id);
  ok(await mutate(s, "credits/lessons/" + id + "/undo", { lesson_version: d.version }));
  // All old rows remain append-only; metadata is derived at read time.
  s.f.db.raw.prepare("UPDATE lesson_participants SET deleted_at=? WHERE tenant_id=? AND lesson_id=?").run(Date.now(), s.t.id, id);
  items = await read();
  for (const row of items.filter(x => x.participant_id === original.participant_id)) {
    assert.equal(row.lesson_id, id);
    assert.equal(row.course_name, "班课");
    assert.equal(row.teacher_name, "教师");
    assert.equal(row.attendance, "planned");
    assert.equal(row.lesson_start_at, expected.lesson_start_at);
  }
  assert.ok(items.some(x => x.type === "reversal" || x.delta > 0 && x.participant_id));
  assert.equal(items.find(x => x.id === original.id).delta, -1);
  assert.equal(items.find(x => x.id === original.id).package_id, packageId);
  const page = ok(await request(s, "credits/transactions?student_id=" + s.students[0] + "&offset=1")).items;
  assert.deepEqual(page.map(x => x.id), items.slice(1).map(x => x.id));
  const single = ok(await request(s, "credits/transactions/" + original.id)).record;
  assert.equal(single.lesson_id, id);
}));

test("c2/home、schedule、c2/unchecked、点名收件箱及队列经过D3后完整还原学员/老师姓名与refs", () => atSchool(async s => {
  s.f.db.raw.prepare("UPDATE students SET name=? WHERE id=?").run("王一然", s.students[0]);
  s.f.db.raw.prepare("UPDATE students SET name=? WHERE id=?").run("沈不见", s.students[1]);
  s.f.db.raw.prepare("UPDATE teachers SET name=? WHERE id=?").run("李嘉文", s.teacher);
  const lid = await lesson(s, "2026-11-10T09:00", [s.students[0]]);
  for (const path of ["c2/home", "schedule?from=2026-11-10&to=2026-11-11", "c2/unchecked", "todo/inbox?scope=all&type=attendance"]) {
    const data = ok(await request(s, path));
    const rows = data.lessons ?? data.items;
    assert.ok(rows.some(x => x.id === lid || x.primary_action?.lesson_id === lid));
    // Unrelated free text cannot grant access, even to a known name or exact ID.
    data.note = "沈不见 " + s.students[1];
    data.public_text = "学员S999";
    restore(await context(s), data, s.students[0], s.teacher, s.students[1]);
    if (path.startsWith("c2/home")) assert.equal(data.lessons[0].teacher_id, s.teacher);
    if (path.startsWith("todo/")) {
      assert.equal(rows[0].title, "班课 · 李嘉文");
      assert.deepEqual(rows[0].student_names, ["王一然"]);
      assert.deepEqual(rows[0].student_ids, [s.students[0]]);
      assert.equal(rows[0].teacher_id, s.teacher);
    }
  }
  const c = await context(s);
  const queue = await assistantQueue({ read: async path => {
    const r = await request(s, path); return r.status === 200 ? r.body : null;
  } }, c.user, c.policy);
  assert.deepEqual(queue.items.find(x => x.kind === "attendance").student_names, ["王一然"]);
  restore(c, queue, s.students[0], s.teacher, s.students[1]);
  // The teacher-submitted confirmation branch carries the same safe summary.
  s.teacherAccount = await teacherToken(s);
  await s.r.saveSetting("teacher_self_checkin", true, s.user);
  s.lid = lid;
  ok(await proposal(s));
  const pending = ok(await request(s, "todo/inbox?scope=all&type=attendance"));
  assert.equal(pending.items[0].subtype, "confirm");
  assert.deepEqual(pending.items[0].student_ids, [s.students[0]]);
  restore(await context(s), pending, s.students[0], s.teacher, s.students[1]);
}));

test("真实助手get_today/get_schedule/get_todo工具回答保留已授权姓名，原始姓名/ID不出站", () => atSchool(async s => {
  s.f.db.raw.prepare("UPDATE students SET name=? WHERE id=?").run("王一然", s.students[0]);
  s.f.db.raw.prepare("UPDATE teachers SET name=? WHERE id=?").run("李嘉文", s.teacher);
  await lesson(s, "2026-11-10T09:00", [s.students[0]]);
  for (const [name, args] of [["get_today", {}], ["get_schedule", { from: "2026-11-10", to: "2026-11-11" }], ["get_todo", {}]]) {
    model(s, (req, n) => {
      if (n === 1) return { tool_calls: [{ id: "read", function: { name, arguments: JSON.stringify(args) } }] };
      const data = req.messages.at(-1).content;
      const student = data.match(/学员(S\d+)/)?.[1], teacher = data.match(/老师(T\d+)/)?.[1];
      assert.ok(student && teacher, data);
      return { content: `09:00 班课：学员${student}，老师${teacher}。[[${student}]] [[${teacher}]]` };
    });
    const result = await assistant(s);
    assert.ok(event(result, "done"), result.text);
    assert.match(event(result, "answer").markdown, /王一然/);
    assert.match(event(result, "answer").markdown, /李嘉文/);
    assert.deepEqual(new Set(event(result, "refs").refs.map(x => x.id)), new Set([s.students[0], s.teacher]));
    for (const text of ["王一然", "李嘉文", s.students[0], s.teacher]) assert.ok(!JSON.stringify(s.modelCalls).includes(text));
    assert.match(s.modelCalls[0].messages[0].content, /最多不超过5列/);
    assert.match(s.modelCalls[0].messages[0].content, /时间、课程、学员、老师/);
  }
}));
