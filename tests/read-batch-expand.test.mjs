import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./support.mjs";
import { setup, request, pack, lesson, accountToken } from "./fixtures-credit.mjs";
import { validateReadPaths } from "../src/server/read-batch.js";

// 2026-11-20 扩充的 read-batch 白名单：逐条核对
// 1) 批量里与单独请求的状态码、内容一致；2) 批量本身不产生额外写入；3) 无权限时批量里同样拒绝。
const strip = (value) => {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !["generated_at"].includes(k))
        .map(([k, v]) => [k, strip(v)]),
    );
  return value;
};
const changes = (s) => s.f.db.raw.prepare("SELECT total_changes() n").get().n;

test("read-batch 扩充：新加入的只读路径批量与单独请求一致、无额外写入、权限同样生效", async () => {
  const f = await fixture();
  try {
    const s = { ...(await setup(f, 2)), f };
    await pack(s, s.students[0], 5);
    const lessonId = await lesson(s, "2026-11-03T09:00", [s.students[0]]);
    const paths = [
      "todo/inbox?scope=all&limit=20",
      "todo/followups?done=all&scope=all",
      "tools/leads?offset=0",
      "tools/followup_tasks?offset=0",
      "tools/classes?offset=0",
      "c3/leads-summary",
      "c3/report?month=2026-11",
      "c3/report/earned?month=2026-11",
      "c3/receipts?month=2026-11",
      "c3/costs-summary?month=2026-11",
      "c3/teachers",
      "finance/payroll?month=2026-11",
      "finance/settlement?month=2026-11",
      "finance/costs",
      "finance/rates",
      "schedule-next",
      "data/student_schedule_blocks",
      "settings/brand",
      "accounts?offset=0",
      "logs?offset=0",
      "teacher/today",
      "lessons/" + lessonId + "/review",
      "students/" + s.students[0] + "/fixed-rules",
      "c3/students/" + s.students[0] + "/student-view",
    ];
    for (let i = 0; i < paths.length; i += 12) validateReadPaths(paths.slice(i, i + 12));
    const tokens = [
      ["supervisor", s.token],
      ["academic", (await accountToken(s, ["academic"])).token],
      ["finance", (await accountToken(s, ["finance"])).token],
    ];
    for (const [role, token] of tokens) {
      const single = {};
      for (const path of paths) single[path] = await request(s, path, "GET", undefined, token);
      // 基线：一个原有白名单路径的批量请求产生的写入（会话活动时间等）。
      let before = changes(s);
      assert.equal((await request(s, "read-batch", "POST", { paths: ["data/teachers"] }, token)).status, 200);
      const baseline = changes(s) - before;
      for (let i = 0; i < paths.length; i += 12) {
        const group = paths.slice(i, i + 12);
        before = changes(s);
        const batch = await request(s, "read-batch", "POST", { paths: group }, token);
        assert.equal(batch.status, 200, role + " " + batch.text);
        assert.ok(changes(s) - before <= baseline, role + " 批量读取不应产生额外写入：" + group.join(","));
        batch.body.results.forEach((r, k) => {
          const path = group[k],
            one = single[path];
          assert.equal(r.status, one.status, role + " 状态一致：" + path);
          if (one.status === 200) assert.deepEqual(strip(r.body), strip(one.body), role + " 内容一致：" + path);
        });
      }
      // 主管至少能读到这些路径（老师今日汇总只给老师，主管 403）。
      if (role === "supervisor")
        for (const path of paths)
          assert.equal(single[path].status, path === "teacher/today" ? 403 : 200, path + " " + single[path].text);
    }
    // 带 ID 的路径只接受服务器生成的 ID 格式。
    for (const bad of ["renewal-brand", "lessons/../review", "lessons/les_1/review", "students/x/fixed-rules", "settings/ai", "backups"])
      assert.throws(() => validateReadPaths([bad]), bad);
  } finally {
    f.restore();
  }
});

test("read-batch 白名单：精确校验前后端精确名单与动态正则完全一致", async () => {
  const { readFile } = await import("node:fs/promises");
  const app = await readFile("src/tenant/app.js", "utf8");
  const server = await readFile("src/server/read-batch.js", "utf8");
  const fe = new Function(app.slice(app.indexOf("const BATCH_EXACT"), app.indexOf("let batchOff")) + ";return {BATCH_EXACT,BATCH_PATTERN};")();
  const be = new Function(server.slice(server.indexOf("const exact"), server.indexOf("export function")) + ";return {exact,patterns};")();
  assert.deepEqual([...fe.BATCH_EXACT].sort(), [...be.exact].sort());
  assert.equal(fe.BATCH_PATTERN.source, be.patterns.source);
});

// 后端先行动态路径：精确记录唯一新增路径，原动态正则与前端继续完全一致。
test("0036 read-batch 学生视角动态路径精确校验",()=>{
  validateReadPaths(["c3/students/stu_0123456789abcdef01234567/student-view"]);
  for(const path of ["c3/students/x/student-view/extra","c3/students/x/student-view#fragment","c3/students/x/student-view ","c3/students//student-view"])
    assert.throws(()=>validateReadPaths([path]));
});

test('0037 助手只读路径扩展与单独请求逐条一致，原权限不扩大',async()=>{
 const f=await fixture();try {
  const s={...await setup(f,1),f},lead=await request(s,'tools/leads','POST',{name:'助手测试线索',phone:'13900009999',stage:'new'});assert.equal(lead.status,200,lead.text);
  const paths=['credits/transactions?student_id='+s.students[0],'tools/leads/'+lead.body.id,'tools/leads/'+lead.body.id+'/followups','data/teachers/'+s.teacher];
  for(const token of [s.token,(await accountToken(s,['consultant'])).token]) {
   const singles=await Promise.all(paths.map(p=>request(s,p,'GET',undefined,token))),batch=await request(s,'read-batch','POST',{paths},token);assert.equal(batch.status,200,batch.text);
   for(let i=0;i<paths.length;i++){assert.equal(batch.body.results[i].status,singles[i].status);assert.deepEqual(batch.body.results[i].body,singles[i].body);}
  }
 }finally{f.restore();}
});
