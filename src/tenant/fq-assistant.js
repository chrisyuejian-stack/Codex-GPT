// 枫琴教务中心 · 枫琴助手（AI 助手）前端面板（#23，契约见 docs/fengqin/AI助手设计.md v1.0）
// 原则：服务端只读、按当前账号鉴权；程序算队列不占额度；建议以卡片呈现，采纳只打开既有抽屉并预填；
// 严禁任何 HTML 字符串拼接或行内样式，所有节点均通过 el() / textContent 安全构造。
(() => {
  "use strict";
  if (globalThis.FQAssistant) return;

  const n = el;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const P1_ROLES = ["supervisor", "academic", "consultant", "finance"];
  const CONV_PREFIX = "fq_ai_conv_v1:";
  const UI_PREFIX = "fq_ai_ui_v1:";
  const QHIDE_PREFIX = "fq_ai_qhide_v1:";

  const mqPhone = () => !!globalThis.matchMedia?.("(max-width: 900px)")?.matches;
  const bjtToday = () =>
    typeof todayBJ === "function"
      ? todayBJ()
      : new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date());

  const currMonthBJ = () => bjtToday().slice(0, 7);
  function prevMonthBJ() {
    const d = bjtToday(),
      y = Number(d.slice(0, 4)),
      m = Number(d.slice(5, 7));
    return m === 1 ? y - 1 + "-12" : y + "-" + String(m - 1).padStart(2, "0");
  }
  function defaultCloseMonth() {
    const d = bjtToday();
    return Number(d.slice(8, 10)) > 25 ? currMonthBJ() : prevMonthBJ();
  }

  function uuid() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    const b = new Uint8Array(16);
    if (globalThis.crypto?.getRandomValues) {
      globalThis.crypto.getRandomValues(b);
    } else {
      for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    }
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }

  const ssGet = (k, fallback) => {
    try {
      const raw = globalThis.sessionStorage?.getItem(k);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };
  const ssSet = (k, v) => {
    try {
      globalThis.sessionStorage?.setItem(k, JSON.stringify(v));
    } catch {}
  };
  const lsGet = (k, fallback) => {
    try {
      const raw = globalThis.localStorage?.getItem(k);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };
  const lsSet = (k, v) => {
    try {
      globalThis.localStorage?.setItem(k, JSON.stringify(v));
    } catch {}
  };

  function svgIcon(paths, filled = false) {
    const s = document.createElementNS(SVG_NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    if (filled) {
      s.setAttribute("fill", "currentColor");
    } else {
      s.setAttribute("fill", "none");
      s.setAttribute("stroke", "currentColor");
      s.setAttribute("stroke-width", "1.8");
      s.setAttribute("stroke-linecap", "round");
      s.setAttribute("stroke-linejoin", "round");
    }
    for (const [tag, attrs] of paths) {
      const p = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
      s.append(p);
    }
    return s;
  }

  const ICONS = {
    spark: () =>
      svgIcon(
        [
          ["path", { d: "M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9z" }],
          ["path", { d: "M19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z", opacity: "0.72" }],
        ],
        true,
      ),
    close: () => svgIcon([["path", { d: "M6 6l12 12M18 6L6 18" }]]),
    reset: () => svgIcon([["path", { d: "M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" }]]),
    send: () => svgIcon([["path", { d: "M4 12l16-8-6 16-2.5-6.5z" }]], true),
  };

  const QUEUE_KIND = {
    attendance: "点名销课",
    lead_followup: "线索回访",
    renewal: "续费提醒",
    makeup: "请假补课",
    payment_check: "收款核对",
  };

  const CHANNEL_LABEL = {
    phone: "电话",
    wechat: "微信",
    visit: "到访",
    other: "其他",
  };

  const ERROR_MESSAGES = {
    assistant_forbidden: "当前账号暂无枫琴助手使用权限。",
    assistant_action_forbidden: "当前账号没有执行这项总结的权限。",
    assistant_bad_request: "请求内容格式不正确，请调整后再试。",
    ai_quota_exceeded: "今日 AI 额度已用完，北京时间明日 0 点自动恢复；「今天先做」不受影响。",
    ai_not_configured: "尚未配置 AI 模型密钥，请主管在「设置 › AI」中配置后再试。",
    model_timeout: "AI 思考超时，本次不扣额度，请稍后重试或缩小提问范围。",
    model_error: "AI 服务暂时繁忙，本次不扣额度，请稍后再试。",
    tool_error: "读取业务数据时出错，本次不扣额度。",
  };

  const ACTION_META = {
    my_brief: {
      title: "我的日报 / 周报",
      desc: "汇总课程、待点名销课、待回访线索与续费提醒",
      chip: "我的简报",
      variants: [
        ["今日", { range: "day" }],
        ["本周", { range: "week" }],
      ],
    },
    business_brief: {
      title: "机构经营简报",
      desc: "出勤销课、确认收入与实收、线索转化与流失风险",
      chip: "经营简报",
      variants: [
        ["今日", { range: "day" }],
        ["本周", { range: "week" }],
        ["本月", { range: "month", _monthPick: "curr" }],
        ["上月", { range: "month", _monthPick: "prev" }],
      ],
    },
    month_close_check: {
      title: "月结检查",
      desc: "核查未点名、待核对收款、实收与课酬汇总及锁月状态",
      chip: "月结检查",
      variants: [
        ["上月", { _monthPick: "prev" }],
        ["本月", { _monthPick: "curr" }],
      ],
    },
    lead_triage: {
      title: "线索分诊",
      descLead: "梳理当前线索历次回访、意向判断、下一步建议与沟通话术",
      descAll: "把进行中线索按「该跟没跟 / 快凉了 / 可转化」分组",
      chip: "线索分诊",
    },
  };

  // ---------- 安全 Markdown 子集渲染（纯 DOM + textContent，零 HTML 解析） ----------
  function appendInline(parent, text, refsByKey, onRefClick) {
    const src = String(text || "");
    const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[\[([A-Za-z0-9_.:-]{1,120})\]\]/g;
    let last = 0,
      m;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) parent.append(src.slice(last, m.index));
      if (m[1] !== undefined) {
        parent.append(n("code", m[1]));
      } else if (m[2] !== undefined) {
        parent.append(n("strong", m[2]));
      } else if (m[3] !== undefined) {
        const key = m[3];
        const ref = refsByKey?.get(key);
        if (ref) {
          const btn = n("button", ref.label || key, {
            type: "button",
            class: "fq-ai-inline-ref",
          });
          btn.addEventListener("click", () => onRefClick?.(ref));
          parent.append(btn);
        } else {
          parent.append(key);
        }
      }
      last = re.lastIndex;
    }
    if (last < src.length) parent.append(src.slice(last));
  }

  function renderMarkdown(markdown, refs = [], onRefClick = null) {
    const box = n("div", null, { class: "fq-ai-md" });
    const refsByKey = new Map();
    for (const r of Array.isArray(refs) ? refs : []) {
      if (!r || typeof r !== "object") continue;
      if (r.id) refsByKey.set(String(r.id), r);
      if (r.label) refsByKey.set(String(r.label), r);
    }
    const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
    let listEl = null,
      listKind = "",
      i = 0;
    const closeList = () => {
      listEl = null;
      listKind = "";
    };
    const splitCells = (row) =>
      row
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((c) => c.trim());

    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        closeList();
        i++;
        const buf = [];
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          buf.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const pre = n("pre"),
          code = n("code", buf.join("\n"));
        pre.append(code);
        box.append(pre);
        continue;
      }
      if (
        /^\s*\|.*\|\s*$/.test(line) &&
        i + 1 < lines.length &&
        /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])
      ) {
        closeList();
        const headers = splitCells(line);
        i += 2;
        const wrap = n("div", null, { class: "fq-ai-tw" }),
          table = n("table"),
          thead = n("thead"),
          trHead = n("tr"),
          tbody = n("tbody");
        for (const h of headers) {
          const th = n("th");
          appendInline(th, h, refsByKey, onRefClick);
          trHead.append(th);
        }
        thead.append(trHead);
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
          const tr = n("tr");
          for (const c of splitCells(lines[i])) {
            const td = n("td");
            appendInline(td, c, refsByKey, onRefClick);
            tr.append(td);
          }
          tbody.append(tr);
          i++;
        }
        table.append(thead, tbody);
        wrap.append(table);
        box.append(wrap);
        continue;
      }
      let m;
      if ((m = /^\s*#{1,4}\s+(.*)$/.exec(line))) {
        closeList();
        const h4 = n("h4");
        appendInline(h4, m[1], refsByKey, onRefClick);
        box.append(h4);
      } else if ((m = /^\s*[-*•]\s+(.*)$/.exec(line))) {
        if (listKind !== "ul") {
          listEl = n("ul");
          listKind = "ul";
          box.append(listEl);
        }
        const li = n("li");
        appendInline(li, m[1], refsByKey, onRefClick);
        listEl.append(li);
      } else if ((m = /^\s*\d+[.)、]\s+(.*)$/.exec(line))) {
        if (listKind !== "ol") {
          listEl = n("ol");
          listKind = "ol";
          box.append(listEl);
        }
        const li = n("li");
        appendInline(li, m[1], refsByKey, onRefClick);
        listEl.append(li);
      } else if ((m = /^\s*>\s?(.*)$/.exec(line))) {
        closeList();
        const bq = n("blockquote");
        appendInline(bq, m[1], refsByKey, onRefClick);
        box.append(bq);
      } else if (!line.trim()) {
        closeList();
      } else {
        closeList();
        const p = n("p");
        appendInline(p, line, refsByKey, onRefClick);
        box.append(p);
      }
      i++;
    }
    return box;
  }

  // ---------- SSE 协议分块解析 ----------
  function parseSSEBuffer(buffer, flush = false) {
    const normalized = buffer.replace(/\r\n/g, "\n");
    const events = [];
    let rest = normalized;
    while (true) {
      const idx = rest.indexOf("\n\n");
      if (idx < 0) break;
      const block = rest.slice(0, idx);
      rest = rest.slice(idx + 2);
      const parsed = parseOneSSEBlock(block);
      if (parsed) events.push(parsed);
    }
    if (flush && rest.trim()) {
      const parsed = parseOneSSEBlock(rest);
      if (parsed) events.push(parsed);
      rest = "";
    }
    return { events, rest };
  }

  function parseOneSSEBlock(block) {
    let event = "message";
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
    }
    if (!dataLines.length) return null;
    const raw = dataLines.join("\n");
    let data = raw;
    try {
      data = JSON.parse(raw);
    } catch {}
    return { event, data };
  }

  // ---------- 权限与角色判断 ----------
  function canUseClient() {
    if (typeof me === "undefined" || !me?.user || me.user.must_change) return false;
    const roles = Array.isArray(me.user.roles) ? me.user.roles : [];
    if (roles.includes("external_consultant")) return false;
    if (!roles.some((r) => P1_ROLES.includes(r))) return false;
    if (typeof enabled === "function" && !enabled("ai", "use")) return false;
    return true;
  }

  function defaultRoleActions() {
    const roles = Array.isArray(me?.user?.roles) ? me.user.roles : [];
    const out = ["my_brief"];
    if (roles.includes("supervisor")) out.push("business_brief");
    if (roles.some((r) => ["supervisor", "finance"].includes(r))) out.push("month_close_check");
    const canReadLeads = typeof enabled === "function" ? enabled("leads", "read") : roles.some((r) => ["supervisor", "academic", "consultant"].includes(r));
    const canUpdateLeads = typeof enabled === "function" ? enabled("leads", "update") : canReadLeads;
    if (canReadLeads) {
      out.push("lead_triage");
      if (canUpdateLeads) out.push("followup_from_chat");
    }
    return out;
  }

  // ---------- 运行时状态 ----------
  let hostEl = null,
    panelEl = null,
    topBtnEl = null,
    quotaEl = null,
    clearBtnEl = null,
    ctxEl = null,
    bodyEl = null,
    inputEl = null,
    chatFollowBtnEl = null,
    sendBtnEl = null,
    depthSelEl = null;

  let statusData = null,
    queueData = null,
    statusLoading = false,
    queueLoading = false,
    serverDenied = false,
    isOpen = false,
    busy = false,
    abortCtrl = null,
    detachedSig = "",
    conv = [],
    depth = "fast";

  const userId = () => me?.user?.id || "anon";
  const convKey = () => CONV_PREFIX + userId();
  const uiKey = () => UI_PREFIX + userId();
  const qHideKey = (day) => QHIDE_PREFIX + userId() + ":" + day;

  function loadUserSession() {
    const savedConv = ssGet(convKey(), []);
    conv = Array.isArray(savedConv) ? savedConv.slice(-40) : [];
    const ui = ssGet(uiKey(), {});
    isOpen = !!ui?.open;
    depth = ui?.depth === "deep" ? "deep" : "fast";
    return ui;
  }

  function saveConv() {
    conv = conv.slice(-40);
    ssSet(convKey(), conv);
  }

  function saveUi() {
    ssSet(uiKey(), {
      open: isOpen,
      draft: inputEl ? inputEl.value.slice(0, 4000) : "",
      depth,
    });
  }

  function clearUserSession() {
    try {
      if (globalThis.sessionStorage) {
        const keys = [];
        for (let i = 0; i < globalThis.sessionStorage.length; i++) {
          const k = globalThis.sessionStorage.key(i);
          if (k && (k.startsWith(CONV_PREFIX) || k.startsWith(UI_PREFIX))) keys.push(k);
        }
        for (const k of keys) globalThis.sessionStorage.removeItem(k);
      }
    } catch {}
    conv = [];
    statusData = null;
    queueData = null;
    serverDenied = false;
    isOpen = false;
    detachedSig = "";
  }

  function hiddenQueueIds() {
    const list = lsGet(qHideKey(bjtToday()), []);
    return new Set(Array.isArray(list) ? list : []);
  }

  function hideQueueItem(id) {
    const day = bjtToday();
    const s = hiddenQueueIds();
    s.add(id);
    lsSet(qHideKey(day), [...s].slice(-100));
    try {
      const prefix = QHIDE_PREFIX + userId() + ":";
      for (let i = (globalThis.localStorage?.length || 0) - 1; i >= 0; i--) {
        const k = globalThis.localStorage.key(i);
        if (k && k.startsWith(prefix) && k !== qHideKey(day)) globalThis.localStorage.removeItem(k);
      }
    } catch {}
    renderBody();
  }

  function restoreQueueItems() {
    lsSet(qHideKey(bjtToday()), []);
    renderBody();
  }

  // ---------- 页面上下文识别（§3.3） ----------
  const ROUTE_LABELS = {
    today: "今天",
    "todo-unchecked": "待办 · 点名销课",
    "todo-makeup": "待办 · 请假补课",
    "todo-followup": "待办 · 跟进任务",
    "todo-renewal": "待办 · 续费提醒",
    "schedule-week": "课表 · 周课表",
    "schedule-student": "课表 · 按学员",
    "schedule-fixed": "课表 · 固定排课",
    "schedule-classes": "课表 · 班级",
    students: "学员",
    "enrol-leads": "线索",
    "settings-teachers": "老师",
    "teachers-rates": "课酬标准",
  };

  function detectRawContext() {
    const rawHash = String(globalThis.location?.hash || "#today").slice(0, 200) || "#today";
    const [hashBase, queryStr] = rawHash.replace(/^#/, "").split("?");
    const params = new URLSearchParams(queryStr || "");

    const leadActive = globalThis.FQLeads?.activeContext?.();
    const qLeadId = hashBase.includes("leads") ? params.get("id") : null;
    if (leadActive?.id || qLeadId) {
      const id = leadActive?.id || qLeadId;
      const name = leadActive?.name || "";
      return {
        route: rawHash,
        object: { type: "lead", id },
        _label: "正在看：线索 " + (name || id),
        _sig: rawHash + "|lead:" + id,
      };
    }

    const stuParsed = globalThis.ChannelRebuild?.parseStudentHash?.(hashBase);
    const qStuId = hashBase === "students" ? params.get("id") : null;
    const onRow = hashBase === "students" ? document.querySelector?.(".fq-st-row.is-on[data-id]") : null;
    const stuId = stuParsed?.[0] || qStuId || onRow?.dataset?.id || "";
    if (stuId) {
      const items = globalThis.ChannelV2People?.studentData?.state?.items || [];
      const rec = items.find((x) => x.id === stuId);
      const heroName = document.querySelector?.(".fq-st-hero h2, .fq-st-dhead h2")?.textContent?.trim();
      const rowName = onRow?.querySelector?.("strong")?.childNodes?.[0]?.textContent?.trim();
      const name = rec?.name || heroName || rowName || "";
      return {
        route: rawHash,
        object: { type: "student", id: stuId },
        _label: "正在看：学员 " + (name || stuId),
        _sig: rawHash + "|student:" + stuId,
      };
    }

    if (hashBase.startsWith("finance")) {
      const m =
        typeof financeMonth === "string" && /^\d{4}-\d{2}$/.test(financeMonth)
          ? financeMonth
          : bjtToday().slice(0, 7);
      return {
        route: rawHash,
        period: { month: m },
        _label: "正在看：财务 · " + m,
        _sig: rawHash + "|month:" + m,
      };
    }

    const pageName =
      ROUTE_LABELS[hashBase] ||
      (hashBase.startsWith("settings") ? "设置" : hashBase.startsWith("todo") ? "待办" : hashBase || "今天");
    return {
      route: rawHash,
      _label: "当前页面：" + pageName,
      _sig: rawHash,
    };
  }

  function effectiveContext() {
    const raw = detectRawContext();
    if (detachedSig && detachedSig === raw._sig) return null;
    if (detachedSig && detachedSig !== raw._sig) detachedSig = "";
    const out = { route: raw.route };
    if (raw.object) out.object = raw.object;
    if (raw.period) out.period = raw.period;
    return out;
  }

  // ---------- 路由跳转与对象定位 ----------
  async function navigateTarget(route, ref = null) {
    if (mqPhone() && isOpen) setOpen(false);
    const raw = String(route || ref?.route || "").trim();
    const [baseHash, qStr] = raw.replace(/^#/, "").split("?");
    const params = new URLSearchParams(qStr || "");

    const stuId = (ref?.type === "student" && ref.id) || (baseHash === "students" ? params.get("id") : "");
    if (stuId && globalThis.ChannelRebuild?.goStudent) {
      globalThis.ChannelRebuild.goStudent(stuId, "overview");
      return;
    }

    const leadId =
      (ref?.type === "lead" && ref.id) ||
      (baseHash === "enrol-leads" || baseHash === "leads" ? params.get("id") : "");
    if (leadId) {
      if (globalThis.location && globalThis.location.hash !== "#enrol-leads") {
        globalThis.location.hash = "enrol-leads";
      }
      if (globalThis.FQLeads?.openLeadDetail) {
        try {
          await globalThis.FQLeads.openLeadDetail(leadId);
        } catch (e) {
          if (typeof notice === "function") notice(e.message || String(e));
        }
      }
      return;
    }

    if (baseHash === "schedule") {
      if (globalThis.location) globalThis.location.hash = "schedule-week";
      return;
    }

    if (baseHash === "teachers") {
      if (globalThis.location) globalThis.location.hash = "settings-teachers";
      return;
    }

    if (baseHash === "finance") {
      if (globalThis.location) globalThis.location.hash = "finance-overview";
      return;
    }

    if (baseHash === "settings") {
      if (globalThis.location) {
        globalThis.location.hash = ref?.type === "employee" ? "settings-accounts" : "settings-institution";
      }
      return;
    }

    if (baseHash && globalThis.location) {
      globalThis.location.hash = baseHash;
    }
  }

  // ---------- 接口请求 ----------
  const apiBase = () => (typeof base === "string" ? base : "/");
  const feedbackIdemKeys = new Map();

  async function fetchStatus() {
    if (statusLoading) return;
    statusLoading = true;
    try {
      const res = await fetch(apiBase() + "api/assistant/status", { credentials: "same-origin" });
      if (res.status === 401) {
        globalThis.location?.assign?.(apiBase() + "login");
        return;
      }
      if (res.status === 403) {
        serverDenied = true;
        teardown();
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (data?.enabled === false) {
          serverDenied = true;
          teardown();
          return;
        }
        statusData = data;
      }
    } catch {}
    statusLoading = false;
    renderHeader();
    renderContextBar();
    renderComposerState();
    renderBody();
  }

  async function fetchQueue() {
    if (queueLoading) return;
    queueLoading = true;
    if (!queueData && !conv.length) renderBody();
    try {
      const res = await fetch(apiBase() + "api/assistant/queue", { credentials: "same-origin" });
      if (res.ok) queueData = await res.json();
    } catch {}
    queueLoading = false;
    if (!conv.length) renderBody();
  }

  function reportFeedback(requestId, card, action) {
    if (!requestId || !card?.id || !card?.kind) return;
    const sig = requestId + "|" + card.id + "|" + action;
    let key = feedbackIdemKeys.get(sig);
    if (!key) {
      key = uuid();
      feedbackIdemKeys.set(sig, key);
    }
    fetch(apiBase() + "api/assistant/feedback", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      credentials: "same-origin",
      body: JSON.stringify({
        request_id: requestId,
        card_id: card.id,
        card_kind: card.kind,
        action,
        ...(card.target ? { target: card.target } : {}),
      }),
    }).catch(() => {});
  }

  function friendlyError(code, fallback, httpStatus) {
    if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
    if (httpStatus === 404) return "助手后端服务尚未部署就绪，请稍后再试。";
    if (httpStatus === 429) return ERROR_MESSAGES.ai_quota_exceeded;
    if (httpStatus === 503) return ERROR_MESSAGES.ai_not_configured;
    return fallback || "请求未能完成，请稍后重试。";
  }

  async function runStream(endpoint, payload, turnMsg) {
    busy = true;
    abortCtrl = typeof AbortController === "function" ? new AbortController() : null;
    renderHeader();
    renderContextBar();
    renderComposerState();
    renderBody();
    scrollBottom();

    const idemKey = uuid();
    try {
      const res = await fetch(apiBase() + "api/assistant/" + endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          "Idempotency-Key": idemKey,
        },
        credentials: "same-origin",
        body: JSON.stringify(payload),
        ...(abortCtrl ? { signal: abortCtrl.signal } : {}),
      });

      if (res.status === 401) {
        globalThis.location?.assign?.(apiBase() + "login");
        return;
      }

      const ctype = res.headers.get("content-type") || "";
      if (!res.ok || !ctype.includes("text/event-stream")) {
        let data = {};
        try {
          data = await res.json();
        } catch {}
        const code = data.code || data.error || "";
        turnMsg.role = "error";
        turnMsg.statusText = "";
        turnMsg.content = friendlyError(code, data.message, res.status);
        saveConv();
        return;
      }

      if (!res.body?.getReader) {
        const text = await res.text();
        const { events } = parseSSEBuffer(text, true);
        for (const ev of events) applyStreamEvent(ev, turnMsg);
        turnMsg.statusText = "";
        saveConv();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          buf += decoder.decode();
          const { events } = parseSSEBuffer(buf, true);
          for (const ev of events) applyStreamEvent(ev, turnMsg);
          break;
        }
        buf += decoder.decode(value, { stream: true });
        const parsed = parseSSEBuffer(buf, false);
        buf = parsed.rest;
        for (const ev of parsed.events) applyStreamEvent(ev, turnMsg);
        renderBody();
        scrollBottom();
      }
      turnMsg.statusText = "";
      if (!turnMsg.content && !(turnMsg.cards && turnMsg.cards.length) && turnMsg.role !== "error") {
        turnMsg.role = "error";
        turnMsg.content = "未收到有效回复，请再试一次。";
      }
      saveConv();
    } catch (err) {
      if (err?.name === "AbortError") {
        turnMsg.statusText = "";
        if (!turnMsg.content) {
          conv = conv.filter((x) => x !== turnMsg);
        }
      } else {
        turnMsg.role = "error";
        turnMsg.statusText = "";
        turnMsg.content = "网络连接中断，请检查网络后再试。";
      }
      saveConv();
    } finally {
      busy = false;
      abortCtrl = null;
      renderHeader();
      renderContextBar();
      renderComposerState();
      renderBody();
      scrollBottom();
    }
  }

  function applyStreamEvent(ev, turnMsg) {
    const d = ev.data || {};
    if (ev.event === "status") {
      turnMsg.statusText = String(d.text || "正在处理…");
    } else if (ev.event === "answer") {
      turnMsg.content = String(d.markdown || "");
    } else if (ev.event === "cards") {
      turnMsg.cards = Array.isArray(d.cards)
        ? d.cards.slice(0, 5).map((c) => ({ ...c, _state: c._state || "pending" }))
        : [];
    } else if (ev.event === "refs") {
      turnMsg.refs = Array.isArray(d.refs) ? d.refs : [];
    } else if (ev.event === "done") {
      turnMsg.statusText = "";
      if (d.request_id) turnMsg.request_id = String(d.request_id);
      if (d.quota && statusData) statusData.quota = d.quota;
      else if (d.quota) statusData = { enabled: true, configured: true, quota: d.quota, actions: defaultRoleActions(), forms: ["lead_followup"] };
    } else if (ev.event === "error") {
      turnMsg.statusText = "";
      turnMsg.role = "error";
      turnMsg.content = friendlyError(d.code, d.message, 0);
    }
  }

  // ---------- 业务动作触发 ----------
  function allowedActions() {
    return Array.isArray(statusData?.actions) ? statusData.actions : defaultRoleActions();
  }

  function orderedSummaryActions() {
    const allowed = new Set(allowedActions());
    const raw = detectRawContext();
    let order = ["my_brief", "lead_triage", "business_brief", "month_close_check"];
    if (raw.object?.type === "lead" || raw.route.includes("leads")) {
      order = ["lead_triage", "my_brief", "business_brief", "month_close_check"];
    } else if (raw.route.includes("finance")) {
      order = ["month_close_check", "business_brief", "my_brief", "lead_triage"];
    }
    return order.filter((a) => allowed.has(a));
  }

  function isConfigured() {
    return statusData ? statusData.configured !== false : true;
  }

  async function triggerRun(action, customParams = null, userLabel = "") {
    if (busy || !isConfigured()) return;
    const baseCtx = effectiveContext();
    const params = { ...(customParams || {}) };
    const monthPick = params._monthPick;
    delete params._monthPick;
    const pickedMonth = monthPick === "prev" ? prevMonthBJ() : monthPick === "curr" ? currMonthBJ() : "";
    let ctx = baseCtx;

    if (action === "my_brief" && !params.range) params.range = "day";
    if (action === "business_brief" && !params.range) params.range = "month";
    if (action === "business_brief" && pickedMonth) {
      params.month = pickedMonth;
      ctx = { ...(baseCtx || { route: location.hash || "#today" }), period: { month: pickedMonth } };
    }
    if (action === "month_close_check" && !params.month) {
      params.month = pickedMonth || ctx?.period?.month || defaultCloseMonth();
    }
    if (action === "lead_triage" && !params.lead_id && ctx?.object?.type === "lead") {
      params.lead_id = ctx.object.id;
    }

    const briefPeriodLabel =
      pickedMonth && params.range === "month"
        ? pickedMonth
        : { day: "今日", week: "本周", month: ctx?.period?.month || "本月" }[params.range] || "本月";
    const label =
      userLabel ||
      (action === "my_brief"
        ? params.range === "week"
          ? "生成我的本周简报"
          : "生成我的今日简报"
        : action === "business_brief"
          ? "生成机构经营简报（" + briefPeriodLabel + "）"
          : action === "month_close_check"
            ? "执行月结检查（" + params.month + "）"
            : action === "lead_triage"
              ? params.lead_id
                ? "梳理当前线索并给出跟进建议"
                : "对进行中线索做分诊归类"
              : "整理聊天记录为回访卡片");

    conv.push({ role: "user", content: label, isAction: true });
    const botMsg = { role: "assistant", content: "", statusText: "正在准备数据…", cards: [], refs: [] };
    conv.push(botMsg);
    saveConv();

    const payload = { action, params, depth };
    if (ctx) payload.context = ctx;
    await runStream("run", payload, botMsg);
  }

  async function triggerChat(rawText) {
    const text = String(rawText || "").trim().slice(0, 4000);
    if (!text || busy || !isConfigured()) return;
    if (inputEl) {
      inputEl.value = "";
      inputEl.rows = 1;
      saveUi();
    }

    const history = conv
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.content && !m.isAction)
      .slice(-15)
      .map((m) => ({ role: m.role, content: String(m.content).slice(0, 4000) }));
    history.push({ role: "user", content: text });

    conv.push({ role: "user", content: text });
    const botMsg = { role: "assistant", content: "", statusText: "正在思考…", cards: [], refs: [] };
    conv.push(botMsg);
    saveConv();

    const ctx = effectiveContext();
    const payload = { messages: history.slice(-16), depth };
    if (ctx) payload.context = ctx;
    await runStream("chat", payload, botMsg);
  }

  async function triggerFollowupFromChat() {
    if (busy || !isConfigured()) return;
    const ctx = effectiveContext();
    if (ctx?.object?.type !== "lead" || !ctx.object.id) {
      if (typeof notice === "function") notice("请先打开一条线索，再将聊天记录整理成回访。");
      return;
    }
    const text = String(inputEl?.value || "").trim().slice(0, 4000);
    if (!text) {
      inputEl?.focus?.();
      if (typeof notice === "function") notice("请先在输入框粘贴与家长或学员的聊天记录。");
      return;
    }
    if (inputEl) {
      inputEl.value = "";
      inputEl.rows = 1;
      saveUi();
    }
    await triggerRun(
      "followup_from_chat",
      { lead_id: ctx.object.id, text },
      "整理聊天记录为回访：\n" + (text.length > 120 ? text.slice(0, 120) + "…" : text),
    );
  }

  // ---------- 卡片采纳与交互 ----------
  async function adoptCard(msg, card) {
    reportFeedback(msg.request_id, card, "adopted");
    if (card.kind === "open") {
      card._state = "adopted";
      saveConv();
      renderBody();
      await navigateTarget(card.route, card.target || null);
      return;
    }
    if (card.kind === "prefill" && card.form === "lead_followup") {
      const leadId = card.target?.id;
      if (!leadId || !globalThis.FQLeads?.openFollowupDrawer) {
        if (typeof notice === "function") notice("未找到对应线索，无法打开回访表单。");
        return;
      }
      card._state = "adopted";
      saveConv();
      renderBody();
      if (mqPhone() && isOpen) setOpen(false);
      try {
        await globalThis.FQLeads.openFollowupDrawer(leadId, card.fields || {}, {
          onSaved: () => {
            card._state = "saved";
            saveConv();
            reportFeedback(msg.request_id, card, "saved");
            if (isOpen) renderBody();
          },
        });
      } catch (e) {
        if (typeof notice === "function") notice(e.message || String(e));
      }
    }
  }

  async function copyCardText(msg, card, textValue) {
    const content = String(textValue ?? card.text ?? "");
    if (!content) return;
    let ok = false;
    try {
      if (globalThis.navigator?.clipboard?.writeText) {
        await globalThis.navigator.clipboard.writeText(content);
        ok = true;
      }
    } catch {}
    if (!ok) {
      const ta = n("textarea", content);
      document.body.append(ta);
      ta.select?.();
      try {
        ok = !!document.execCommand?.("copy");
      } catch {}
      ta.remove();
    }
    card._state = "copied";
    saveConv();
    reportFeedback(msg.request_id, card, "copied");
    renderBody();
    if (typeof notice === "function") notice(ok ? "草稿已复制，请核对后再发送" : "请手动长按复制草稿框文字", "success");
  }

  function dismissCard(msg, card) {
    card._state = "dismissed";
    saveConv();
    reportFeedback(msg.request_id, card, "dismissed");
    renderBody();
  }

  // ---------- 界面渲染 ----------
  function renderHeader() {
    if (!quotaEl || !clearBtnEl) return;
    if (statusData && statusData.configured === false) {
      quotaEl.textContent = "未配密钥";
      quotaEl.className = "fq-ai-quota is-warn";
      quotaEl.title = "主管可在「设置 › AI」配置模型与密钥";
    } else if (statusData?.quota) {
      const q = depth === "deep" ? statusData.quota.deep : statusData.quota.fast;
      if (q && typeof q.limit === "number") {
        quotaEl.textContent = (depth === "deep" ? "深度 " : "今日 ") + q.used + "/" + q.limit;
        quotaEl.className = "fq-ai-quota" + (q.used >= q.limit ? " is-warn" : "");
        const f = statusData.quota.fast,
          dp = statusData.quota.deep;
        quotaEl.title =
          "快速档今日 " +
          (f ? f.used + "/" + f.limit : "—") +
          " · 深度档今日 " +
          (dp ? dp.used + "/" + dp.limit : "—");
      } else {
        quotaEl.textContent = "就绪";
        quotaEl.className = "fq-ai-quota";
      }
    } else {
      quotaEl.textContent = statusLoading ? "读取中…" : "就绪";
      quotaEl.className = "fq-ai-quota";
    }
    clearBtnEl.disabled = busy || conv.length === 0;
  }

  function renderContextBar() {
    if (!ctxEl) return;
    const raw = detectRawContext();
    const isDetached = detachedSig && detachedSig === raw._sig;
    const row = n("div", null, { class: "fq-ai-ctx-row" });

    if (isDetached) {
      const pill = n("span", null, { class: "fq-ai-ctx-pill is-muted" });
      pill.append(n("span", "本次不附带页面上下文"));
      const restore = n("button", "恢复", {
        type: "button",
        class: "fq-ai-ctx-restore",
      });
      restore.addEventListener("click", () => {
        detachedSig = "";
        renderContextBar();
        renderComposerState();
        if (!conv.length) renderBody();
      });
      row.append(pill, restore);
    } else {
      const pill = n("span", null, {
        class: "fq-ai-ctx-pill" + (raw.object || raw.period ? "" : " is-muted"),
      });
      pill.append(n("span", raw._label));
      const x = n("button", "×", {
        type: "button",
        class: "fq-ai-ctx-clear",
        "aria-label": "解除当前上下文",
        title: "解除后不再随请求发送当前页面与对象",
      });
      x.addEventListener("click", () => {
        detachedSig = raw._sig;
        renderContextBar();
        renderComposerState();
        if (!conv.length) renderBody();
      });
      row.append(pill);
      if (raw.object || raw.period) row.append(x);
    }

    const nodes = [row];
    if (conv.length > 0) {
      const chips = n("div", null, { class: "fq-ai-ctx-chips" });
      const conf = isConfigured();
      for (const act of orderedSummaryActions()) {
        const meta = ACTION_META[act];
        if (!meta) continue;
        const b = n("button", "✦ " + meta.chip, {
          type: "button",
          class: "fq-ai-chip",
        });
        b.disabled = busy || !conf;
        b.addEventListener("click", () => void triggerRun(act));
        chips.append(b);
      }
      if (chips.childNodes.length) nodes.push(chips);
    }
    ctxEl.replaceChildren(...nodes);
  }

  function renderComposerState() {
    if (!inputEl || !sendBtnEl || !chatFollowBtnEl || !depthSelEl) return;
    const conf = isConfigured();
    inputEl.disabled = busy || !conf;
    inputEl.placeholder = conf
      ? "提问业务问题，或粘贴微信聊天记录…"
      : "配置模型密钥后可提问与总结";
    sendBtnEl.disabled = busy || !conf;
    depthSelEl.value = depth;
    depthSelEl.disabled = busy || !conf;

    const ctx = effectiveContext();
    const canChatFollow =
      allowedActions().includes("followup_from_chat") && ctx?.object?.type === "lead" && !!ctx.object.id;
    chatFollowBtnEl.hidden = !canChatFollow;
    chatFollowBtnEl.disabled = busy || !conf || !canChatFollow;
  }

  function renderQueueSection() {
    const sec = n("section", null, { class: "fq-ai-queue", "aria-label": "今天先做" });
    const head = n("div", null, { class: "fq-ai-sec-head" });
    head.append(n("strong", "今天先做"));

    if (!queueData && queueLoading) {
      head.append(n("small", "正在整理待办…"));
      sec.append(head);
      return sec;
    }

    const allItems = Array.isArray(queueData?.items) ? queueData.items : [];
    const hidden = hiddenQueueIds();
    const visible = allItems.filter((it) => it && !hidden.has(it.id));
    const hiddenCount = allItems.filter((it) => it && hidden.has(it.id)).length;

    head.append(
      n(
        "small",
        allItems.length ? "共 " + allItems.length + " 项 · 程序排序不占额度" : "程序排序 · 不占额度",
      ),
    );
    sec.append(head);

    if (visible.length) {
      const ul = n("ul", null, { class: "fq-ai-qlist" });
      for (const it of visible.slice(0, 20)) {
        const li = n("li", null, { class: "fq-ai-qitem" });
        const main = n("div", null, { class: "fq-ai-qmain" });
        const top = n("div", null, { class: "fq-ai-qtop" });
        const tone = it.urgency >= 3 ? "is-bad" : it.urgency === 2 ? "is-warn" : "is-info";
        const stuText =
          Array.isArray(it.student_names) && it.student_names.length
            ? it.student_names.filter((s) => s && !String(it.title || "").includes(s)).join("、")
            : "";
        const qTitle = [it.title || "待处理事项", stuText].filter(Boolean).join(" · ");
        const timeText = it.lesson_start_at ? String(it.lesson_start_at).slice(5, 16).replace("T", " ") : "";
        const qDetail = [timeText, it.detail].filter(Boolean).join(" · ");
        top.append(
          n("span", QUEUE_KIND[it.kind] || "待办", { class: "fq-ai-tag " + tone }),
          n("strong", qTitle),
        );
        main.append(top);
        if (qDetail) main.append(n("span", qDetail, { class: "fq-ai-qdetail" }));

        const acts = n("div", null, { class: "fq-ai-qacts" });
        const goBtn = n("button", "去处理", { type: "button", class: "fq-ai-btn is-primary" });
        goBtn.addEventListener("click", () => void navigateTarget(it.route, it.ref || null));
        const hideBtn = n("button", "今天不看", {
          type: "button",
          class: "fq-ai-btn is-ghost",
          title: "隐藏至北京时间今天结束",
        });
        hideBtn.addEventListener("click", () => hideQueueItem(it.id));
        acts.append(goBtn, hideBtn);
        li.append(main, acts);
        ul.append(li);
      }
      sec.append(ul);
    } else {
      sec.append(
        n(
          "p",
          hiddenCount ? "今天的提醒已全部隐藏，可随时点下方恢复。" : "今天暂无紧迫待办，保持节奏即可。",
          { class: "fq-ai-qempty" },
        ),
      );
    }

    if (hiddenCount > 0) {
      const foot = n("div", null, { class: "fq-ai-qfoot" });
      foot.append(n("span", "已设「今天不看」 " + hiddenCount + " 项"));
      const unhide = n("button", "恢复显示", { type: "button", class: "fq-ai-btn" });
      unhide.addEventListener("click", restoreQueueItems);
      foot.append(unhide);
      sec.append(foot);
    }
    return sec;
  }

  function renderQuickSection() {
    const wrap = n("section", null, { class: "fq-ai-home-actions", "aria-label": "一键总结" });
    const conf = isConfigured();
    const ctx = effectiveContext();
    const head = n("div", null, { class: "fq-ai-sec-head" });
    head.append(
      n("strong", "一键总结与分诊"),
      n("small", conf ? "按你的账号权限只读汇总" : "需配置模型密钥"),
    );
    wrap.append(head);

    if (!conf) {
      const banner = n("div", null, { class: "fq-ai-unconf", role: "status" });
      banner.append(n("span", "主管在 设置 › AI 配置模型后可用；上方「今天先做」照常显示。"));
      if (me?.user?.roles?.includes("supervisor")) {
        const setBtn = n("button", "去设置", { type: "button", class: "fq-ai-btn" });
        setBtn.addEventListener("click", () => void navigateTarget("#settings-institution"));
        banner.append(setBtn);
      }
      wrap.append(banner);
    }

    const grid = n("div", null, { class: "fq-ai-quick" });
    for (const act of orderedSummaryActions()) {
      const meta = ACTION_META[act];
      if (!meta) continue;
      const card = n("button", null, {
        type: "button",
        class: "fq-ai-qcard",
        "data-action": act,
      });
      card.disabled = busy || !conf;
      const isLeadCtx = act === "lead_triage" && ctx?.object?.type === "lead";
      card.append(
        n("strong", isLeadCtx ? "梳理当前线索" : meta.title),
        n("small", act === "lead_triage" ? (isLeadCtx ? meta.descLead : meta.descAll) : meta.desc),
      );
      if (meta.variants && conf) {
        const subRow = n("div", null, { class: "fq-ai-card-acts" });
        for (const [vLabel, vParams] of meta.variants) {
          const pill = n("span", vLabel, { class: "fq-ai-tag is-info", "data-variant": vParams.range });
          pill.addEventListener("click", (e) => {
            e.stopPropagation();
            if (!card.disabled) void triggerRun(act, vParams);
          });
          subRow.append(pill);
        }
        card.append(subRow);
      }
      card.addEventListener("click", () => void triggerRun(act));
      grid.append(card);
    }
    wrap.append(grid);
    return wrap;
  }

  function renderCardNode(msg, card) {
    const state = card._state || "pending";
    const isDone = state === "adopted" || state === "saved" || state === "copied";
    const isDismissed = state === "dismissed";
    const box = n("div", null, {
      class: "fq-ai-card" + (isDone ? " is-done" : "") + (isDismissed ? " is-dismissed" : ""),
      "data-card-kind": card.kind || "open",
    });

    const head = n("div", null, { class: "fq-ai-card-head" });
    const kindBadge =
      card.kind === "prefill"
        ? ["预填表单", "is-info"]
        : card.kind === "copy"
          ? ["话术草稿", "is-warn"]
          : ["页面跳转", "is-muted"];
    head.append(n("span", kindBadge[0], { class: "fq-ai-tag " + kindBadge[1] }));
    if (state === "saved") head.append(n("span", "已保存回访", { class: "fq-ai-tag is-ok" }));
    else if (state === "adopted") head.append(n("span", "已打开表单", { class: "fq-ai-tag is-ok" }));
    else if (state === "copied") head.append(n("span", "已复制", { class: "fq-ai-tag is-ok" }));
    else if (state === "dismissed") head.append(n("span", "已忽略", { class: "fq-ai-tag is-muted" }));
    box.append(head);

    if (card.title) box.append(n("div", card.title, { class: "fq-ai-card-title" }));
    if (card.body) box.append(n("p", card.body, { class: "fq-ai-card-body" }));

    let copyTa = null;
    if (card.kind === "prefill" && card.fields && !isDismissed) {
      const fBox = n("div", null, { class: "fq-ai-card-fields" });
      const f = card.fields;
      if (f.channel) {
        const kv = n("div", null, { class: "fq-ai-kv" });
        kv.append(n("span", "沟通方式"), n("div", CHANNEL_LABEL[f.channel] || f.channel));
        fBox.append(kv);
      }
      if (f.content) {
        const kv = n("div", null, { class: "fq-ai-kv" });
        kv.append(n("span", "沟通摘要"), n("div", f.content));
        fBox.append(kv);
      }
      if (f.next_followup) {
        const kv = n("div", null, { class: "fq-ai-kv" });
        kv.append(n("span", "下次回访"), n("div", f.next_followup));
        fBox.append(kv);
      }
      if (fBox.childNodes.length) box.append(fBox);
    } else if (card.kind === "copy" && card.text && !isDismissed) {
      copyTa = n("textarea", null, {
        class: "fq-ai-copybox",
        rows: String(Math.min(8, Math.max(3, String(card.text).split("\n").length))),
        "aria-label": card.title || "话术草稿",
      });
      copyTa.value = String(card.text);
      box.append(copyTa);
    }

    if (!isDismissed) {
      const acts = n("div", null, { class: "fq-ai-card-acts" });
      if (card.kind === "prefill") {
        const adoptBtn = n(
          "button",
          state === "saved" ? "再次查看线索" : state === "adopted" ? "重新打开并预填" : "采纳",
          { type: "button", class: "fq-ai-btn is-primary" },
        );
        adoptBtn.addEventListener("click", () => void adoptCard(msg, card));
        acts.append(adoptBtn);
      } else if (card.kind === "open") {
        const openBtn = n("button", "去处理", { type: "button", class: "fq-ai-btn is-primary" });
        openBtn.addEventListener("click", () => void adoptCard(msg, card));
        acts.append(openBtn);
      } else if (card.kind === "copy") {
        const cpBtn = n("button", "复制草稿", { type: "button", class: "fq-ai-btn is-primary" });
        cpBtn.addEventListener("click", () => void copyCardText(msg, card, copyTa ? copyTa.value : card.text));
        acts.append(cpBtn);
      }
      if (state === "pending") {
        const igBtn = n("button", "忽略", { type: "button", class: "fq-ai-btn is-ghost" });
        igBtn.addEventListener("click", () => dismissCard(msg, card));
        acts.append(igBtn);
      }
      box.append(acts);
    }
    return box;
  }

  function renderMessageNode(msg) {
    if (msg.role === "user") {
      const wrap = n("div", null, { class: "fq-ai-msg is-user" });
      wrap.append(n("div", msg.content || "", { class: "fq-ai-bubble" }));
      return wrap;
    }
    if (msg.role === "error") {
      const wrap = n("div", null, { class: "fq-ai-msg is-error", role: "alert" });
      wrap.append(n("div", msg.content || "请求失败", { class: "fq-ai-bubble" }));
      return wrap;
    }

    const wrap = n("div", null, { class: "fq-ai-msg is-bot" });
    if (msg.statusText) {
      const st = n("div", null, { class: "fq-ai-status" });
      const dots = n("span", null, { class: "fq-ai-dots", "aria-hidden": "true" });
      dots.append(n("i"), n("i"), n("i"));
      st.append(dots, n("span", msg.statusText));
      wrap.append(st);
    }
    if (msg.content) {
      const bubble = n("div", null, { class: "fq-ai-bubble" });
      bubble.append(renderMarkdown(msg.content, msg.refs || [], (ref) => void navigateTarget(ref.route, ref)));
      wrap.append(bubble);
    }
    if (Array.isArray(msg.refs) && msg.refs.length) {
      const refsBar = n("div", null, { class: "fq-ai-refs", "aria-label": "关联对象" });
      for (const r of msg.refs) {
        if (!r?.label) continue;
        const prefix =
          r.type === "student"
            ? "学员 · "
            : r.type === "lead"
              ? "线索 · "
              : r.type === "teacher"
                ? "老师 · "
                : r.type === "employee"
                  ? "员工 · "
                  : "";
        const rb = n("button", prefix + r.label + " →", {
          type: "button",
          class: "fq-ai-refbtn",
        });
        rb.addEventListener("click", () => void navigateTarget(r.route, r));
        refsBar.append(rb);
      }
      if (refsBar.childNodes.length) wrap.append(refsBar);
    }
    if (Array.isArray(msg.cards) && msg.cards.length) {
      const cardsBox = n("div", null, { class: "fq-ai-cards" });
      for (const c of msg.cards) cardsBox.append(renderCardNode(msg, c));
      wrap.append(cardsBox);
    }
    return wrap;
  }

  function renderBody() {
    if (!bodyEl) return;
    if (!conv.length) {
      const home = n("div", null, { class: "fq-ai-home" });
      home.append(renderQueueSection(), renderQuickSection());
      bodyEl.replaceChildren(home);
      return;
    }
    const items = conv.map((m) => renderMessageNode(m));
    bodyEl.replaceChildren(...items);
  }

  function scrollBottom() {
    if (!bodyEl) return;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
      });
    }
  }

  // ---------- 开关与生命周期 ----------
  function setOpen(next) {
    if (!hostEl || !panelEl || serverDenied) return;
    isOpen = !!next;
    panelEl.hidden = !isOpen;
    hostEl.classList.toggle("is-open", isOpen);
    topBtnEl?.setAttribute("aria-expanded", String(isOpen));
    saveUi();
    if (isOpen) {
      renderHeader();
      renderContextBar();
      renderComposerState();
      renderBody();
      void fetchStatus();
      void fetchQueue();
      if (!mqPhone()) inputEl?.focus?.();
    }
  }

  function clearConversation() {
    if (busy) return;
    conv = [];
    saveConv();
    renderHeader();
    renderContextBar();
    renderBody();
    void fetchQueue();
  }

  function teardown() {
    if (abortCtrl) abortCtrl.abort();
    topBtnEl?.remove?.();
    hostEl?.remove?.();
    topBtnEl = null;
    hostEl = null;
    panelEl = null;
  }

  function mountAssistant() {
    teardown();
    if (!canUseClient() || serverDenied) return;
    const frame = document.querySelector?.(".v-frame");
    if (!frame) return;

    const uiSaved = loadUserSession();

    const toolsBar = document.querySelector?.(".v-head .v-head-tools");
    if (toolsBar) {
      topBtnEl = n("button", null, {
        type: "button",
        class: "fq-ai-topbtn",
        "aria-label": "枫琴助手",
        "aria-expanded": String(isOpen),
        title: "枫琴助手",
      });
      topBtnEl.append(ICONS.spark());
      topBtnEl.addEventListener("click", () => setOpen(!isOpen));
      const searchToggle = toolsBar.querySelector?.(".v-search-toggle");
      if (searchToggle && searchToggle.nextSibling) {
        toolsBar.insertBefore(topBtnEl, searchToggle.nextSibling);
      } else {
        toolsBar.prepend(topBtnEl);
      }
    }

    hostEl = n("div", null, { class: "fq-ai" + (isOpen ? " is-open" : "") });
    const fab = n("button", null, {
      type: "button",
      class: "fq-ai-fab",
      "aria-label": "打开枫琴助手",
      title: "枫琴助手（Ctrl/⌘ + J）",
    });
    fab.append(ICONS.spark(), n("span", "助手"));
    fab.addEventListener("click", () => setOpen(true));

    panelEl = n("aside", null, {
      class: "fq-ai-panel",
      "aria-label": "枫琴助手",
      ...(isOpen ? {} : { hidden: "" }),
    });

    const head = n("header", null, { class: "fq-ai-head" });
    const mark = n("span", null, { class: "fq-ai-mark", "aria-hidden": "true" });
    mark.append(ICONS.spark());
    const titleBox = n("div", null, { class: "fq-ai-title" });
    titleBox.append(n("strong", "枫琴助手"), n("span", "只提建议 · 保存需你确认", { class: "fq-ai-sub" }));
    quotaEl = n("span", "就绪", { class: "fq-ai-quota" });
    clearBtnEl = n("button", null, {
      type: "button",
      class: "fq-ai-iconbtn",
      "aria-label": "清空对话",
      title: "清空对话",
    });
    clearBtnEl.append(ICONS.reset());
    clearBtnEl.addEventListener("click", clearConversation);
    const closeBtn = n("button", null, {
      type: "button",
      class: "fq-ai-iconbtn",
      "aria-label": "关闭助手",
      title: "关闭（Esc）",
    });
    closeBtn.append(ICONS.close());
    closeBtn.addEventListener("click", () => setOpen(false));
    head.append(mark, titleBox, quotaEl, clearBtnEl, closeBtn);

    ctxEl = n("div", null, { class: "fq-ai-ctx" });
    bodyEl = n("div", null, { class: "fq-ai-body", "aria-live": "polite" });

    const composer = n("div", null, { class: "fq-ai-composer" });
    const form = n("form", null, { class: "fq-ai-form" });
    inputEl = n("textarea", null, {
      class: "fq-ai-input",
      rows: "1",
      maxlength: "4000",
      placeholder: "提问业务问题，或粘贴微信聊天记录…",
      "aria-label": "输入问题或粘贴聊天记录",
    });
    if (uiSaved?.draft) {
      inputEl.value = String(uiSaved.draft).slice(0, 4000);
      inputEl.rows = Math.min(5, Math.max(1, inputEl.value.split("\n").length));
    }
    inputEl.addEventListener("input", () => {
      inputEl.rows = Math.min(5, Math.max(1, inputEl.value.split("\n").length));
      saveUi();
    });
    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void triggerChat(inputEl.value);
      }
    });

    chatFollowBtnEl = n("button", "整理成回访", {
      type: "button",
      class: "fq-ai-btn",
      title: "将输入框中的聊天记录整理为当前线索的回访卡片",
      hidden: "",
    });
    chatFollowBtnEl.addEventListener("click", () => void triggerFollowupFromChat());

    sendBtnEl = n("button", null, {
      type: "submit",
      class: "fq-ai-send",
      "aria-label": "发送",
    });
    sendBtnEl.append(ICONS.send(), n("span", "发送"));
    form.append(inputEl, chatFollowBtnEl, sendBtnEl);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void triggerChat(inputEl.value);
    });
    composer.append(form);

    const foot = n("div", null, { class: "fq-ai-foot" });
    const depthWrap = n("label", null, { class: "fq-ai-depth", title: "深度档用于复杂经营分析，占用深度额度" });
    depthWrap.append(n("span", "档位"));
    depthSelEl = n("select", null, { "aria-label": "模型档位" });
    depthSelEl.append(n("option", "快速", { value: "fast" }), n("option", "深度", { value: "deep" }));
    depthSelEl.value = depth;
    depthSelEl.addEventListener("change", () => {
      depth = depthSelEl.value === "deep" ? "deep" : "fast";
      saveUi();
      renderHeader();
    });
    depthWrap.append(depthSelEl);
    foot.append(
      depthWrap,
      n(
        "span",
        "发送给 AI 前会把已知的姓名换成代号，手机号、邮箱不会发送；库外称呼或昵称会原样发送。",
        { class: "fq-ai-priv" },
      ),
    );

    panelEl.append(head, ctxEl, bodyEl, composer, foot);
    hostEl.append(fab, panelEl);
    document.body.append(hostEl);

    renderHeader();
    renderContextBar();
    renderComposerState();
    renderBody();
    if (isOpen) {
      void fetchStatus();
      void fetchQueue();
    }
  }

  // ---------- 全局快捷键与页面变化同步 ----------
  let syncRaf = 0;
  function scheduleSync() {
    if (!isOpen || !hostEl || syncRaf) return;
    const run = () => {
      syncRaf = 0;
      if (!isOpen || !hostEl) return;
      renderContextBar();
      renderComposerState();
      if (!conv.length) renderBody();
    };
    if (typeof requestAnimationFrame === "function") syncRaf = requestAnimationFrame(run);
    else run();
  }

  document.addEventListener?.("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === "j") {
      if (!hostEl || serverDenied || !canUseClient()) return;
      if (document.querySelector?.("dialog.ui-overlay[open]")) return;
      e.preventDefault();
      setOpen(!isOpen);
      return;
    }
    if (e.key === "Escape" && isOpen && hostEl) {
      if (document.querySelector?.("dialog.ui-overlay[open], [popover]:popover-open")) return;
      e.preventDefault();
      setOpen(false);
    }
  });

  globalThis.addEventListener?.("hashchange", scheduleSync);
  document.addEventListener?.("click", () => {
    if (isOpen) setTimeout(scheduleSync, 60);
  });

  if (typeof shell === "function") {
    const prevShell = shell;
    shell = () => {
      prevShell();
      mountAssistant();
    };
  }
  if (typeof offlineClear === "function") {
    const prevOfflineClear = offlineClear;
    offlineClear = () => {
      clearUserSession();
      return prevOfflineClear();
    };
  }
  if (typeof me !== "undefined" && me?.user && document.querySelector?.(".v-frame")) {
    mountAssistant();
  }

  globalThis.FQAssistant = {
    mount: mountAssistant,
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!isOpen),
    isOpen: () => isOpen,
    canUseClient,
    detectContext: effectiveContext,
    renderMarkdown,
    parseSSEBuffer,
    clearSession: clearUserSession,
  };
})();
