import { can } from "./permissions.js";
import { now } from "./core.js";
import { beijingIso } from "./tool-validation.js";
export const queueKinds = [
  "attendance",
  "lead_followup",
  "renewal",
  "makeup",
  "payment_check",
];
const routes = {
  attendance: (r) =>
    "#schedule?lesson=" +
    encodeURIComponent(r.primary_action.lesson_id ?? r.id),
  lead_followup: (r) =>
    "#enrol-leads?id=" + encodeURIComponent(r.primary_action.id ?? r.id),
  renewal: (r) =>
    "#students?id=" + encodeURIComponent(r.primary_action.student_id ?? r.id),
  makeup: (r) =>
    "#schedule?lesson=" +
    encodeURIComponent(r.primary_action.lesson_id ?? r.id),
  payment_check: () => "#finance",
};
export function sortQueue(rows) {
  return [...rows]
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        (a.due || "9999").localeCompare(b.due || "9999") ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 20)
    .map(({ rank, due, ...item }) => item);
}
export async function assistantQueue(io, user, policy) {
  const results = await Promise.all(
    queueKinds.map((kind) =>
      kind === "payment_check" && !can(user, policy, "tuition", "read")
        ? null
        : io.read("todo/inbox?scope=mine&type=" + kind + "&limit=20"),
    ),
  );
  // c2/home 与收件箱使用同一权限分发器；不从主页再复制一遍相同待办。
  if (can(user, policy, "home", "read")) await io.read("c2/home");
  const totals = Object.fromEntries(
      queueKinds.map((kind, i) => [
        kind,
        results[i]?.counts?.[kind]?.active ?? 0,
      ]),
    ),
    rows = [];
  for (let i = 0; i < queueKinds.length; i++)
    for (const row of results[i]?.items ?? []) {
      const kind = queueKinds[i];
      if (row.snoozed_until && Date.parse(row.snoozed_until) > now()) continue;
      if (kind === "lead_followup" && !["overdue", "today"].includes(row.group))
        continue;
      const id = row.primary_action?.student_id,
        type = kind === "lead_followup" ? "lead" : id ? "student" : null,
        objectId =
          kind === "lead_followup" ? (row.primary_action.id ?? row.id) : id;
      const rank =
        kind === "attendance"
          ? 0
          : kind === "lead_followup"
            ? row.group === "overdue"
              ? 1
              : 2
            : i + 1;
      rows.push({
        id: kind + ":" + row.id,
        kind,
        title: row.title,
        ...(kind === "attendance" ? {
          student_names: row.student_names,
          student_ids: row.student_ids,
          teacher_id: row.teacher_id,
          teacher_name: row.teacher_name,
          lesson_start_at: row.lesson_start_at,
        } : {}),
        detail: row.reason,
        urgency: row.group === "overdue" ? 3 : row.group === "today" ? 2 : 1,
        route: routes[kind](row),
        ...(type
          ? {
              ref: {
                type,
                id: objectId,
                label: row.title,
                route:
                  type === "lead"
                    ? "#enrol-leads?id=" + encodeURIComponent(objectId)
                    : "#students?id=" + encodeURIComponent(objectId),
              },
            }
          : {}),
        rank,
        due: row.effective_due_at ?? row.due_at,
      });
    }
  return { generated_at: beijingIso(now()), totals, items: sortQueue(rows) };
}
