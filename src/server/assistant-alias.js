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
    for (const v of [name, nickname])
      if (typeof v === "string" && v.length >= 2 && !this.names.has(v))
        this.names.set(v, e);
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
  observe(value) {
    if (typeof value === "string") {
      const e = this.entry(value);
      if (e) this.seen.add(e.code);
      return;
    }
    if (Array.isArray(value)) {
      for (const row of value) this.observe(row);
      return;
    }
    if (!value || typeof value !== "object") return;
    for (const e of this.ids.values())
      if (Object.values(value).includes(e.id)) this.seen.add(e.code);
    for (const [field, type] of [
      ["student", "student"],
      ["teacher", "teacher"],
      ["lead", "lead"],
      ["owner", "employee"],
      ["actor", "employee"],
      ["assistant", "teacher"],
    ]) {
      const name =
          value[field + "_name"] ??
          (field === "actor" ? value.actor_label : null),
        id = value[field + "_id"];
      if (name) {
        const e = this.add(type, id || "@name:" + name, name);
        if (e && id) this.seen.add(e.code);
      }
    }
    if (value.assignee?.name) {
      const e = this.add(
        "employee",
        value.assignee.id || "@name:" + value.assignee.name,
        value.assignee.name,
      );
      if (e && value.assignee.id) this.seen.add(e.code);
    }
    for (const v of Object.values(value))
      if (v && typeof v === "object") this.observe(v);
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
          (name) => this.names.get(name).code,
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
            const e = this.names.get(name);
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
