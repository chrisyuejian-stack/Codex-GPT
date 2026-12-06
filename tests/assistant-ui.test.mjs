import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { tenantAssets } from "../scripts/frontend-bundle.mjs";

class DomNode {
  constructor(tag = "div") {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this._text = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.rows = 1;
    this.parentNode = null;
  }
  get childNodes() {
    return this.children;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
  }
  set textContent(v) {
    this._text = String(v ?? "");
    this.children = [];
  }
  get textContent() {
    return (
      this._text +
      this.children
        .map((c) => (typeof c === "string" ? c : c.textContent || ""))
        .join("")
    );
  }
  get classList() {
    const self = this;
    return {
      add(...xs) {
        const s = new Set((self.className || "").split(/\s+/).filter(Boolean));
        for (const x of xs) s.add(x);
        self.className = [...s].join(" ");
        self.attrs.class = self.className;
      },
      remove(...xs) {
        const drop = new Set(xs);
        self.className = (self.className || "")
          .split(/\s+/)
          .filter((x) => x && !drop.has(x))
          .join(" ");
        self.attrs.class = self.className;
      },
      toggle(v, force) {
        const on = force ?? !this.contains(v);
        if (on) this.add(v);
        else this.remove(v);
        return on;
      },
      contains(v) {
        return (self.className || "").split(/\s+/).includes(v);
      },
    };
  }
  get dataset() {
    return (this._dataset ??= {});
  }
  append(...xs) {
    for (const x of xs) {
      if (x === null || x === undefined) continue;
      if (typeof x === "object") x.parentNode = this;
      this.children.push(x);
    }
  }
  prepend(...xs) {
    for (const x of xs.slice().reverse()) {
      if (x === null || x === undefined) continue;
      if (typeof x === "object") x.parentNode = this;
      this.children.unshift(x);
    }
  }
  insertBefore(node, ref) {
    node.parentNode = this;
    const idx = this.children.indexOf(ref);
    if (idx < 0) this.children.push(node);
    else this.children.splice(idx, 0, node);
    return node;
  }
  replaceChildren(...xs) {
    this._text = "";
    this.children = [];
    this.append(...xs);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === "class") this.className = String(v);
    if (k === "hidden") this.hidden = true;
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  addEventListener(k, fn) {
    (this.listeners[k] ??= []).push(fn);
  }
  async click() {
    for (const fn of this.listeners.click || []) {
      await fn({ preventDefault() {}, stopPropagation() {} });
    }
  }
  findAll(pred) {
    const out = [];
    const walk = (node) => {
      for (const c of node.children || []) {
        if (c && typeof c === "object") {
          if (pred(c)) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    const parts = sel.trim().split(/\s+/);
    const matchOne = (node, token) => {
      if (token.startsWith(".")) return node.classList.contains(token.slice(1));
      return node.tag === token.split(/[:\[]/)[0];
    };
    const candidates = this.findAll((n) => matchOne(n, parts[parts.length - 1]));
    if (parts.length === 1) return candidates[0] || null;
    return (
      candidates.find((n) => {
        let cur = n.parentNode;
        let idx = parts.length - 2;
        while (cur && idx >= 0) {
          if (matchOne(cur, parts[idx])) idx--;
          cur = cur.parentNode;
        }
        return idx < 0;
      }) || null
    );
  }
}

async function createAssistantEnv({ roles = ["supervisor"], aiAllowed = true, mustChange = false } = {}) {
  const src = await readFile("src/tenant/fq-assistant.js", "utf8");
  const body = new DomNode("body");
  const frame = new DomNode("div");
  frame.className = "app-frame v-frame";
  const head = new DomNode("header");
  head.className = "v-head";
  const tools = new DomNode("div");
  tools.className = "v-head-tools";
  const searchToggle = new DomNode("button");
  searchToggle.className = "v-search-toggle";
  tools.append(searchToggle);
  head.append(tools);
  frame.append(head);
  body.append(frame);

  const makeStorage = () => {
    const map = new Map();
    return {
      get length() {
        return map.size;
      },
      key: (i) => [...map.keys()][i] ?? null,
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, String(v)),
      removeItem: (k) => map.delete(k),
    };
  };

  const document = {
    body,
    createElement: (tag) => new DomNode(tag),
    createElementNS: (_, tag) => new DomNode(tag),
    querySelector: (sel) => body.querySelector(sel),
    addEventListener() {},
  };

  const context = vm.createContext({
    console,
    URLSearchParams,
    Intl,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    RegExp,
    Promise,
    setTimeout,
    clearTimeout,
    document,
    location: { hash: "#today", assign() {} },
    sessionStorage: makeStorage(),
    localStorage: makeStorage(),
    matchMedia: () => ({ matches: false }),
    el(tag, text = null, attrs = {}) {
      const node = new DomNode(tag);
      if (text !== null && text !== undefined) node.textContent = text;
      for (const [k, v] of Object.entries(attrs || {})) {
        if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? "" : v);
      }
      return node;
    },
    me: {
      user: { id: "usr_test_1", name: "测试员", roles, must_change: mustChange },
    },
    enabled: (mod, act) => (mod === "ai" && act === "use" ? aiAllowed : true),
    todayBJ: () => "2026-12-06",
    base: "/",
    fetch: async () => ({ ok: false, status: 503, headers: { get: () => "application/json" }, json: async () => ({}) }),
  });
  context.globalThis = context;
  vm.runInContext(src, context);
  return { context, body, FQAssistant: context.FQAssistant };
}

test("#23 枫琴助手静态门禁：打包顺序正确，无 HTML 注入汇、行内样式或原生弹窗，导出回访预填入口", async () => {
  const [js, css, leads, bundle, assets] = await Promise.all([
    readFile("src/tenant/fq-assistant.js", "utf8"),
    readFile("src/tenant/fq-assistant.css", "utf8"),
    readFile("src/tenant/fq-leads.js", "utf8"),
    readFile("scripts/frontend-bundle.mjs", "utf8"),
    tenantAssets(),
  ]);

  assert.ok(bundle.indexOf("src/tenant/fq-teachers.js") < bundle.indexOf("src/tenant/fq-assistant.js"));
  assert.ok(bundle.indexOf("src/tenant/fq-assistant.css") > 0);
  assert.ok(bundle.indexOf("src/tenant/fq-assistant.css") < bundle.indexOf("src/tenant/fq.css"));
  assert.ok(assets.js.includes("globalThis.FQAssistant"));
  assert.ok(assets.css.includes("html .fq-ai-panel"));

  for (const [name, content] of [
    ["fq-assistant.js", js],
    ["fq-assistant.css", css],
    ["fq-leads.js", leads],
  ]) {
    assert.doesNotMatch(content, /innerHTML|unsafe-inline|unsafe-eval|onclick=/, name);
    assert.doesNotMatch(content, /\.style\.|setAttribute\(["']style["']/, name);
    assert.ok(!/(?<![.\w])(?:alert|prompt|confirm)\(/.test(content), name);
  }

  assert.match(leads, /openFollowupDrawer:/);
  assert.match(leads, /openLeadDetail:/);
  assert.match(leads, /activeContext:/);
});

test("#23 Markdown 安全子集渲染：支持标题/粗体/列表/表格/代码块，转义恶意标签且只渲染已核对引用", async () => {
  const { FQAssistant } = await createAssistantEnv();
  const clicked = [];
  const refs = [
    { type: "student", id: "stu_valid_1", label: "王一然", route: "#students?id=stu_valid_1" },
  ];
  const md = [
    "### 本周重点",
    "请重点跟进 **王一然** [[stu_valid_1]] 与未核验 [[stu_fake_999]]，命令 `check`。",
    "<script>window.pwned=1</script><img src=x onerror=pwn()>",
    "- 第一条待办",
    "- 第二条 **加粗**",
    "1. 步骤一",
    "2. 步骤二",
    "| 学员 | 剩余课时 |",
    "| --- | --- |",
    "| [[stu_valid_1]] | 2 |",
  ].join("\n");

  const dom = FQAssistant.renderMarkdown(md, refs, (r) => clicked.push(r));
  assert.equal(dom.findAll((n) => n.tag === "script").length, 0);
  assert.equal(dom.findAll((n) => n.tag === "img").length, 0);
  assert.ok(dom.textContent.includes("<script>window.pwned=1</script>"));
  assert.equal(dom.findAll((n) => n.tag === "h4").length, 1);
  assert.equal(dom.findAll((n) => n.tag === "ul").length, 1);
  assert.equal(dom.findAll((n) => n.tag === "ol").length, 1);
  assert.equal(dom.findAll((n) => n.tag === "table").length, 1);

  const refBtns = dom.findAll((n) => n.classList.contains("fq-ai-inline-ref"));
  assert.equal(refBtns.length, 2);
  assert.equal(refBtns[0].textContent, "王一然");
  assert.ok(!refBtns.some((b) => b.textContent.includes("stu_fake_999")));
  await refBtns[0].click();
  assert.equal(clicked.length, 1);
  assert.equal(clicked[0].id, "stu_valid_1");
});

test("#23 SSE 分块解析：跨 chunk 边界与 CRLF 正常还原 status/answer/cards/refs/done", async () => {
  const { FQAssistant } = await createAssistantEnv();
  const raw =
    ": heartbeat\r\n\r\n" +
    'event: status\r\ndata: {"text":"正在读取线索…"}\r\n\r\n' +
    'event: answer\ndata: {"markdown":"已完成梳理"}\n\n' +
    'event: cards\ndata: {"cards":[{"id":"c1","kind":"prefill"}]}\n\n' +
    'event: done\ndata: {"request_id":"air_1","quota":{"fast":{"used":3,"limit":80}}}';

  const part1 = FQAssistant.parseSSEBuffer(raw.slice(0, 58), false);
  const part2 = FQAssistant.parseSSEBuffer(part1.rest + raw.slice(58), true);
  const events = [...part1.events, ...part2.events];
  assert.deepEqual(
    events.map((e) => e.event),
    ["status", "answer", "cards", "done"],
  );
  assert.equal(events[0].data.text, "正在读取线索…");
  assert.equal(events[2].data.cards[0].id, "c1");
  assert.equal(events[3].data.request_id, "air_1");
});

test("#23 角色与权限门禁：仅主管/教务/顾问且具备 ai/use 挂载入口，其他角色不渲染入口且零请求", async () => {
  for (const role of ["supervisor", "academic", "consultant"]) {
    const { body, FQAssistant } = await createAssistantEnv({ roles: [role], aiAllowed: true });
    assert.equal(FQAssistant.canUseClient(), true, role);
    assert.ok(body.querySelector(".fq-ai-fab"), `${role} 应挂载桌面胶囊`);
    assert.ok(body.querySelector(".fq-ai-topbtn"), `${role} 应挂载顶栏按钮`);
  }

  for (const blocked of [
    { label: "finance", roles: ["finance"], aiAllowed: true },
    { label: "teacher", roles: ["teacher"], aiAllowed: true },
    { label: "student", roles: ["student"], aiAllowed: true },
    { label: "external_consultant", roles: ["external_consultant"], aiAllowed: true },
    { label: "consultant+external", roles: ["consultant", "external_consultant"], aiAllowed: true },
    { label: "no_ai_use", roles: ["academic"], aiAllowed: false },
    { label: "must_change", roles: ["supervisor"], aiAllowed: true, mustChange: true },
  ]) {
    const { body, FQAssistant } = await createAssistantEnv(blocked);
    assert.equal(FQAssistant.canUseClient(), false, blocked.label);
    assert.equal(body.querySelector(".fq-ai-fab"), null, `${blocked.label} 不应挂载胶囊`);
    assert.equal(body.querySelector(".fq-ai-topbtn"), null, `${blocked.label} 不应挂载顶栏按钮`);
  }
});
