import { fail } from "./core.js";
export const viewKeys = ["schedule", "comments", "balance", "payments"];
export function viewOptions(value) {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      fail(400, "学员显示设置格式不正确");
    }
  }
  if (value == null) value = {};
  if (
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !viewKeys.includes(k)) ||
    Object.values(value).some((v) => v !== null && typeof v !== "boolean")
  )
    fail(400, "学员显示设置仅接受四个布尔值或 null");
  return Object.fromEntries(viewKeys.map((k) => [k, value[k] ?? null]));
}
export function studentDefaults(policy) {
  return {
    schedule: true,
    comments: true,
    balance: policy.settings.student_view_balance !== false,
    payments: policy.settings.student_view_payments === true,
  };
}
export function effectiveStudentView(policy, value) {
  const options = viewOptions(value),
    defaults = studentDefaults(policy);
  const modules = {
    schedule: "schedule",
    comments: "comments",
    balance: "packages",
    payments: "tuition",
  };
  return Object.fromEntries(
    viewKeys.map((k) => [
      k,
      (options[k] ?? defaults[k]) && !!policy.modules[modules[k]],
    ]),
  );
}
