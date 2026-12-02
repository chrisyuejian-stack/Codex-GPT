import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { historicalDatabase } from "./fixtures-historical.mjs";
test("0036 在完整0035旧库中仅增加三列，保留所有历史行、默认值、索引与触发器", async () => {
  const db = await historicalDatabase(35);
  try {
    db.exec(`INSERT INTO tenants(id,slug,name,type,city,status,staff_seat_limit,student_seat_limit,created_at,created_by,updated_at,updated_by) VALUES('old','old','旧机构','其他','','active',10,20,1,'old',1,'old');
    INSERT INTO students(tenant_id,id,name,created_at,created_by,updated_at,updated_by) VALUES('old','student','学员',1,'old',1,'old');
    INSERT INTO teachers(tenant_id,id,name,created_at,created_by,updated_at,updated_by) VALUES('old','teacher','老师',1,'old',1,'old');
    INSERT INTO users(tenant_id,id,name,phone_hmac,phone_enc,phone_last4,roles,salt,digest,created_at,created_by,updated_at,updated_by) VALUES('old','user','主管','hmac','encrypted','1111','["supervisor"]','salt','digest',1,'old',1,'old');`);
    const names = ["students", "teachers", "users"],
      before = Object.fromEntries(
        names.map((t) => [t, db.prepare("SELECT * FROM " + t).all()]),
      );
    const objects = db
      .prepare(
        "SELECT type,name,sql FROM sqlite_master WHERE type IN ('trigger','index','view') ORDER BY type,name",
      )
      .all();
    await db.exec(
      await readFile(
        "migrations/0036_student_view_and_external_consultant.sql",
        "utf8",
      ),
    );
    for (const t of names)
      for (const row of before[t]) {
        const after = db
          .prepare("SELECT * FROM " + t + " WHERE id=?")
          .get(row.id);
        for (const k of Object.keys(row))
          assert.equal(after[k], row[k], t + "." + k);
      }
    assert.equal(
      db.prepare("SELECT view_options FROM students").get().view_options,
      null,
    );
    assert.equal(
      db.prepare("SELECT scope_campus FROM users").get().scope_campus,
      "",
    );
    assert.equal(
      db.prepare("SELECT campuses FROM teachers").get().campuses,
      "[]",
    );
    assert.deepEqual(
      db
        .prepare(
          "SELECT type,name,sql FROM sqlite_master WHERE type IN ('trigger','index','view') ORDER BY type,name",
        )
        .all(),
      objects,
    );
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});
