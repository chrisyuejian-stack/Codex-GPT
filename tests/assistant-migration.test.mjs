import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { historicalDatabase } from "./fixtures-historical.mjs";

test("0037 在真实0036库上新增反馈及审计列，旧AI记录保值、默认空元数据、审计不可修改", async () => {
  const db = await historicalDatabase(36);
  try {
    db.exec(`INSERT INTO tenants(id,slug,name,type,city,status,staff_seat_limit,student_seat_limit,created_at,created_by,updated_at,updated_by) VALUES('old','old','旧机构','其他','','active',10,20,1,'old',1,'old');
   INSERT INTO ai_usage(tenant_id,id,user_id,date,tool,action,tier,model,duration_ms,result,created_at) VALUES('old','audit','user','2026-12-01','settings','propose','fast','deepseek-chat',1,'ok',1);`);
    const before = { ...db.prepare("SELECT * FROM ai_usage").get() },
      objects = db
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE type IN ('trigger','view') ORDER BY name",
        )
        .all();
    db.exec(await readFile("migrations/0037_assistant_feedback.sql", "utf8"));
    const row = db.prepare("SELECT * FROM ai_usage").get();
    for (const key of Object.keys(before)) assert.equal(row[key], before[key]);
    assert.equal(row.tools_json, "[]");
    assert.equal(row.input_hash, "");
    assert.equal(row.assistant_cards, "[]");
    assert.ok(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE name='assistant_feedback_by_time'",
        )
        .get(),
    );
    assert.deepEqual(
      db
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE type IN ('trigger','view') ORDER BY name",
        )
        .all(),
      objects,
    );
    assert.throws(
      () => db.exec("UPDATE ai_usage SET tools_json='[\"evil\"]'"),
      /ai_usage_immutable/,
    );
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});
