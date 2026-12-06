import { can } from "./permissions.js";
import { validateReadPaths } from "./read-batch.js";
const all = ["supervisor", "academic", "consultant", "finance"];
const obj = (properties, required = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const str = { type: "string" },
  date = { type: "string", description: "北京时间日期 YYYY-MM-DD" };
export function validDay(v) {
  return (
    typeof v === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  );
}
export function validMonth(v) {
  return typeof v === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(v);
}
function need(v) {
  if (!v) throw Error("tool_input");
}
const pick = (row, fields) => Object.fromEntries(fields.filter(k => Object.hasOwn(row, k)).map(k => [k, row[k]]));
// Cap rows, preserving complete names until the shared D3 scrub runs.
const compactRows = (rows, fields) => (rows ?? []).slice(0, 5).map(row => pick(row, fields));
function paymentMonth(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value.slice(0, 7);
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms + 28800000).toISOString().slice(0, 7) : null;
}
export const assistantTools = [
  {
    name: "get_today",
    roles: all,
    module: "home",
    description: "读取今天概况",
    parameters: obj({}),
    readPaths: () => ["c2/home"],
    statusText: "正在读取今天概况…",
  },
  {
    name: "get_todo",
    roles: all,
    module: "home",
    description: "读取当前员工待办与完整计数",
    parameters: obj({}),
    readPaths: () => ["todo/inbox?scope=mine&limit=50", "todo/summary"],
    statusText: "正在读取待办…",
  },
  {
    name: "search_students",
    roles: all,
    module: "students",
    description: "按姓名代号、拼音搜索学员",
    parameters: obj({ q: str }, ["q"]),
    readPaths: (a, c) => {
      need(typeof a.q === "string" && a.q.length <= 100);
      return ["c2/students?q=" + encodeURIComponent(c.aliases.original(a.q))];
    },
    statusText: "正在查找学员…",
  },
  {
    name: "get_student",
    roles: all,
    module: "students",
    description:
      "读取指定学员。id 使用 S1 等代号；sections 可含 credits/attendance/reviews/payments。",
    parameters: obj(
      {
        id: str,
        sections: {
          type: "array",
          items: { enum: ["credits", "attendance", "reviews", "payments"] },
          maxItems: 4,
        },
      },
      ["id"],
    ),
    readPaths: (a, c) => {
      const id = c.aliases.id(a.id, "student");
      need(id);
      const sections = a.sections ?? ["attendance"];
      need(
        Array.isArray(sections) &&
          sections.length <= 4 &&
          sections.every((s) =>
            ["credits", "attendance", "reviews", "payments"].includes(s),
          ),
      );
      return [
        "data/students/" + id,
        "c2/students/" + id,
        ...(sections.some((s) => ["attendance", "reviews"].includes(s))
          ? ["c2/students/" + id + "/history"]
          : []),
        ...(sections.includes("credits")
          ? ["credits/packages?student_id=" + id]
          : []),
        ...(sections.includes("payments")
          ? ["credits/payments?student_id=" + id]
          : []),
      ];
    },
    statusText: "正在读取学员资料…",
  },
  {
    name: "search_leads",
    roles: all,
    module: "leads",
    description: "搜索线索，status 对应 new/contacted/trial/enrolled/lost",
    parameters: obj({ q: str, status: str }),
    readPaths: () => ["tools/leads"],
    statusText: "正在查找线索…",
    async load(a, c) {
      need(a.q === undefined || (typeof a.q === "string" && a.q.length <= 100));
      need(
        a.status === undefined ||
          ["new", "contacted", "trial", "enrolled", "lost"].includes(a.status),
      );
      const rows = await c.io.pages("tools/leads");
      const q = c.aliases.original(a.q ?? "").toLowerCase();
      return {
        items: rows
          .filter(
            (r) =>
              (!q ||
                [r.name, r.nickname].some((n) =>
                  String(n ?? "")
                    .toLowerCase()
                    .includes(q),
                )) &&
              (!a.status || r.stage === a.status),
          )
          .slice(0, 50),
      };
    },
  },
  {
    name: "get_lead",
    roles: all,
    module: "leads",
    description: "读取一条线索及回访，id 使用 L1 等代号",
    parameters: obj({ id: str }, ["id"]),
    readPaths: (a, c) => {
      const id = c.aliases.id(a.id ?? a.lead_id, "lead");
      need(id);
      return ["tools/leads/" + id, "tools/leads/" + id + "/followups"];
    },
    statusText: "正在读取线索回访记录…",
  },
  {
    name: "get_schedule",
    roles: all,
    module: "schedule",
    description: "读取指定日期范围课表，跨度不超过14天",
    parameters: obj({ from: date, to: date, teacher_id: str }, ["from", "to"]),
    readPaths: (a, c) => {
      need(
        validDay(a.from) &&
          validDay(a.to) &&
          a.to > a.from &&
          Date.parse(a.to) - Date.parse(a.from) <= 14 * 86400000,
      );
      const teacher = a.teacher_id
        ? c.aliases.id(a.teacher_id, "teacher")
        : null;
      need(!a.teacher_id || teacher);
      return [
        "schedule?from=" +
          a.from +
          "&to=" +
          a.to +
          (teacher ? "&teacher_id=" + teacher : ""),
      ];
    },
    statusText: "正在读取课表…",
  },
  {
    name: "get_finance_month",
    roles: all,
    allowed: (user, policy) =>
      (can(user, policy, "reports", "read") && can(user, policy, "teacher_pay", "read")) ||
      can(user, policy, "tuition", "read"),
    description: "读取实收收款总额与笔数、待收欠费、确认收入、课酬、其他成本、利润及月结状态（未提交结算前也可读取实时数额）；due_items是欠费课时包，不是收款流水。",
    parameters: obj({ month: str }, ["month"]),
    readPaths: (a) => {
      need(validMonth(a.month));
      return ["c3/report?month=" + a.month, "c3/report/earned?month=" + a.month,
        "c3/receipts?month=" + a.month, "finance/settlement?month=" + a.month];
    },
    async load(a, c) {
      const tuition = can(c.user, c.policy, "tuition", "read");
      const [report, earned, receipts, settlement] = await Promise.all([
        c.io.read("c3/report?month=" + a.month),
        tuition ? c.io.read("c3/report/earned?month=" + a.month) : null,
        tuition ? c.io.read("c3/receipts?month=" + a.month) : null,
        c.io.read("finance/settlement?month=" + a.month),
      ]);
      if (![report, earned, receipts, settlement].some(Boolean)) return null;
      // Whitelist summary fields; never copy trend or full per-lesson earned.items.
      return {
        month: a.month,
        settlement: settlement?.record ?? null,
        receipts_summary: receipts ? { ...receipts.metrics, due_item_count: receipts.total ?? receipts.items?.length ?? 0 } : null,
        due_items: receipts ? compactRows(receipts.items, ["id", "package_id", "student_id", "student_name", "course_name", "valid_to", "due_amount"]) : null,
        report_summary: report ? pick(report, ["month", "cutoff", "locked", "lesson_count", "participant_count", "tuition_amount", "earned_amount", "teacher_pay_amount", "cost_amount", "profit_cash", "profit_earned", "unpriced_units", "other_income_amount"]) : null,
        earned_dimensions: earned?.dimensions ? Object.fromEntries(
          Object.entries(earned.dimensions).map(([key, rows]) => [key, { total: rows.length, items: compactRows(rows, ["id", "name", "earned_amount", "unpriced_units", "lesson_count", "units"]) }])
        ) : null,
      };
    },
    statusText: "正在读取本月财务…",
  },
  {
    name: "list_month_payments",
    roles: all,
    module: "tuition",
    description: "读取指定北京月份的实际收款流水、总额与笔数，未提交或未锁月也可查；items最多50笔，合计包含全部匹配流水。",
    parameters: obj({ month: str }, ["month"]),
    readPaths: (a) => { need(validMonth(a.month)); return ["credits/payments"]; },
    async load(a, c) {
      const rows = (await c.io.pages("credits/payments")).filter(row => paymentMonth(row.paid_at) === a.month);
      need(rows.every(row => Number.isFinite(row.amount)));
      return { month: a.month, payment_count: rows.length,
        total_amount: rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100,
        items: rows.slice(0, 50).map(row => pick(row, ["id", "student_id", "student_name", "amount", "method", "paid_at", "status", "notes", "note"])),
      };
    },
    statusText: "正在读取本月收款流水…",
  },
  {
    name: "list_teachers",
    roles: all,
    module: "settings",
    description: "只读取老师姓名、科目、校区",
    parameters: obj({}),
    readPaths: () => ["data/teachers"],
    shape: (values) => ({
      items: (values[0].items ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        subjects: t.subjects,
        campuses: t.campuses,
      })),
    }),
    statusText: "正在读取老师名单…",
  },
];
// P2/P3 扩展点：school_db.* 对接 schoolDatabaseContext；applications.* 保留给申请系统。
export const toolAllowed = (tool, user, policy) =>
  !!tool &&
  user.roles.some((r) => tool.roles.includes(r)) &&
  (tool.allowed ? tool.allowed(user, policy) : can(user, policy, tool.module, "read"));
export class AssistantReadIO {
  constructor(req, dispatch) {
    this.req = req;
    this.dispatch = dispatch;
    this.cache = new Map();
  }
  async read(path) {
    validateReadPaths([path]);
    if (!this.cache.has(path))
      this.cache.set(
        path,
        (async () => {
          const res = await this.dispatch(
            new Request(new URL("/api/" + path, this.req.url), {
              headers: this.req.headers,
            }),
          );
          if (!res.ok) return null;
          return res.json();
        })(),
      );
    return this.cache.get(path);
  }
  async pages(path) {
    const out = [];
    let offset = 0;
    for (let page = 0; page < 10; page++) {
      const data = await this.read(
        path + (path.includes("?") ? "&" : "?") + "offset=" + offset,
      );
      if (!data) throw Error("tool_access");
      out.push(...(data.items ?? []));
      if (data.next_offset == null) return out;
      need(Number.isSafeInteger(data.next_offset) && data.next_offset > offset);
      offset = data.next_offset;
    }
    throw Error("tool_index_limit");
  }
}
export async function buildAliasIndex(c) {
  // Private redaction index only: never observe it or expose it as tool data.
  const directory = await c.r.assistantAliasDirectory();
  for (const [type, table] of [
    ["student", "students"],
    ["lead", "leads"],
    ["teacher", "teachers"],
    ["employee", "users"],
  ])
    for (const row of directory[table]) {
      c.aliases.add(type, row.id, row.name, row.nickname);
      if (row.parent_name)
        c.aliases.add("employee", "@parent:" + row.id, row.parent_name);
    }
  c.aliases.add("employee", c.user.id, c.user.name);
}
function bounded(value, depth = 0) {
  if (depth > 8) return null;
  if (Array.isArray(value))
    return value.slice(0, 50).map((v) => bounded(v, depth + 1));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 100)
        .map(([k, v]) => [k, bounded(v, depth + 1)]),
    );
  return typeof value === "string" ? value.slice(0, 2000) : value;
}
export function boundedTool(value, c) {
  const before = new Set(c.aliases.seen);
  let data = bounded(value);
  c.aliases.observe(data);
  const candidates = new Set(c.aliases.seen);
  data = c.aliases.scrub(data);
  // 裁剪整条记录而非截断 JSON；未进入模型的对象不成为可引用事实。
  while (new TextEncoder().encode(JSON.stringify(data)).length > 12 * 1024) {
    let longest = null;
    const arrays = (v) => {
      if (!v || typeof v !== "object") return;
      for (const x of Object.values(v))
        if (
          Array.isArray(x) &&
          x.length &&
          (!longest || x.length > longest.length)
        )
          longest = x;
        else if (x && typeof x === "object") arrays(x);
    };
    arrays(data);
    if (!longest) {
      c.aliases.seen = before;
      return { error: "资料过长，请缩小查询范围" };
    }
    longest.pop();
  }
  const rendered = JSON.stringify(data);
  c.aliases.seen = new Set([
    ...before,
    ...[...candidates].filter((code) =>
      new RegExp("\\b" + code + "\\b").test(rendered),
    ),
  ]);
  return data;
}
export function takeToolData(value, c) {
  const before = new Set(c.aliases.seen),
    data = boundedTool(value, c),
    bytes = new TextEncoder().encode(JSON.stringify(data)).length;
  if (c.bytes + bytes > 47 * 1024) {
    c.aliases.seen = before;
    return { error: "资料总量已达上限，请缩小范围" };
  }
  c.bytes += bytes;
  return data;
}
export async function callTool(name, args, c) {
  const tool = assistantTools.find((t) => t.name === name);
  c.called.push(tool ? tool.name : "unknown");
  if (!toolAllowed(tool, c.user, c.policy)) return { error: "无权限或不存在" };
  c.status(tool.statusText);
  try {
    if (!args || typeof args !== "object" || Array.isArray(args))
      throw Error("tool_args");
    const paths = tool.readPaths(args, c);
    const values = tool.load
      ? [await tool.load(args, c)]
      : await Promise.all(paths.map((p) => c.io.read(p)));
    if (values.some((v) => !v)) return { error: "无权限或不存在" };
    const value = tool.shape
      ? tool.shape(values)
      : values.length === 1
        ? values[0]
        : { sections: values };
    return takeToolData(value, c);
  } catch {
    return { error: "无权限或不存在" };
  }
}
