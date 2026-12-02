import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./support.mjs";
import {
  setup,
  request,
  accountToken,
  lesson,
  pack,
  details,
  mutate,
} from "./fixtures-credit.mjs";
import { b64, bytes, sha, randomId } from "../src/server/core.js";
import { effectiveStudentView } from "../src/server/student-view-options.js";
import { can } from "../src/server/permissions.js";
import { assertCampusChanges } from "../src/server/campus-scope.js";
const ok = (r, status = 200) => {
  assert.equal(r.status, status, r.text);
  return r.body;
};
async function school(fn) {
  const f = await fixture();
  try {
    await fn({ ...(await setup(f, 3, "campus36")), f });
  } finally {
    f.restore();
  }
}
async function external(s, campus = "杭州") {
  const created = ok(
    await request(s, "accounts", "POST", {
      name: "杭州外部顾问",
      phone: "13888889999",
      roles: ["external_consultant"],
      scope_campus: campus,
    }),
    201,
  );
  s.f.db.raw
    .prepare("UPDATE users SET must_change=0 WHERE id=?")
    .run(created.id);
  const user = await s.r.user(created.id),
    token = b64(bytes(32));
  await s.r.createSession(await sha(token), user, {
    ip: "test",
    ua: "scope36",
  });
  return { id: user.id, token };
}
async function campusSchool(s) {
  ok(
    await request(s, "data/teachers/" + s.teacher, "PATCH", {
      version: 1,
      campuses: ["杭州", "线上", "杭州"],
    }),
  );
  ok(
    await request(s, "data/locations/" + s.room, "PATCH", {
      version: 1,
      campus: "杭州",
    }),
  );
  const otherRoom = await s.create("locations", {
    name: "北京教室",
    campus: "北京",
    capacity: 40,
  });
  const otherTeacher = await s.create("teachers", {
    name: "北京老师",
    campuses: ["北京"],
    phone: "13812345678",
  });
  const local = await lesson(s, "2026-12-05T09:00", [s.students[0]]);
  const mixed = ok(
    await request(s, "data/lessons", "POST", {
      start_at: "2026-12-06T09:00",
      teacher_id: otherTeacher,
      course_type_id: s.type,
      location_id: otherRoom,
      unit_minutes: 45,
      units: 1,
      student_ids: [s.students[0], s.students[1]],
    }),
  ).id;
  const hidden = ok(
    await request(s, "data/lessons", "POST", {
      start_at: "2026-12-07T09:00",
      teacher_id: otherTeacher,
      course_type_id: s.type,
      location_id: otherRoom,
      unit_minutes: 45,
      units: 1,
      student_ids: [s.students[2]],
    }),
  ).id;
  const online = ok(
    await request(s, "data/lessons", "POST", {
      start_at: "2026-12-08T09:00",
      teacher_id: s.teacher,
      course_type_id: s.type,
      mode: "online",
      unit_minutes: 45,
      units: 1,
      student_ids: [s.students[0]],
    }),
  ).id;
  const onlineMixed = ok(
    await request(s, "data/lessons", "POST", {
      start_at: "2026-12-09T09:00",
      teacher_id: s.teacher,
      course_type_id: s.type,
      mode: "online",
      unit_minutes: 45,
      units: 1,
      student_ids: [s.students[0], s.students[1]],
    }),
  ).id;
  return {
    otherRoom,
    otherTeacher,
    local,
    mixed,
    hidden,
    online,
    onlineMixed,
    ...(await external(s)),
  };
}

test("0036 学员显示：继承、显式覆盖、模块禁用、真实 403 与批量读取", () =>
  school(async (s) => {
    const student = await accountToken(s, ["student"], s.students[0]);
    let me = ok(await request(s, "me", "GET", undefined, student.token));
    assert.deepEqual(me.student_view, {
      schedule: true,
      comments: true,
      balance: true,
      payments: false,
    });
    const path = "c3/students/" + s.students[0] + "/student-view";
    let view = ok(await request(s, path));
    assert.equal(view.version, 1);
    assert.equal(view.view_options.schedule, null);
    for (const role of ["finance", "student"]) {
      const token =
        role === "student"
          ? student.token
          : (await accountToken(s, [role])).token;
      ok(await request(s, path, "GET", undefined, token), 403);
      ok(await request(s, path, "PUT", { view_options: {} }, token), 403);
    }
    const consultant = await accountToken(s, ["consultant"]);
    ok(await request(s, path, "GET", undefined, consultant.token));
    for (const options of [
      { oops: false },
      { schedule: 0 },
      '{"schedule":false}',
      [],
      { payments: "yes" },
    ])
      ok(await request(s, path, "PUT", { view_options: options }), 400);
    view = ok(
      await request(
        s,
        path,
        "PUT",
        {
          version: 1,
          view_options: {
            schedule: false,
            comments: false,
            balance: false,
            payments: true,
          },
        },
        consultant.token,
      ),
    );
    assert.equal(view.version, 2);
    ok(await request(s, path, "PUT", { version: 1, view_options: {} }), 409);
    me = ok(await request(s, "me", "GET", undefined, student.token));
    assert.deepEqual(me.student_view, {
      schedule: false,
      comments: false,
      balance: false,
      payments: true,
    });
    const paths = [
      "schedule?from=2026-12-01&to=2026-12-08",
      "schedule-next",
      "student/comments",
      "c3/student-comments",
      "credits/packages",
    ];
    for (const p of paths)
      ok(await request(s, p, "GET", undefined, student.token), 403);
    ok(await request(s, "credits/payments", "GET", undefined, student.token));
    const batch = ok(
      await request(s, "read-batch", "POST", { paths }, student.token),
    );
    assert.ok(JSON.stringify(batch).includes("403"));
    const staffBatch = ok(
      await request(s, "read-batch", "POST", { paths: [path] }),
    );
    assert.ok(JSON.stringify(staffBatch).includes("effective_view"));
    assert.ok(
      s.f.db.raw
        .prepare("SELECT COUNT(*) n FROM audit_log WHERE action='student_view'")
        .get().n >= 1,
    );
    const policy = {
      modules: {
        schedule: false,
        comments: true,
        packages: true,
        tuition: true,
      },
      settings: { student_view_payments: false },
    };
    assert.equal(
      effectiveStudentView(policy, { schedule: true, payments: true }).schedule,
      false,
    );
    assert.equal(
      can(
        {
          roles: ["student"],
          student_id: "x",
          student_view: {
            schedule: false,
            comments: false,
            balance: false,
            payments: false,
          },
        },
        policy,
        "comments",
        "read",
        { student_id: "x" },
      ),
      false,
    );
  }));

test("0036 账号校区：角色独占、创建/修改校验与 publicUser 标签", () =>
  school(async (s) => {
    for (const data of [
      { roles: ["external_consultant"] },
      { roles: ["external_consultant", "consultant"], scope_campus: "杭州" },
      { roles: ["consultant"], scope_campus: "杭州" },
      { roles: ["external_consultant"], scope_campus: "x".repeat(51) },
      {
        roles: ["external_consultant"],
        scope_campus: "杭州",
        student_id: s.students[0],
      },
    ])
      ok(
        await request(s, "accounts", "POST", {
          name: "测试",
          phone: "13888889998",
          ...data,
        }),
        400,
      );
    const ext = await external(s);
    const user = ok(await request(s, "me", "GET", undefined, ext.token)).user;
    assert.equal(user.scope_campus, "杭州");
    ok(
      await request(s, "accounts/" + ext.id, "PATCH", {
        name: "外部",
        roles: ["external_consultant"],
        scope_campus: " ",
        active: true,
        version: 1,
      }),
      400,
    );
    ok(
      await request(s, "accounts/" + ext.id, "PATCH", {
        name: "外部",
        roles: ["external_consultant"],
        scope_campus: "苏州",
        active: true,
        version: 1,
      }),
    );
    ok(await request(s, "me", "GET", undefined, ext.token), 401); // 修改账号范围会撤销旧会话
    const token = b64(bytes(32));
    await s.r.createSession(await sha(token), await s.r.user(ext.id), {
      ip: "test",
      ua: "changed",
    });
    assert.equal(
      ok(await request(s, "me", "GET", undefined, token)).user.scope_campus,
      "苏州",
    );
    assert.deepEqual(
      ok(
        await request(s, "data/teachers/" + s.teacher, "PATCH", {
          version: 1,
          campuses: ["杭州", "线上", "杭州"],
        }),
      ).committed,
      true,
    );
    assert.deepEqual(
      ok(await request(s, "data/teachers/" + s.teacher)).record.campuses,
      ["杭州", "线上"],
    );
    for (const campuses of ["杭州", [null], [""], ["x".repeat(51)]])
      ok(
        await request(s, "data/teachers/" + s.teacher, "PATCH", {
          version: 2,
          campuses,
        }),
        400,
      );
  }));

test("0036 外部顾问：可见档案、混合课只读、明文手机号、禁止财务及所有旁路", () =>
  school(async (s) => {
    const c = await campusSchool(s);
    ok(
      await request(s, "data/students/" + s.students[0], "PATCH", {
        version: 1,
        phone: "13800001234",
        parent_phone: "13900005678",
      }),
    );
    ok(
      await request(s, "data/students/" + s.students[1], "PATCH", {
        version: 1,
        phone: "13800009999",
      }),
    );
    const call = (path, method = "GET", data) =>
      request(s, path, method, data, c.token);
    const students = ok(await call("c2/students")).items;
    assert.equal(students.length, 1);
    assert.equal(students[0].phone, "13800001234");
    assert.equal(students[0].parent_phone, "13900005678");
    assert.equal(ok(await call("c2/students?q=1234")).total, 1);
    assert.equal(ok(await call("c2/students?q=9999")).total, 0);
    const phone = ok(await call("students/" + s.students[0] + "/phone"));
    assert.equal(phone.parent_phone, "13900005678");
    ok(await call("c2/students/" + s.students[1]), 404);
    ok(await call("data/students/" + s.students[1]), 404);
    ok(await call("students/" + s.students[1] + "/phone"), 404);
    const teachers = ok(await call("data/teachers")).items;
    assert.equal(teachers.length, 1);
    assert.deepEqual(teachers[0].campuses, ["杭州", "线上"]);
    assert.ok(!JSON.stringify(teachers).includes("phone"));
    assert.equal(ok(await call("data/locations")).items.length, 1);
    const lessons = ok(
      await call("schedule?from=2026-12-01&to=2026-12-15"),
    ).items;
    assert.deepEqual(
      new Set(lessons.map((l) => l.id)),
      new Set([c.local, c.mixed, c.online, c.onlineMixed]),
    );
    assert.equal(lessons.find((l) => l.id === c.mixed).campus_editable, false);
    assert.equal(lessons.find((l) => l.id === c.online).campus_editable, true);
    assert.equal(
      lessons.find((l) => l.id === c.onlineMixed).campus_editable,
      false,
    );
    assert.deepEqual(lessons.find((l) => l.id === c.mixed).student_ids, [
      s.students[0],
    ]);
    ok(await call("data/lessons/" + c.hidden), 404);
    for (const path of [
      "credits/packages",
      "credits/payments",
      "data/packages",
      "finance/payroll",
      "c3/report",
      "export?kind=report",
      "tools/leads",
      "schedule-templates",
      "data/schedule_templates",
      "data/schedule_enrollments",
      "c3/students/" + s.students[0] + "/student-view",
    ])
      ok(await call(path), 403);
    for (const [path, method, data] of [
      [
        "data/lessons/" + c.mixed,
        "PATCH",
        { version: 1, start_at: "2026-12-06T11:00" },
      ],
      ["data/lessons/" + c.onlineMixed, "DELETE"],
      [
        "credits/lessons/" + c.local + "/undo",
        "POST",
        { lesson_version: 1, operation_id: randomId("op") },
      ],
      [
        "c3/students/" + s.students[0] + "/student-view",
        "PUT",
        { view_options: {} },
      ],
      ["templates/generate", "POST", {}],
    ])
      ok(await call(path, method, data), 403);
    const full = JSON.stringify({ students, lessons, teachers });
    for (const key of [
      "balance",
      "package_count",
      "debt_units",
      "available_units",
      "paid_amount",
      "due_amount",
      "due_unresolved",
      "course_names",
      "unit_price",
      "override_rate",
      "locked_rate",
      "teacher_paid",
    ])
      assert.ok(!full.includes('"' + key + '"'), key);
  }));

test("0036 外部顾问：单节排课、改课、点名与极小课时包 DTO；沿用 0035 与全机构冲突", () =>
  school(async (s) => {
    const c = await campusSchool(s);
    await pack(s, s.students[0]);
    const call = (path, method = "GET", data) =>
      request(s, path, method, data, c.token);
    const review = ok(await call("lessons/" + c.local + "/review"));
    assert.ok(review.campus_editable);
    assert.equal(review.participants[0].packages.length, 1);
    assert.deepEqual(
      Object.keys(review.participants[0].packages[0]).sort(),
      [
        "id",
        "course_type_id",
        "course_name",
        "remaining_units",
        "valid_to",
      ].sort(),
    );
    const input = {
      start_at: "2026-12-12T09:00",
      teacher_id: s.teacher,
      course_type_id: s.type,
      location_id: s.room,
      unit_minutes: 45,
      units: 0.5,
      student_ids: [s.students[0]],
    };
    for (const patch of [
      { student_ids: [s.students[1]] },
      { teacher_id: c.otherTeacher },
      { assistant_id: c.otherTeacher },
      { location_id: c.otherRoom },
      { override_rate: 1 },
      { force: true },
    ])
      ok(await call("data/lessons", "POST", { ...input, ...patch }), 403);
    const made = ok(await call("data/lessons", "POST", input));
    assert.ok(made.committed);
    let d = await details(s, made.id);
    assert.equal(d.duration, 23);
    assert.equal(d.unit_minutes, 45);
    const conflict = ok(
      await call("data/lessons", "POST", {
        ...input,
        start_at: "2026-12-07T09:00",
        teacher_id: s.teacher,
        location_id: s.room,
        student_ids: [s.students[0]],
        units: 1,
      }),
    ); // 教室/老师不同，无重叠学员，可正常排
    assert.ok(conflict.committed);
    const same = ok(await call("data/lessons", "POST", input));
    assert.equal(same.committed, false);
    assert.ok(same.conflicts.length);
    ok(
      await call("data/lessons/" + made.id, "PUT", {
        version: d.version,
        start_at: "2026-12-12T11:00",
      }),
    );
    d = await details(s, made.id);
    const result = ok(
      await call("credits/lessons/" + made.id + "/attendance", "POST", {
        operation_id: randomId("op"),
        lesson_version: d.version,
        participants: d.participants.map((p) => ({
          id: p.id,
          version: p.version,
          attendance: "attended",
        })),
      }),
    );
    assert.equal(result.committed, true);
    assert.ok(!JSON.stringify(result).includes("amount"));
    const cancel = ok(
      await call("credits/lessons/" + c.local + "/status", "POST", {
        operation_id: randomId("op"),
        lesson_version: 1,
        status: "cancelled",
      }),
    );
    assert.ok(cancel.committed);
  }));

test("0036 写入二次范围校验：隐式班级成员与范围快照版本不能绕过", () => {
  const actor = { id: "u", roles: ["external_consultant"] },
    base = {
      actor: "u",
      revision: 4,
      students: new Map([["s", {}]]),
      teachers: new Set(["t"]),
      locations: new Set(["r"]),
      lessons: new Map(),
      participants: [],
      locked: new Set(),
    };
  const lesson = {
      id: "l",
      teacher_id: "t",
      location_id: "r",
      mode: "offline",
      start_at: "2026-12-05T09:00",
    },
    changes = [
      { resource: "lessons", data: lesson },
      {
        resource: "lesson_participants",
        data: { id: "p", lesson_id: "l", student_id: "hidden" },
      },
    ];
  assert.throws(() => assertCampusChanges(base, 4, changes, actor), /学员/);
  assert.throws(() => assertCampusChanges(base, 5, [], actor), /刷新/);
});

test("0036 校区范围 SQL 不展开 100+ 学员参数，批量读取同样隔离，隐藏校区老师冲突与锁月拒写", () =>
  school(async (s) => {
    const c = await campusSchool(s),
      db = s.f.db.raw;
    const seed = db
      .prepare("SELECT * FROM students WHERE id=?")
      .get(s.students[0]);
    const part = db
      .prepare("SELECT * FROM lesson_participants WHERE lesson_id=?")
      .get(c.local);
    const copy = (table, row) => {
      const cols = Object.keys(row);
      db.prepare(
        "INSERT INTO " +
          table +
          "(" +
          cols.join(",") +
          ") VALUES(" +
          cols.map(() => "?").join(",") +
          ")",
      ).run(...Object.values(row));
    };
    for (let i = 0; i < 125; i++) {
      const id = randomId("stu");
      copy("students", {
        ...seed,
        id,
        name: "范围学员" + i,
        nickname: "范围" + i,
      });
      copy("lesson_participants", {
        ...part,
        id: randomId("part"),
        student_id: id,
      });
    }
    const call = (p, m = "GET", d) => request(s, p, m, d, c.token);
    assert.equal(ok(await call("data/students")).items.length, 126);
    const paths = [
      "c2/students?offset=100",
      "data/teachers",
      "credits/payments",
      "data/students/" + s.students[2],
    ];
    const batch = ok(await call("read-batch", "POST", { paths }));
    assert.ok(JSON.stringify(batch).includes("403"));
    assert.ok(JSON.stringify(batch).includes("404"));
    ok(
      await request(s, "data/lessons", "POST", {
        start_at: "2026-12-15T09:00",
        teacher_id: s.teacher,
        course_type_id: s.type,
        location_id: c.otherRoom,
        unit_minutes: 45,
        units: 1,
        student_ids: [s.students[2]],
      }),
    );
    const body = {
      start_at: "2026-12-15T09:00",
      teacher_id: s.teacher,
      course_type_id: s.type,
      location_id: s.room,
      unit_minutes: 45,
      units: 1,
      student_ids: [s.students[0]],
    };
    const conflict = ok(await call("data/lessons", "POST", body));
    assert.equal(conflict.committed, false);
    assert.ok(conflict.conflicts.length);
    await s.r.commitBusiness(
      await s.r.dataVersion(),
      [
        {
          resource: "settlements",
          data: {
            id: randomId("settle"),
            month: "2026-12",
            locked: 1,
            summary: "{}",
            deleted_at: null,
          },
        },
      ],
      s.user,
      "settlements",
      "test_lock",
    );
    assert.equal(
      ok(await call("data/lessons/" + c.local)).record.campus_editable,
      false,
    );
    ok(
      await call("data/lessons/" + c.local, "PUT", {
        version: 1,
        start_at: "2026-12-05T11:00",
      }),
      403,
    );
    ok(
      await call("credits/lessons/" + c.online + "/attendance", "POST", {
        operation_id: randomId("op"),
        lesson_version: 1,
        participants: [],
      }),
      403,
    );
    ok(
      await call("data/lessons", "POST", {
        ...body,
        start_at: "2026-12-16T09:00",
      }),
      409,
    );
  }));

test("0036 学生视角预览复用本人接口、按调用者权限裁剪并只返回目标学员", () =>
  school(async (s) => {
    await pack(s, s.students[0]);
    await pack(s, s.students[1]);
    const student = await accountToken(s, ["student"], s.students[0]);
    const supervisor = ok(
      await request(s, "c3/students/" + s.students[0] + "/student-view"),
    );
    const own = ok(
      await request(s, "credits/packages", "GET", undefined, student.token),
    );
    assert.deepEqual(supervisor.preview.packages, own.items);
    assert.ok(
      supervisor.preview.packages.every((p) => p.student_id === s.students[0]),
    );
    assert.ok(supervisor.preview.package_transactions.length > 0);
    const consultant = await accountToken(s, ["consultant"]);
    const limited = ok(
      await request(
        s,
        "c3/students/" + s.students[0] + "/student-view",
        "GET",
        undefined,
        consultant.token,
      ),
    );
    assert.deepEqual(limited.preview.packages, []);
    assert.deepEqual(limited.preview.package_transactions, []);
    assert.deepEqual(limited.preview.payments, []);
  }));

test("0036 撤回旁路拒绝，账号校区变更的进行中事务原子回滚", () =>
  school(async (s) => {
    const c = await campusSchool(s);
    await pack(s, s.students[0]);
    const call = (p, m = "GET", d) => request(s, p, m, d, c.token);
    let d = await details(s, c.local);
    ok(
      await call("credits/lessons/" + c.local + "/attendance", "POST", {
        operation_id: randomId("op"),
        lesson_version: d.version,
        participants: d.participants.map((p) => ({
          id: p.id,
          version: p.version,
          attendance: "attended",
        })),
      }),
    );
    d = await details(s, c.local);
    for (const [path, method, data] of [
      [
        "credits/lessons/" + c.local + "/status",
        "POST",
        {
          operation_id: randomId("op"),
          lesson_version: d.version,
          status: "cancelled",
        },
      ],
      [
        "credits/lessons/" + c.local + "/delete",
        "POST",
        { operation_id: randomId("op"), lesson_version: d.version },
      ],
      ["data/lessons/" + c.local, "DELETE", { version: d.version }],
      [
        "credits/lessons/" + c.local + "/attendance",
        "POST",
        {
          operation_id: randomId("op"),
          lesson_version: d.version,
          participants: d.participants.map((p) => ({
            id: p.id,
            version: p.version,
            attendance: "planned",
          })),
        },
      ],
    ])
      ok(await call(path, method, data), 403);
    const snap = await s.r.campusSnapshot("杭州"),
      old = await s.r.businessGet("lessons", c.online),
      revision = await s.r.dataVersion();
    const actor = { ...(await s.r.user(c.id)), roles: ["external_consultant"] };
    s.f.env.__campusScope = {
      actor: c.id,
      campus: "杭州",
      revision,
      students: new Map(snap.students.map((r) => [r.id, r])),
      teachers: new Set(snap.teachers.map((r) => r.id)),
      locations: new Set(snap.locations.map((r) => r.id)),
      lessons: new Map(snap.lessons.map((r) => [r.id, r])),
      participants: snap.participants,
      locked: new Set(),
    };
    s.f.db.raw
      .prepare("UPDATE users SET scope_campus='北京' WHERE id=?")
      .run(c.id);
    await assert.rejects(
      () =>
        s.r.commitBusiness(
          revision,
          [
            {
              resource: "lessons",
              previous: old,
              data: { ...old, start_at: "2026-12-08T11:00" },
            },
          ],
          actor,
          "lessons",
          "update",
        ),
      (e) => e.status === 409,
    );
    assert.equal(await s.r.dataVersion(), revision);
    assert.equal(
      s.f.db.raw
        .prepare("SELECT start_at FROM lessons WHERE id=?")
        .get(c.online).start_at,
      old.start_at,
    );
    delete s.f.env.__campusScope;
  }));
