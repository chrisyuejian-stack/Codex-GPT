import { repo } from "./repo.js";
import { body, fail, json, version } from "./core.js";
import { can } from "./permissions.js";
import {
  viewOptions,
  studentDefaults,
  effectiveStudentView,
} from "./student-view-options.js";
export async function studentViewApi(
  req,
  env,
  resolved,
  user,
  policy,
  dispatch,
) {
  const match = /^\/api\/c3\/students\/([^/]+)\/student-view$/.exec(
    resolved.relative,
  );
  if (!match) return;
  if (
    !user.roles.some((r) =>
      ["supervisor", "academic", "consultant"].includes(r),
    ) ||
    user.roles.includes("external_consultant")
  )
    fail(403, "没有学生视角权限");
  const r = repo(env, resolved.tenant.id),
    student = await r.businessGet("students", match[1]);
  if (!student) fail(404, "不存在");
  if (!can(user, policy, "students", "read", student))
    fail(403, "没有此学员权限");
  let options = viewOptions(student.view_options);
  if (req.method === "PUT") {
    const d = await body(req);
    if (
      !d ||
      !Object.hasOwn(d, "view_options") ||
      !d.view_options ||
      typeof d.view_options !== "object" ||
      Array.isArray(d.view_options)
    )
      fail(400, "必须提供 view_options 对象");
    options = viewOptions(d.view_options);
    await r.studentViewUpdate(
      student.id,
      d.version === undefined ? student.version : version(d.version),
      JSON.stringify(options),
      user,
    );
    student.version++;
  } else if (req.method !== "GET") fail(405, "不支持的请求方法");
  const effective = effectiveStudentView(policy, options),
    result = {
      student: Object.fromEntries(
        ["id", "name", "nickname", "status"].map((k) => [k, student[k]]),
      ),
      version: student.version,
      view_options: options,
      org_defaults: studentDefaults(policy),
      effective_view: effective,
    };
  if (req.method === "GET") {
    const actor = {
      id: user.id,
      name: student.name,
      roles: ["student"],
      student_id: student.id,
      teacher_id: null,
      must_change: 0,
      view_options: JSON.stringify(options),
    };
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    const to = new Date(Date.parse(today + "T00:00:00Z") + 30 * 86400000)
      .toISOString()
      .slice(0, 10);
    const preview = {
      next_lesson: null,
      schedule: [],
      comments: [],
      packages: [],
      package_transactions: [],
      payments: [],
    };
    if (student.status !== "active") {
      result.preview = preview;
      return json(result);
    }
    const entries = [
      ["schedule", "schedule", "schedule?from=" + today + "&to=" + to],
      ["next_lesson", "schedule", "schedule-next"],
      ["comments", "comments", "c3/student-comments"],
      ["packages", "balance", "credits/packages"],
      ["package_transactions", "balance", "credits/transactions"],
      ["payments", "payments", "credits/payments"],
    ];
    for (const [key, gate, path] of entries) {
      const module = {
        schedule: "schedule",
        comments: "comments",
        balance: "packages",
        payments: "tuition",
      }[gate];
      if (!effective[gate] || !can(user, policy, module, "read", student))
        continue;
      const child = new Request(new URL("/api/" + path, req.url), {
        headers: req.headers,
      });
      const response = await dispatch(child, actor);
      if (response.ok) {
        const data = await response.json();
        preview[key] =
          key === "next_lesson"
            ? (data.lesson ?? data.record ?? null)
            : (data.items ?? data.lessons ?? []);
        if (key === "packages")
          preview.package_transactions = data.transactions ?? [];
      }
    }
    result.preview = preview;
  }
  return json(result);
}
