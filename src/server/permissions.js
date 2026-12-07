import { effectiveStudentView } from "./student-view-options.js";
export const modules = [
  "home",
  "schedule",
  "templates",
  "lessons",
  "attendance",
  "students",
  "followup",
  "packages",
  "tuition",
  "teacher_pay",
  "settlements",
  "reports",
  "exports",
  "settings",
  "accounts",
  "logs",
  "profile",
  "classes",
  "leads",
  "imports",
  "comments",
  "school_db", "prices", "feedback", "ai", "usage",
];
const defaults = {
  consultant: {
    home: ["read"], students: ["read"], schedule: ["read"], lessons: ["read"], templates: ["read"],
    leads: ["read", "create", "update", "delete"], settings: ["read"], profile: ["read", "update"],
  },
  academic: {
    classes: ["read", "create", "update", "delete"],
    leads: ["read", "create", "update", "delete"],

    imports: ["read", "create"],
    home: ["read"],
    schedule: ["read", "create", "update", "export"],
    templates: ["read", "create", "update", "export"],
    lessons: ["read", "create", "update", "export"],
    attendance: ["read", "create", "update", "export"],
    students: ["read", "create", "update", "export"],
    followup: ["read", "create", "update", "export"],
    packages: ["read", "create", "update", "export"],
    reports: ["read"],
    exports: ["read", "export"],
    settings: ["read"],
    accounts: ["create_personal", "reset_personal"],
    comments: ["read", "update"],
    profile: ["read", "update"],

  },
  finance: {
    home: ["read"],
    schedule: ["read"],
    templates: ["read"],
    lessons: ["read"],
    attendance: ["read"],
    students: ["read"],
    packages: ["read", "create", "update", "approve", "adjust", "transfer"],
    tuition: ["read", "create", "update", "approve", "export"],
    teacher_pay: ["read", "create", "update", "approve", "export"],
    settlements: ["read", "create", "update", "submit"],
    reports: ["read"],
    exports: ["read", "export"],
    settings: ["read", "rates_update"],
    logs: ["read_finance"],
    profile: ["read", "update"],
  },
  teacher: {
    home: ["read"],
    schedule: ["read"],
    lessons: ["read"],
    attendance: ["read", "submit"],
    students: ["read"],
    teacher_pay: ["read"],
    comments: ["read", "create", "update"],
    exports: ["export"],
    profile: ["read", "update"],
  },
  student: {
    home: ["read"],
    schedule: ["read"],
    lessons: ["read"],
    attendance: ["read"],
    students: ["read"],
    packages: ["read"],
    tuition: ["read"],
    comments: ["read"],
    profile: ["read"],
  },
};
// 唯一授权入口。个人数据调用必须携带含归属信息的 record；列表服务也必须逐条调用。
export function can(user, policy, module, action, record) {

  if (!user || !modules.includes(module) || !policy.modules[module])
    return false;
  const roles = user.roles;
  if (roles.includes("student")) {
    const view = user.student_view ?? effectiveStudentView(policy, user.view_options);
    const gate = {schedule:"schedule",lessons:"schedule",attendance:"schedule",comments:"comments",feedback:"comments",packages:"balance",tuition:"payments"}[module];
    if (gate && !view[gate]) return false;
  }
  if (roles.includes("external_consultant")) {
    if (roles.length !== 1 || !user.scope_campus?.trim()) return false;
    const grants = {students:["read"],schedule:["read"],lessons:["read","create","update","delete"],attendance:["read","update","delete"],settings:["read"],classes:["read"],profile:["read","update"]};
    return !!grants[module]?.includes(action);
  }
  const identity = identityPermission(user, policy, module, action, record);
  if (identity !== undefined) return identity;

  if (
    (module === "attendance" && action === "submit") ||
    (module === "comments" && action === "create")
  ) {
    if (!roles.includes("teacher")) return false;
  }
  if (module === "attendance" && ["confirm", "return"].includes(action))
    return (
      roles.some((r) => ["supervisor", "academic"].includes(r)) &&
      can(user, policy, "attendance", "update", record)
    );
  if (module === "comments" && action === "correct")
    return (
      roles.some((r) => ["supervisor", "academic"].includes(r)) &&
      can(user, policy, "attendance", "update", record)
    );
  if (
    roles.includes("teacher") &&
    ((module === "attendance" && action === "submit") ||
      (module === "comments" && ["create", "update"].includes(action))) &&
    record?.teacher_id !== user.teacher_id
  )
    return false;

  if (
    roles.includes("teacher") &&
    module === "attendance" &&
    action === "submit" &&
    !policy.settings.teacher_self_checkin
  )
    return false;
  if (
    module === "settlements" &&
    ["approve", "unlock", "reject"].includes(action)
  )
    return roles.includes("supervisor");
  if (module === "settlements" && action === "submit")
    return roles.some((r) => ["supervisor", "finance"].includes(r));
  if (module === "settings" && action === "configure_absence")
    return roles.includes("supervisor");
  // 不可委派的账号安全边界优先于任何自定义授权。
  if (module === "accounts") {
    if (action === "update" && record?.id === user.id) return false;
    if (["create_personal", "reset_personal"].includes(action)) {
      if (roles.includes("supervisor")) return true;
      if (!roles.includes("academic")) return false;
      const key =
        action === "create_personal"
          ? "academic_can_create_accounts"
          : "academic_can_reset_accounts";
      if (policy.settings[key] === false) return false;
      const targetRoles =
        typeof record?.roles === "string"
          ? JSON.parse(record.roles)
          : record?.roles;
      return (
        Array.isArray(targetRoles) &&
        targetRoles.length === 1 &&
        ["teacher", "student"].includes(targetRoles[0])
      );
    }
    return roles.includes("supervisor");
  }
  if (module === "students" && action === "read_balance")
    return (
      roles.includes("teacher") &&
      !!user.teacher_id &&
      policy.modules.packages &&
      policy.settings.teacher_view_student_balance === true &&
      record?.teacher_id === user.teacher_id &&
      record?.current_main === true &&
      can(user, policy, "students", "read", record)
    );
  const granted = roles.some((role) => {
    if (role === "supervisor") return true;
    const custom = policy.rights.find(
      (r) => r.role === role && r.module === module && r.action === action,
    );
    return ["academic", "finance"].includes(role) && custom
      ? !!custom.allowed
      : !!defaults[role]?.[module]?.includes(action);
  });
  if (!granted) return false;
  if (roles.some((r) => ["teacher", "student"].includes(r))) {
    if (module === "profile") return !record || record.id === user.id;
    if (!record) return false;
    if (roles.includes("teacher"))
      return (
        !!user.teacher_id &&
        (record.teacher_id === user.teacher_id ||
          record.assistant_id === user.teacher_id)
      );
    return !!user.student_id && record.student_id === user.student_id;
  }
  return true;
}
export const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  roles: typeof u.roles === "string" ? JSON.parse(u.roles) : u.roles,
  phone: "***" + u.phone_last4,
  teacher_id: u.teacher_id,
  student_id: u.student_id,
  scope_campus: u.scope_campus ?? "",
  must_change: !!u.must_change,
  active: !!u.active,
  version: u.version,
});
// 金额按领域分别授予，避免只有学费权限就能读取所有教师薪酬。
export function projectRecord(user, policy, module, record) {
  if (!can(user, policy, module, "read", record)) return null;
  const result = structuredClone(record);
  const tuition = can(user, policy, "tuition", "read", record);
  const pay = can(user, policy, "teacher_pay", "read", record);
  function strip(value, domain) {
    if (Array.isArray(value)) {
      value.forEach((item) => strip(item, domain));
      return;
    }
    if (!value || typeof value !== "object") return;
    for (const key of Object.keys(value)) {
      if (key === "other_income" && !tuition) {
        delete value[key];
        continue;
      }
      const compact = key.replaceAll("_", "").toLowerCase();
      let fieldDomain =
        /teacher|salary|overrideRate|lockedRate/i.test(key) ||
        compact === "rate"
          ? "teacher_pay"
          : /tuition|studentpayment|unitprice|seatprice|suggestedprice|earnedamount|otherincome|balanceamount|depositamount|overflow/i.test(
                compact,
              )
            ? "tuition"
            : domain;
      if (
        /amount|price|rate|cost|fee|salary|paid|tuition|profit/i.test(key) &&
        (value[key] === null || typeof value[key] !== "object")
      ) {
        if (
          fieldDomain === "tuition"
            ? !tuition
            : fieldDomain === "teacher_pay"
              ? !pay
              : !(tuition && pay)
        )
          delete value[key];
      } else strip(value[key], fieldDomain);
    }
  }
  strip(
    result,
    ["tuition", "packages"].includes(module)
      ? "tuition"
      : module === "teacher_pay"
        ? "teacher_pay"
        : null,
  );
  return result;
}

// New tool permissions are separate from legacy financial reports and financial settings.
function identityPermission(user, policy, module, action, record) {
  const roles = user.roles;
  const supervisor = roles.includes('supervisor');
  const academic = roles.includes('academic');
  const consultant = roles.includes('consultant');
  const teacher = roles.includes('teacher');

  if (module === 'settings' && ['write', 'propose'].includes(action))
    return action === 'write' ? supervisor : supervisor || academic || consultant;
  if (module === 'settings' && record?.settings_scope === 'tools')
    return action === 'read' && (supervisor || academic || consultant ||
      (teacher && record.kind === 'report_dimensions'));
  if (['school_db','prices','feedback','ai','usage'].includes(module)) {
    if (module === 'usage') return action === 'read' && supervisor;

    if (module === 'prices') return action === 'write' ? supervisor : action === 'read' && (supervisor || academic || consultant || roles.includes('finance'));

    if (module === 'school_db') return action === 'read' && (supervisor || academic || consultant);
    if (module === 'ai') return action === 'use' && (supervisor || academic || consultant || roles.includes('finance') ||
      (teacher && record?.tool === 'feedback' &&
       !!user.teacher_id && record?.teacher_id === user.teacher_id));
    if (module === 'feedback') return action === 'confirm' ? supervisor || academic
      : action === 'write' && teacher && !!user.teacher_id && record?.teacher_id === user.teacher_id;

  }

  return undefined;
}
