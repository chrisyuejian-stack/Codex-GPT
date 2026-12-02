import { fail } from "./core.js";
export function campusTags(value) {
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    value.some(
      (v) => typeof v !== "string" || !v.trim() || v.trim().length > 50,
    )
  )
    fail(400, "老师校区须为 1–50 字字符串数组");
  return [...new Set(value.map((v) => v.trim()))];
}
export function campusEditable(
  scope,
  lesson,
  participants = scope.participants.filter((p) => p.lesson_id === lesson.id),
) {
  if (
    !lesson ||
    lesson.deleted_at ||
    scope.locked.has(lesson.start_at.slice(0, 7))
  )
    return false;
  if (lesson.mode !== "online") return scope.locations.has(lesson.location_id);
  return (
    participants.length > 0 &&
    participants.every((p) => scope.students.has(p.student_id))
  );
}
export function assertCampusChanges(scope, revision, changes, actor) {
  if (!actor.roles?.includes("external_consultant")) return;
  if (!scope || scope.actor !== actor.id || scope.revision !== revision)
    fail(409, "校区数据已变化，请刷新后重试");
  const lessonChanges = changes.filter((c) => c.resource === "lessons");
  const affected = new Set(lessonChanges.map((c) => c.data.id));
  for (const change of changes) {
    const row = change.data;
    if (change.resource === "lesson_participants") {
      if (
        change.previous?.deducted > 0 &&
        (row.deleted_at || row.deducted < change.previous.deducted)
      )
        fail(403, "撤回消课请联系总部内部顾问或教务处理");
      affected.add(row.lesson_id);
    } else if (
      ![
        "lessons",
        "package_transactions",
        "credit_income_entries",
        "credit_debts",
        "credit_operations",
      ].includes(change.resource)
    )
      fail(403, "外部顾问不能修改此数据");
    if (row.student_id && !scope.students.has(row.student_id))
      fail(403, "学员不在本校区范围");
    if (
      row.lesson_id &&
      !scope.lessons.has(row.lesson_id) &&
      !lessonChanges.some((c) => c.data.id === row.lesson_id && !c.previous)
    )
      fail(403, "课程不在本校区范围");
  }
  for (const id of affected) {
    const change = lessonChanges.find((c) => c.data.id === id),
      old = scope.lessons.get(id),
      lesson = change?.data ?? old;
    if (old && !campusEditable(scope, old)) fail(403, "该课程只允许查看");
    if (!lesson || (!old && change?.previous)) fail(403, "课程不在本校区范围");
    if (
      !scope.teachers.has(lesson.teacher_id) ||
      (lesson.assistant_id && !scope.teachers.has(lesson.assistant_id))
    )
      fail(403, "老师不在本校区或线上范围");
    if (lesson.mode !== "online" && !scope.locations.has(lesson.location_id))
      fail(403, "线下教室必须属于本校区");
    const parts = new Map(
      scope.participants
        .filter((p) => p.lesson_id === id)
        .map((p) => [p.id, p]),
    );
    for (const c of changes.filter(
      (c) => c.resource === "lesson_participants" && c.data.lesson_id === id,
    ))
      parts.set(c.data.id, c.data);
    const active = [...parts.values()].filter((p) => !p.deleted_at);
    if (
      active.some((p) => !scope.students.has(p.student_id)) ||
      (!lesson.deleted_at && !active.length)
    )
      fail(403, "课程学员必须全部属于可见学员");
  }
}
