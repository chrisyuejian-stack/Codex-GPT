import { privateSafe } from "./ai-context.js";
const prefix = { student: "S", lead: "L", teacher: "T", employee: "U" },
  label = { student: "学员", lead: "线索", teacher: "老师", employee: "员工" };
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const privateText = (value) =>
  String(privateSafe(String(value)))
    .replace(/\b\d{17}[\dXx]\b/g, "[证件已隐去]")
    .replace(/\b[EGPSegps]\d{8}\b/g, "[证件已隐去]")
    .replace(/(?:\+?86[- ]?)?1[3-9](?:[- ]?\d){9}/g, "[手机号已隐去]");
export class AssistantAliases {
  constructor() {
    this.entries = new Map();
    this.ids = new Map();
    this.names = new Map();
    this.nameEntries = new Map();
    this.seen = new Set();
    // User-supplied names may be echoed as text, never as authorized records.
    this.userMentioned = new Set();
    this.counts = {};
  }
  add(type, id, name, nickname) {
    if (
      !prefix[type] ||
      typeof id !== "string" ||
      !id ||
      typeof name !== "string" ||
      !name
    )
      return null;
    let e = this.ids.get(type + ":" + id);
    if (!e) {
      const code =
        prefix[type] + (this.counts[type] = (this.counts[type] || 0) + 1);
      e = { type, id, name, code };
      this.ids.set(type + ":" + id, e);
      this.entries.set(code, e);
    }
    for (const v of [name, nickname]) {
      if (typeof v !== "string" || v.trim().length < 2) continue;
      if (!this.names.has(v)) this.names.set(v, e);
      const key = v.trim();
      if (!this.nameEntries.has(key)) this.nameEntries.set(key, new Set());
      this.nameEntries.get(key).add(e);
    }
    return e;
  }
  entry(value, type = null) {
    if (typeof value !== "string") return null;
    const code = value.replace(/^(学员|线索|老师|员工)/, "");
    const e =
      this.entries.get(code) ??
      (type
        ? this.ids.get(type + ":" + value)
        : [...this.ids.values()].find((e) => e.id === value));
    return e && (!type || e.type === type) ? e : null;
  }
  id(value, type) {
    return this.entry(value, type)?.id ?? null;
  }
  original(value) {
    return typeof value === "string"
      ? value.replace(
          /(?:学员|线索|老师|员工)?\b[SLTU]\d+\b/g,
          (v) => this.entry(v)?.name ?? "",
        )
      : value;
  }
  named(name, type = null) {
    const matches = [...(this.nameEntries.get(name.trim()) ?? [])]
      .filter(e => !e.id.startsWith("@") && (!type || e.type === type));
    if (matches.length === 1) return matches[0];
    const seen = matches.filter(e => this.seen.has(e.code));
    return seen.length === 1 ? seen[0] : null;
  }
  observe(value) {
    if (Array.isArray(value)) {
      for (const row of value) this.observe(row);
      return;
    }
    if (!value || typeof value !== "object") return;
    // Only identity fields in authorized tool records grant seen. A free-text
    // note containing even an exact ID or alias is not an identity reference.
    for (const key of ["id", "student_id", "teacher_id", "lead_id", "owner_id", "actor_id", "assistant_id", "assignee_id", "created_by", "updated_by", "submitted_by", "approved_by"]) {
      const e = this.entry(value[key]);
      if (e && !e.id.startsWith("@")) this.seen.add(e.code);
    }
    for (const ids of [value.student_ids, value.participant_student_ids, value.participants_summary?.student_ids])
      if (Array.isArray(ids))
        for (const id of ids) {
          const e = this.entry(id, "student");
          if (e && !e.id.startsWith("@")) this.seen.add(e.code);
        }
    const claim = (type, id, name) => {
      if (typeof name !== "string" || !name.trim()) return;
      const e = id ? this.add(type, id, name) : this.named(name, type);
      if (e && !e.id.startsWith("@")) this.seen.add(e.code);
      // Unknown structured names are still redacted, without inventing refs.
      else if (!this.nameEntries.has(name.trim()))
        this.add(type, "@name:" + type + ":" + name, name);
    };
    for (const [field, type] of [["student", "student"], ["teacher", "teacher"], ["lead", "lead"], ["owner", "employee"], ["actor", "employee"], ["assistant", "teacher"]])
      claim(type, value[field + "_id"], value[field + "_name"] ?? (field === "actor" ? value.actor_label : null));
    claim("employee", value.assignee?.id, value.assignee?.name);
    for (const names of [value.participants_summary?.names, value.student_names])
      if (Array.isArray(names)) for (const name of names) claim("student", null, name);
    for (const [key, v] of Object.entries(value))
      if (!/^(?:note|notes|content|public_text|text|chat_record|messages|user_input)$/.test(key) && v && typeof v === "object")
        this.observe(v);
  }
  userText(value) {
    return this.text(value, false, null, true);
  }
  text(value, restore = false, refs = null, userInput = false) {
    let out = privateText(value);
    if (restore) {
      const names = [...this.names.keys()].sort((a, b) => b.length - a.length);
      if (names.length)
        out = out.replace(
          new RegExp(names.map(escape).join("|"), "gu"),
          (name) => (this.named(name) ?? this.names.get(name)).code,
        );
      const replace = (v, allowMention = true) => {
        const e = this.entry(v);
        const seen = e && this.seen.has(e.code);
        const alias = /^(?:学员|线索|老师|员工)?[SLTU]\d+$/.test(v);
        if (
          !e ||
          (!seen && !(allowMention && alias && this.userMentioned.has(e.code)))
        ) return "";
        if (seen && refs && !e.id.startsWith("@")) refs.set(e.code, this.ref(e));
        return e.name;
      };
      out = out.replace(/\[\[([^\]\n]{1,150})\]\]/g, (_, v) => replace(v));
      out = out.replace(/(?:学员|线索|老师|员工)?\b[SLTU]\d+\b/g, (v) => replace(v));
      out = out.replace(/\b[a-z]+_[a-f0-9]{24}\b/g, (v) => replace(v, false));
      out = out.replace(
        /\b(?:stu|lead|tch|usr|les|pkg|pay|rec|cls|air|asf)_[A-Za-z0-9_-]{2,64}\b/g,
        (v) => replace(v, false),
      );
    } else {
      const names = [...this.names.keys()].sort((a, b) => b.length - a.length);
      if (names.length)
        out = out.replace(
          new RegExp(names.map(escape).join("|"), "gu"),
          (name) => {
            const e = this.named(name) ?? this.names.get(name);
            if (userInput) this.userMentioned.add(e.code);
            return label[e.type] + e.code;
          },
        );
      out = out.replace(/\b[a-z]+_[a-f0-9]{24}\b/g, (id) => {
        const e = this.entry(id);
        return e ? e.code : "[编号已隐去]";
      });
    }
    return out;
  }
  scrub(value) {
    if (Array.isArray(value)) return value.map((v) => this.scrub(v));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .filter(
            ([k]) =>
              !/(phone|email|mail_address|password|secret|token|salt|digest|hmac|cipher|passport|identity|id_card|certificate|document_number|parent_name|guardian_name|search_keys|route)/i.test(
                k,
              ),
          )
          .map(([k, v]) => [k, this.scrub(v)]),
      );
    return typeof value === "string" ? this.text(value) : value;
  }
  ref(e) {
    return {
      type: e.type,
      id: e.id,
      label: e.name,
      route:
        {
          student: "#students",
          lead: "#enrol-leads",
          teacher: "#teachers",
          employee: "#settings",
        }[e.type] +
        "?id=" +
        encodeURIComponent(e.id),
    };
  }
}
