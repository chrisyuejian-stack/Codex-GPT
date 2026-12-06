import { repo } from "./repo.js";
import { body, json, fail, randomId, now, sha, HttpError } from "./core.js";
import { can } from "./permissions.js";
import { encrypt, decrypt } from "./crypto.js";
import { aiDate } from "./ai.js";
import { aiTimeoutMs, aiMaxTokens, aiFailureReason } from "./ai-policy.js";
import { AssistantAliases } from "./assistant-alias.js";
import {
  AssistantReadIO,
  assistantTools,
  toolAllowed,
  buildAliasIndex,
  callTool,
  validMonth,
  takeToolData,
} from "./assistant-tools.js";
import {
  assistantProtocol,
  assistantActions,
  assistantForms,
  runAction,
  closeMarkdown,
} from "./assistant-actions.js";
import { assistantQueue } from "./assistant-queue.js";
import { filterAssistantOutput } from "./assistant-output.js";
import { assistantProvider } from "./assistant-provider.js";
export const assistantPath = (p) =>
  /^\/api\/assistant\/(?:status|queue|run|chat|feedback)$/.test(p);
const bad = () => fail(400, "助手请求参数不正确", "assistant_bad_request");
async function assistantBody(req) {
  try {
    return await body(req);
  } catch (e) {
    if (e instanceof HttpError && [400, 422].includes(e.status)) bad();
    throw e;
  }
}
const object = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const canonical = (v, depth = 0) => {
  if (depth > 30) bad();
  return Array.isArray(v)
    ? v.map((x) => canonical(x, depth + 1))
    : object(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical(v[k], depth + 1)]),
        )
      : v;
};
const uuid = (req) => {
  const key = req.headers.get("Idempotency-Key");
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key ?? "")) bad();
  return key;
};
const authKey = (u, p) =>
  JSON.stringify(
    canonical({ roles: u.roles, modules: p.modules, rights: p.rights }),
  );
function allowed(user, policy) {
  if (
    !user.roles.some((r) =>
      ["supervisor", "academic", "consultant", "finance"].includes(r),
    ) ||
    !can(user, policy, "ai", "use")
  )
    fail(403, "没有枫琴助手权限", "assistant_forbidden");
}
async function quota(r, config, date = aiDate(now())) {
  const data = await r.aiUsage(date, false),
    by = Object.fromEntries(data.daily.map((d) => [d.tier, d.used]));
  return Object.fromEntries(
    ["fast", "deep"].map((t) => [
      t,
      { used: by[t] ?? 0, limit: config[t + "_limit"] },
    ]),
  );
}
function validateInput(d, action) {
  if (!object(d) || !["fast", "deep"].includes(d.depth ?? "fast")) bad();
  if (d.context !== undefined) {
    if (!object(d.context)) bad();
    if (
      d.context.route !== undefined &&
      (typeof d.context.route !== "string" || d.context.route.length > 200)
    )
      bad();
    if (
      d.context.period !== undefined &&
      (!object(d.context.period) || !validMonth(d.context.period.month))
    )
      bad();
    if (
      d.context.object !== undefined &&
      (!object(d.context.object) ||
        !["student", "lead", "teacher"].includes(d.context.object.type) ||
        typeof d.context.object.id !== "string" ||
        d.context.object.id.length > 100)
    )
      bad();
  }
  if (action === "chat") {
    if (!Array.isArray(d.messages) || d.messages.length > 16) bad();
    const messages = d.messages.filter(
      (m) => object(m) && ["user", "assistant"].includes(m.role),
    );
    if (
      !messages.length ||
      messages.at(-1).role !== "user" ||
      messages.some(
        (m) =>
          typeof m.content !== "string" ||
          !m.content.trim() ||
          m.content.length > 4000,
      )
    )
      bad();
    return {
      ...d,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    };
  }
  const p = d.params ?? {};
  if (!object(p)) bad();
  const keys = {
    my_brief: ["range"],
    business_brief: ["range", "month"],
    month_close_check: ["month"],
    lead_triage: ["lead_id"],
    followup_from_chat: ["lead_id", "text"],
  }[action];
  if (!keys || Object.keys(p).some((key) => !keys.includes(key))) bad();
  if (p.month !== undefined && !validMonth(p.month)) bad();
  if (
    ["my_brief", "business_brief"].includes(action) &&
    p.range !== undefined &&
    ![
      "day",
      "week",
      ...(action === "business_brief" ? ["month"] : []),
    ].includes(p.range)
  )
    bad();
  if (
    p.lead_id !== undefined &&
    (typeof p.lead_id !== "string" || !p.lead_id || p.lead_id.length > 100)
  )
    bad();
  if (
    action === "followup_from_chat" &&
    (!p.lead_id ||
      typeof p.text !== "string" ||
      !p.text.trim() ||
      p.text.length > 4000)
  )
    bad();
  return { ...d, params: p };
}
async function feedback(d, key, r, user) {
  if (
    !object(d) ||
    typeof d.request_id !== "string" ||
    d.request_id.length > 100 ||
    typeof d.card_id !== "string" ||
    d.card_id.length > 64 ||
    !["open", "copy", "prefill"].includes(d.card_kind) ||
    !["adopted", "dismissed", "saved", "copied"].includes(d.action) ||
    (d.target !== undefined &&
      (!object(d.target) ||
        typeof d.target.type !== "string" ||
        typeof d.target.id !== "string"))
  )
    bad();
  const usage = await r.assistantFeedbackUsage(d.request_id, user.id);
  if (!usage) fail(404, "不存在", "not_found");
  const cards = JSON.parse(usage.assistant_cards),
    card = cards.find(
      (c) =>
        c.id === d.card_id &&
        c.kind === d.card_kind &&
        JSON.stringify(c.target ?? null) === JSON.stringify(d.target ?? null),
    );
  if (!card) fail(404, "不存在", "not_found");
  if (
    (d.action === "saved" && d.card_kind !== "prefill") ||
    (d.action === "copied" && d.card_kind !== "copy") ||
    (d.action === "adopted" && d.card_kind === "copy")
  )
    bad();
  const row = {
    id: "asf_" + (await sha(user.id + ":" + key)),
    user_id: user.id,
    request_id: d.request_id,
    card_id: d.card_id,
    card_kind: d.card_kind,
    action: d.action,
    target_type: d.target?.type ?? null,
    target_id: d.target?.id ?? null,
    created_at: now(),
  };
  const same = (old) =>
    [
      "user_id",
      "request_id",
      "card_id",
      "card_kind",
      "action",
      "target_type",
      "target_id",
    ].every((k) => old[k] === row[k]);
  const old = await r.assistantFeedbackGet(row.id);
  if (old && !same(old)) bad();
  const hash = await sha(JSON.stringify(canonical(d))),
    previous = await r.aiRequest(user.id, key);
  if (
    previous &&
    (previous.path !== "/api/assistant/feedback" ||
      previous.request_hash !== hash)
  )
    bad();
  await r.assistantFeedbackInsert(row, key, hash);
  const latest = await r.assistantFeedbackGet(row.id);
  if (latest && !same(latest)) bad();
  return json({ ok: true });
}
const sse = (start) => {
  const encoder = new TextEncoder();
  let closed = false,
    cancel = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const emit = (event, data) => {
        if (!closed)
          controller.enqueue(
            encoder.encode(
              "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n",
            ),
          );
      };
      const close = () => {
        if (!closed) {
          closed = true;
          controller.close();
        }
      };
      cancel = start(emit, close);
    },
    cancel() {
      closed = true;
      cancel?.();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
};
const receiptContext = (tenant, user, id) =>
  tenant + ":assistant:" + user + ":" + id;
async function replay(record, env, tenant) {
  const receipt = JSON.parse(record.receipt_json),
    response = record.response ? JSON.parse(record.response) : receipt;
  const cipher = response.assistant_ciphertext ?? receipt.assistant_ciphertext;
  if (!cipher)
    fail(409, "幂等结果已过期，请换一个请求编号", "assistant_bad_request");
  const result = JSON.parse(
      await decrypt(
        env,
        cipher,
        receiptContext(tenant, record.user_id, record.id),
      ),
    ),
    usage = receipt.usage;
  const q = structuredClone(usage.quota);
  if (!usage.quota_date || usage.quota_date === usage.date)
    q[usage.tier].used = usage.used_today;
  return { result, done: { request_id: record.id, quota: q } };
}
function emitResult(emit, value) {
  emit("answer", { markdown: value.result.markdown });
  emit("cards", { cards: value.result.cards });
  emit("refs", { refs: value.result.refs });
  emit("done", value.done);
}
async function contextFor(input, c) {
  const base = input.context
    ? {
        ...(input.context.route
          ? { route: c.aliases.text(input.context.route) }
          : {}),
        ...(input.context.period ? { period: input.context.period } : {}),
      }
    : null;
  const target = input.context?.object;
  if (!target) return base;
  let result;
  if (target.type === "student")
    result = await callTool(
      "get_student",
      { id: target.id, sections: ["attendance"] },
      c,
    );
  else if (target.type === "lead")
    result = await callTool("get_lead", { id: target.id }, c);
  else {
    const e = c.aliases.entry(target.id, "teacher");
    if (!e) return base;
    const row = await c.io.read("data/teachers/" + encodeURIComponent(e.id));
    if (!row) return base;
    result = takeToolData(
      {
        record: {
          id: row.record.id,
          name: row.record.name,
          subjects: row.record.subjects,
          campuses: row.record.campuses,
        },
      },
      c,
    );
  }
  if (result.error) return base;
  return {
    ...base,
    object: {
      type: target.type,
      id: c.aliases.entry(target.id, target.type)?.code,
    },
    data: result,
  };
}
async function generate(
  input,
  action,
  c,
  env,
  config,
  tier,
  controller,
  deadline,
  metrics,
) {
  await buildAliasIndex(c);
  if (controller.signal.aborted) throw Error("AI_DEADLINE");
  if (action !== "chat" && input.params?.lead_id)
    c.requiredTarget = c.aliases.id(input.params.lead_id, "lead") ?? "@missing";
  const context = await contextFor(input, c),
    system =
      assistantProtocol +
      "\n今天是北京时间 " +
      aiDate(now()) +
      "。可用预填表单：" +
      assistantForms(c.user, c.policy).join(",");
  let messages = [{ role: "system", content: system }];
  if (action === "chat") {
    if (context)
      messages.push({ role: "user", content: JSON.stringify({ context }) });
    messages.push(
      ...input.messages.map((m) => ({
        role: m.role,
        content: c.aliases.userText(m.content),
      })),
    );
  } else {
    const data = await runAction(action, input.params, c);
    messages.push({
      role: "user",
      content: JSON.stringify(c.aliases.scrub({ ...data, context })),
    });
  }
  const tools =
    action === "chat"
      ? assistantTools
          .filter((t) => toolAllowed(t, c.user, c.policy))
          .map((t) => ({
            type: "function",
            function: {
              name: t.name,
              description: t.description,
              parameters: t.parameters,
            },
          }))
      : [];
  let total = 0;
  for (let round = 0; round <= 6; round++) {
    if (controller.signal.aborted || now() >= deadline)
      throw Error("AI_DEADLINE");
    const response = await assistantProvider(env, {
      model: config[tier + "_model"],
      tier,
      messages: structuredClone(messages),
      tools,
      max_tokens: aiMaxTokens("assistant", action, tier),
      deadline_at: deadline,
      signal: controller.signal,
    });
    for (const k of ["prompt_tokens", "completion_tokens"])
      if (
        Number.isSafeInteger(response?.tokens?.[k]) &&
        response.tokens[k] >= 0 &&
        response.tokens[k] <= 1e9
      )
        metrics[k] += response.tokens[k];
    const calls = response?.tool_calls ?? [];
    if (!Array.isArray(calls)) throw Error("model_protocol");
    if (calls.length) {
      if (action !== "chat" || total + calls.length > 6 || round === 6)
        throw Error("model_protocol");
      total += calls.length;
      const validated = calls.map((call) => {
        if (
          typeof call.id !== "string" ||
          call.id.length > 100 ||
          typeof call.function?.name !== "string" ||
          !/^[a-z][a-z0-9_]{0,63}$/.test(call.function.name) ||
          typeof call.function.arguments !== "string" ||
          call.function.arguments.length > 8192
        )
          throw Error("model_protocol");
        let args;
        try {
          args = JSON.parse(call.function.arguments);
        } catch {
          args = null;
        }
        return { call, args };
      });
      if (new Set(validated.map((v) => v.call.id)).size !== validated.length)
        throw Error("model_protocol");
      messages.push({
        role: "assistant",
        content: null,
        ...(typeof response.reasoning_content === "string"
          ? { reasoning_content: c.aliases.text(response.reasoning_content) }
          : {}),
        tool_calls: validated.map(({ call, args }) => ({
          id: call.id,
          type: "function",
          function: {
            name: call.function.name,
            arguments: JSON.stringify(c.aliases.scrub(args)),
          },
        })),
      });
      for (const { call, args } of validated) {
        if (controller.signal.aborted) throw Error("AI_DEADLINE");
        const data = await callTool(call.function.name, args, c);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(data),
        });
      }
      continue;
    }
    const result = filterAssistantOutput(response?.content, c);
    if (!result.markdown && !result.cards.length) throw Error("model_protocol");
    if (action === "followup_from_chat") {
      result.cards = result.cards
        .filter(
          (card) =>
            card.kind === "prefill" && card.target.id === c.requiredTarget,
        )
        .slice(0, 1);
      if (!result.cards.length) throw Error("model_protocol");
    }
    if (action === "month_close_check")
      result.markdown = closeMarkdown(c.facts);
    return result;
  }
  throw Error("model_protocol");
}
export async function assistantApi(
  req,
  env,
  resolved,
  user,
  policy,
  url,
  dispatch,
) {
  const path = resolved.relative;
  if (!assistantPath(path)) return;
  allowed(user, policy);
  const r = repo(env, resolved.tenant.id),
    actionName = path.split("/").at(-1),
    io = new AssistantReadIO(req, dispatch);
  if (req.method === "GET" && actionName === "queue")
    return json(await assistantQueue(io, user, policy));
  if (req.method === "POST" && actionName === "feedback")
    return feedback(await assistantBody(req), uuid(req), r, user);
  const config = await r.aiConfig();
  if (req.method === "GET" && actionName === "status")
    return json({
      enabled: true,
      configured:
        (!!env.DEEPSEEK_API_KEY || typeof env.AI_PROVIDER === "function") &&
        !!config.fast_model &&
        !!config.deep_model,
      model: { fast: config.fast_model, deep: config.deep_model },
      quota: await quota(r, config),
      actions: assistantActions(user, policy),
      forms: assistantForms(user, policy),
    });
  if (
    req.method !== "POST" ||
    !["run", "chat", "feedback"].includes(actionName)
  )
    fail(405, "请求方法不支持", "assistant_bad_request");
  const key = uuid(req),
    raw = await assistantBody(req);
  if (actionName === "feedback") return feedback(raw, key, r, user);
  if (actionName === "run" && typeof raw.action !== "string") bad();
  const action = actionName === "chat" ? "chat" : raw.action;
  if (actionName === "run" && !assistantActions(user, policy).includes(action))
    fail(403, "无此助手动作权限", "assistant_action_forbidden");
  const input = validateInput(raw, action),
    tier = input.depth ?? "fast",
    signature = authKey(user, policy),
    hash = await sha(
      JSON.stringify(canonical({ input, authorization: signature })),
    ),
    old = await r.aiRequest(user.id, key);
  if (old && (old.request_hash !== hash || old.path !== path)) bad();
  if (old?.status === "done") {
    const value = await replay(old, env, resolved.tenant.id);
    return sse((emit, close) => {
      emitResult(emit, value);
      close();
      return () => {};
    });
  }
  if (old?.status === "pending" && old.deadline_at > now())
    fail(409, "请求仍在处理中", "in_progress");
  if (
    !config[tier + "_model"] ||
    (!env.DEEPSEEK_API_KEY && typeof env.AI_PROVIDER !== "function")
  )
    fail(503, "请主管配置AI模型密钥", "ai_not_configured");
  const at = now(),
    date = aiDate(at),
    limit = config[tier + "_limit"],
    deadline = at + aiTimeoutMs("assistant", action, tier),
    record = {
      id: old?.id ?? randomId("air"),
      user_id: user.id,
      idem_key: key,
      request_hash: hash,
      path,
      hold_id: randomId("hold"),
      date,
      tier,
      deadline_at: deadline,
      hold_expires_at: Math.max(deadline, at + 120000),
    };
  const metrics = {
    tool: "assistant",
    action,
    model: config[tier + "_model"],
    input_hash: await sha(JSON.stringify(canonical(input))),
    tools: [],
    cards: [],
    prompt_tokens: 0,
    completion_tokens: 0,
    duration_ms: 0,
  };
  const acquired = await r.aiAcquire(record, old, limit, at);
  if (!acquired.ok) {
    if (
      acquired.latest &&
      (acquired.latest.path !== path || acquired.latest.request_hash !== hash)
    )
      bad();
    if (acquired.latest?.status === "done") {
      const value = await replay(acquired.latest, env, resolved.tenant.id);
      return sse((emit, close) => {
        emitResult(emit, value);
        close();
        return () => {};
      });
    }
    if (
      acquired.latest?.status === "pending" &&
      acquired.latest.deadline_at > now()
    )
      fail(409, "请求仍在处理中", "in_progress");
    await r.aiRejected(record, metrics, now());
    fail(429, "今日额度或并发请求已达上限", "ai_quota_exceeded");
  }
  return sse((emit, close) => {
    const controller = new AbortController();
    let timer, abortReject;
    const heartbeat = setInterval(
      () => emit("status", { text: "正在整理，请稍候…" }),
      10000,
    );
    const abortPromise = new Promise((_, reject) => {
      abortReject = reject;
    });
    const abort = () => {
      controller.abort();
      abortReject(Error("AI_DEADLINE"));
    };
    timer = setTimeout(abort, Math.max(1, deadline - now()));
    req.signal.addEventListener("abort", abort, { once: true });
    if (req.signal.aborted) abort();
    const c = {
      r,
      user,
      policy,
      aliases: new AssistantAliases(),
      io,
      called: metrics.tools,
      status: (text) => emit("status", { text }),
      bytes: 0,
      month: input.context?.period?.month,
    };
    void (async () => {
      try {
        const result = await Promise.race([
          generate(
            input,
            action,
            c,
            env,
            config,
            tier,
            controller,
            deadline,
            metrics,
          ),
          abortPromise,
        ]);
        if (controller.signal.aborted || now() >= deadline)
          throw Error("AI_DEADLINE");
        const live = repo({ ...env }, resolved.tenant.id),
          current = await live.user(user.id),
          livePolicy = await live.policy();
        if (
          !current ||
          !current.active ||
          current.deleted_at ||
          authKey(
            { ...current, roles: JSON.parse(current.roles) },
            livePolicy,
          ) !== signature
        )
          fail(403, "权限已变化", "assistant_forbidden");
        const quotaDate = aiDate(now()),
          q = await quota(r, config, quotaDate),
          cipher = await encrypt(
            env,
            JSON.stringify(result),
            receiptContext(resolved.tenant.id, user.id, record.id),
          );
        metrics.cards = result.cards.map((card) => ({
          id: card.id,
          kind: card.kind,
          ...(card.target ? { target: card.target } : {}),
        }));
        metrics.duration_ms = Math.max(0, now() - at);
        if (controller.signal.aborted || now() >= deadline)
          throw Error("AI_DEADLINE");
        const finished = await r.aiFinish(
          record,
          {
            assistant_ciphertext: cipher,
            warnings: [],
            usage: { tier, limit, quota: q, date, quota_date: quotaDate },
          },
          [],
          metrics,
          limit,
          now(),
        );
        if (finished.lost || finished.blocked) throw Error("model_settlement");
        emitResult(
          emit,
          await replay(await r.aiRequestId(record.id), env, resolved.tenant.id),
        );
      } catch (e) {
        metrics.duration_ms = Math.max(0, now() - at);
        metrics.failure_reason = aiFailureReason(e);
        await r.aiFailure(record, metrics, now());
        emit("error", {
          code:
            metrics.failure_reason === "timeout"
              ? "model_timeout"
              : e?.message?.startsWith("tool_")
                ? "tool_error"
                : "model_error",
          message: "助手暂时无法完成，本次不计次数，请稍后重试",
        });
      } finally {
        clearTimeout(timer);
        clearInterval(heartbeat);
        req.signal.removeEventListener("abort", abort);
        controller.abort();
        close();
      }
    })().catch(() => {
      emit("error", {
        code: "model_error",
        message: "助手暂时不可用，本次未扣次数",
      });
      clearTimeout(timer);
      clearInterval(heartbeat);
      close();
    });
    return abort;
  });
}
