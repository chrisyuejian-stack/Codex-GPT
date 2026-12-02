import { repo } from "./repo.js";
import { fail, json, body, integer } from "./core.js";
import { decrypt } from "./crypto.js";
import { can } from "./permissions.js";
import { campusEditable } from "./campus-scope.js";
import { day } from "./scheduling.js";
import { studentSearchKeys } from "./student-search.js";
const pick = (row, keys) =>
  Object.fromEntries(
    keys.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]),
  );
const studentFields = [
  "id",
  "name",
  "nickname",
  "gender",
  "birth_year",
  "school",
  "grade",
  "direction",
  "parent_name",
  "status",
  "sort_order",
  "version",
];
const lessonFields = [
  "id",
  "start_at",
  "duration",
  "unit_minutes",
  "units",
  "teacher_id",
  "assistant_id",
  "teacher_name",
  "assistant_name",
  "course_type_id",
  "course_name",
  "location_id",
  "location_name",
  "campus",
  "mode",
  "status",
  "version",
  "category_color",
  "format",
  "class_id",
];
function lessonDto(scope, row) {
  const parts = scope.participants.filter(
    (p) => p.lesson_id === row.id && scope.students.has(p.student_id),
  );
  return {
    ...pick(row, lessonFields),
    campus_editable: campusEditable(scope, row),
    student_ids: parts.map((p) => p.student_id),
    student_names: parts.map((p) => scope.students.get(p.student_id).name),
    participant_student_ids: parts.map((p) => p.student_id),
    participants_summary: {
      count: parts.length,
      names: parts
        .slice(0, 3)
        .map((p) => scope.students.get(p.student_id).name),
      class_name: null,
    },
    participants: parts.map((p) => ({
      ...pick(p, ["id", "student_id", "attendance", "deducted", "version"]),
      name: scope.students.get(p.student_id).name,
    })),
  };
}
function studentLessonDto(scope, lesson, studentId) {
  const part = scope.participants.find(
    (p) => p.lesson_id === lesson.id && p.student_id === studentId,
  );
  return {
    ...lessonDto(scope, lesson),
    attendance: part?.attendance ?? null,
    deducted: part?.deducted ?? 0,
  };
}
export async function externalConsultantApi(
  req,
  env,
  resolved,
  user,
  policy,
  url,
  dispatch,
) {
  const path = resolved.relative,
    method = req.method,
    r = repo(env, resolved.tenant.id);
  env.__externalConsultant = true;
  if (user.roles.length !== 1 || !user.scope_campus?.trim())
    fail(403, "外部顾问账号必须指定校区");
  if (path === "/api/me" && method === "GET") {
    const response = await dispatch(req);
    if (!response.ok) return response;
    const data = await response.json();
    data.policy.settings = pick(data.policy.settings, ["absence_policies"]);
    return json(data);
  }
  if (
    (["/api/sessions"].includes(path) && method === "GET") ||
    (["/api/password", "/api/logout", "/api/read-batch"].includes(path) &&
      method === "POST") ||
    (/^\/api\/sessions\/[^/]+$/.test(path) && method === "DELETE")
  )
    return dispatch(req);
  if (/\/undo$/.test(path)) fail(403, "撤回消课请联系总部内部顾问或教务处理");
  const matchLesson =
    /^\/api\/(?:data\/lessons(?:\/([^/]+))?|credits\/lessons\/([^/]+)\/(status|delete|attendance)|lessons\/([^/]+)\/review)$/.exec(
      path,
    );
  const studentPath =
    /^\/api\/(?:c2\/students\/([^/]+)(?:\/(history|blocks))?|data\/students\/([^/]+)|students\/([^/]+)\/(fixed-rules|phone))$/.exec(
      path,
    );
  const readLists = [
    "/api/c2/students",
    "/api/c2/students/counts",
    "/api/data/students",
    "/api/data/teachers",
    "/api/c3/teachers",
    "/api/data/locations",
    "/api/data/course_types",
    "/api/data/course_categories",
    "/api/data/student_schedule_blocks",
    "/api/schedule",
    "/api/schedule-next",
  ];
  const read =
    method === "GET" &&
    (readLists.includes(path) || !!studentPath || !!matchLesson);
  const write =
    !!matchLesson &&
    ((path === "/api/data/lessons" && method === "POST") ||
      (matchLesson[1] && ["PATCH", "PUT", "DELETE"].includes(method)) ||
      (matchLesson[2] && method === "POST"));
  if (!read && !write) fail(403, "外部顾问无此接口权限");
  const module =
    path.includes("students") || path.includes("student_schedule_blocks")
      ? "students"
      : path.includes("teachers") ||
          path.includes("locations") ||
          path.includes("course_types") ||
          path.includes("course_categories")
        ? "settings"
        : "schedule";
  if (!can(user, policy, module, "read")) fail(403, "模块未启用或没有读取权限");
  const data = await r.campusSnapshot(user.scope_campus),
    scope = {
      actor: user.id,
      campus: user.scope_campus,
      revision: data.revision[0]?.version ?? 0,
      students: new Map(data.students.map((s) => [s.id, s])),
      teachers: new Set(data.teachers.map((t) => t.id)),
      locations: new Set(data.locations.map((l) => l.id)),
      lessons: new Map(data.lessons.map((l) => [l.id, l])),
      participants: data.participants,
      locked: new Set(data.locked.map((s) => s.month)),
    };
  const id = matchLesson?.[1] ?? matchLesson?.[2] ?? matchLesson?.[4],
    lesson = id ? scope.lessons.get(id) : null;
  if (id && !lesson) fail(404, "不存在");
  if (write) {
    if (lesson && !campusEditable(scope, lesson)) fail(403, "该课程只允许查看");
    let next = req;
    if (method === "DELETE") {
      const d = await body(req);
      next = new Request(req.url, {
        method,
        headers: req.headers,
        body: JSON.stringify(d),
      });
    } else {
      const d = await body(req);
      if (
        lesson &&
        d.status === "planned" &&
        scope.participants.some(
          (p) => p.lesson_id === lesson.id && p.deducted > 0,
        )
      )
        fail(403, "撤回消课请联系总部内部顾问或教务处理");
      if (
        Array.isArray(d.participants) &&
        d.participants.some(
          (p) =>
            p.attendance === "planned" &&
            scope.participants.some(
              (old) => old.id === p.id && old.deducted > 0,
            ),
        )
      )
        fail(403, "撤回消课请联系总部内部顾问或教务处理");
      // 薪酬、模板、跨校区旁路参数不可经由排课写入。
      if (
        [
          "override_rate",
          "locked_rate",
          "teacher_paid",
          "override_basis",
          "template_id",
          "new_lesson",
        ].some((k) => d[k] != null) ||
        d.force === true
      )
        fail(403, "外部顾问不能修改薪酬、模板或强制覆盖冲突");
      if (
        d.student_ids !== undefined &&
        (!Array.isArray(d.student_ids) ||
          d.student_ids.some((id) => !scope.students.has(id)))
      )
        fail(403, "学员不在本校区范围");
      if (
        d.participants !== undefined &&
        (!Array.isArray(d.participants) ||
          d.participants.some(
            (p) => p?.student_id && !scope.students.has(p.student_id),
          ))
      )
        fail(403, "学员不在本校区范围");
      for (const key of ["teacher_id", "assistant_id"])
        if (d[key] && !scope.teachers.has(d[key]))
          fail(403, "老师不在本校区或线上范围");
      const mode = d.mode ?? lesson?.mode ?? "offline",
        location = d.location_id ?? lesson?.location_id;
      if (mode !== "online" && !scope.locations.has(location))
        fail(403, "线下教室必须属于本校区");
      next = new Request(req.url, {
        method: method === "PUT" ? "PATCH" : method,
        headers: req.headers,
        body: JSON.stringify(d),
      });
    }
    env.__campusScope = scope;
    const response = await dispatch(next);
    if (!response.ok) return response;
    const out = await response.json();
    // 只输出排课/点名必要状态，不向外部账号暴露销课内部账本。
    const safe = pick(out, ["id", "lesson_id", "committed", "ok", "version"]);
    if (out.conflicts)
      safe.conflicts = out.conflicts.map((c) =>
        pick(c, ["type", "message", "reason", "reasons", "start_at", "end_at"]),
      );
    if (out.blocked)
      safe.blocked = out.blocked.map((c) => ({
        ...pick(c, ["participant_id", "student_id"]),
        reason: "无法销课，请联系教务检查课时包",
      }));
    return json(safe);
  }
  const offset = integer(
    Number(url.searchParams.get("offset") || 0),
    "分页",
    0,
    1000000,
  );
  const page = (items, size = 200) => ({
    items: items.slice(offset, offset + size),
    total: items.length,
    next_offset: offset + size < items.length ? offset + size : null,
  });
  const studentId = studentPath?.[1] ?? studentPath?.[3] ?? studentPath?.[4];
  if (studentId && !scope.students.has(studentId)) fail(404, "不存在");
  const studentDto = async (s) => {
    const out = {
      ...pick(s, studentFields),
      search_keys: studentSearchKeys(s.name),
      phone: s.phone_enc
        ? await decrypt(env, s.phone_enc, resolved.tenant.id + ":phone")
        : null,
      parent_phone: s.parent_phone_enc
        ? await decrypt(env, s.parent_phone_enc, resolved.tenant.id + ":phone")
        : null,
    };
    const lessons = data.lessons
      .filter((l) =>
        scope.participants.some(
          (p) => p.lesson_id === l.id && p.student_id === s.id,
        ),
      )
      .sort((a, b) => a.start_at.localeCompare(b.start_at));
    out.next_start =
      lessons.find(
        (l) =>
          l.status === "planned" &&
          l.start_at >=
            new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16),
      )?.start_at ?? null;
    out.teacher_names = [
      ...new Set(lessons.map((l) => l.teacher_name).filter(Boolean)),
    ];
    return out;
  };
  if (path === "/api/data/teachers" || path === "/api/c3/teachers")
    return json(
      page(
        data.teachers.map((t) => ({
          ...pick(t, [
            "id",
            "name",
            "status",
            "subjects",
            "employment",
            "sort_order",
            "show_in_timetable",
            "version",
          ]),
          campuses: JSON.parse(t.campuses),
        })),
      ),
    );
  if (path === "/api/data/locations")
    return json(
      page(
        data.locations.map((l) =>
          pick(l, [
            "id",
            "name",
            "campus",
            "capacity",
            "active",
            "sort_order",
            "version",
          ]),
        ),
      ),
    );
  if (
    ["/api/data/course_types", "/api/data/course_categories"].includes(path)
  ) {
    const response = await dispatch(req);
    if (!response.ok) return response;
    const out = await response.json();
    return json({
      ...page(
        (out.items ?? []).map((c) =>
          pick(c, [
            "id",
            "name",
            "category_id",
            "format",
            "capacity",
            "default_minutes",
            "units_per_lesson",
            "color",
            "active",
            "version",
          ]),
        ),
      ),
      next_offset: out.next_offset ?? null,
    });
  }
  if (
    path === "/api/data/student_schedule_blocks" ||
    studentPath?.[2] === "blocks"
  )
    return json(
      page(
        data.blocks
          .filter((b) => !studentId || b.student_id === studentId)
          .map((b) =>
            pick(b, [
              "id",
              "student_id",
              "weekday",
              "start_time",
              "end_time",
              "start_at",
              "end_at",
              "active",
              "label",
              "version",
            ]),
          ),
      ),
    );
  if (studentPath?.[5] === "phone") {
    const s = await studentDto(scope.students.get(studentId));
    return json(pick(s, ["id", "phone", "parent_phone"]));
  }
  if (studentPath?.[2] === "history")
    return json(
      page(
        data.lessons
          .filter(
            (l) =>
              l.start_at <=
              new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16),
          )
          .filter((l) =>
            scope.participants.some(
              (p) => p.lesson_id === l.id && p.student_id === studentId,
            ),
          )
          .sort((a, b) => b.start_at.localeCompare(a.start_at))
          .map((l) => studentLessonDto(scope, l, studentId)),
        50,
      ),
    );
  if (studentPath?.[5] === "fixed-rules") {
    // 固定规则只读：保留本校区或线上规则，不开放模板写入口。
    const response = await dispatch(req);
    if (!response.ok) return response;
    const out = await response.json();
    return json({
      items: (out.items ?? [])
        .filter(
          (t) => scope.locations.has(t.location_id) || t.mode === "online",
        )
        .map((t) =>
          pick(t, [
            "id",
            "template_id",
            "weekday",
            "start_time",
            "duration",
            "unit_minutes",
            "units",
            "course_type_id",
            "course_name",
            "teacher_id",
            "teacher_name",
            "location_id",
            "location_name",
            "mode",
            "version",
          ]),
        ),
    });
  }
  if (studentId) {
    const s = await studentDto(scope.students.get(studentId));
    return json(
      path.startsWith("/api/data/")
        ? { record: s }
        : {
            student: s,
            facts: pick(s, ["next_start", "teacher_names"]),
            next:
              data.lessons
                .filter(
                  (l) =>
                    l.status === "planned" &&
                    scope.participants.some(
                      (p) => p.lesson_id === l.id && p.student_id === studentId,
                    ),
                )
                .map((l) => lessonDto(scope, l))
                .sort((a, b) => a.start_at.localeCompare(b.start_at))[0] ??
              null,
            recent: data.lessons
              .filter(
                (l) =>
                  l.start_at <=
                  new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16),
              )
              .filter((l) =>
                scope.participants.some(
                  (p) => p.lesson_id === l.id && p.student_id === studentId,
                ),
              )
              .sort((a, b) => b.start_at.localeCompare(a.start_at))
              .map((l) => studentLessonDto(scope, l, studentId))
              .slice(0, 5),
          },
    );
  }
  if (
    [
      "/api/c2/students",
      "/api/data/students",
      "/api/c2/students/counts",
    ].includes(path)
  ) {
    let students = data.students;
    if (path.endsWith("/counts"))
      return json({
        active: students.filter((s) => s.status === "active").length,
        paused: students.filter((s) => s.status === "paused").length,
        archived: students.filter((s) => s.status === "archived").length,
        total: students.length,
      });
    const status =
      url.searchParams.get("status") ??
      (path === "/api/c2/students" ? "active" : "");
    if (status && status !== "all")
      students = students.filter((s) => s.status === status);
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    // 先由数据库限定可见档案，再解密搜索；密钥异常原样失败，绝不降级扫描全机构。
    const size = path === "/api/c2/students" ? 50 : 200;
    if (/^\d+$/.test(q)) {
      if (students.length > 5000)
        fail(422, "可见学员超过 5000，请缩小状态范围后搜索手机号");
      const rows = await Promise.all(students.map(studentDto));
      return json(
        page(
          rows.filter((s) =>
            [s.phone, s.parent_phone].some((v) => String(v ?? "").includes(q)),
          ),
          size,
        ),
      );
    }
    if (q)
      students = students.filter((s) =>
        [s.name, s.nickname, ...studentSearchKeys(s.name)].some((v) =>
          String(v ?? "")
            .toLowerCase()
            .includes(q),
        ),
      );
    return json({
      items: await Promise.all(
        students.slice(offset, offset + size).map(studentDto),
      ),
      total: students.length,
      next_offset: offset + size < students.length ? offset + size : null,
    });
  }
  if (matchLesson?.[4]) {
    const choices = campusEditable(scope, lesson)
      ? await r.campusPackageChoices(id)
      : [];
    const view = lessonDto(scope, lesson);
    return json({
      lesson: view,
      campus_editable: view.campus_editable,
      participants: view.participants.map((p) => ({
        ...p,
        packages: choices
          .filter((c) => c.student_id === p.student_id)
          .map((c) =>
            pick(c, [
              "id",
              "course_type_id",
              "course_name",
              "remaining_units",
              "valid_to",
            ]),
          ),
      })),
      published: [],
      submission: null,
      people: [],
      can_review: false,
      can_take_attendance: view.campus_editable,
      can_submit_attendance: false,
      can_submit_comments: false,
    });
  }
  if (lesson)
    return json({
      record: lessonDto(scope, lesson),
      participants: lessonDto(scope, lesson).participants,
    });
  let lessons = data.lessons;
  const studentFilter = url.searchParams.get("student_id");
  if (studentFilter) {
    if (!scope.students.has(studentFilter)) fail(404, "不存在");
    lessons = lessons.filter((l) =>
      scope.participants.some(
        (p) => p.lesson_id === l.id && p.student_id === studentFilter,
      ),
    );
  }
  for (const key of ["teacher_id", "location_id", "course_type_id", "status"])
    if (url.searchParams.get(key))
      lessons = lessons.filter((l) => l[key] === url.searchParams.get(key));
  if (path === "/api/schedule") {
    const from = day(url.searchParams.get("from")),
      to = day(url.searchParams.get("to"));
    if (to <= from || Date.parse(to) - Date.parse(from) > 31 * 86400000)
      fail(400, "课表范围须为 1–31 天");
    lessons = lessons.filter((l) => l.start_at >= from && l.start_at < to);
  }
  lessons.sort((a, b) => a.start_at.localeCompare(b.start_at));
  if (path === "/api/schedule-next")
    return json({
      record:
        lessons
          .filter(
            (l) =>
              l.status === "planned" &&
              l.start_at >=
                new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 16),
          )
          .map((l) => lessonDto(scope, l))[0] ?? null,
    });
  return json(page(lessons.map((l) => lessonDto(scope, l))));
}
