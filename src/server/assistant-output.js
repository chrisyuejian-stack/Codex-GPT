import { validDay } from "./assistant-tools.js";
import { assistantForms } from "./assistant-actions.js";
import { now } from "./core.js";
export function filterAssistantOutput(content, c) {
  if (typeof content !== "string" || content.length > 100000)
    throw Error("model_protocol");
  let proposed = [];
  let markdown = content.replace(
    /```(?:cards|json)\s*([\s\S]*?)```/gi,
    (_, block) => {
      try {
        const obj = JSON.parse(block);
        if (Array.isArray(obj)) proposed.push(...obj);
        else if (Array.isArray(obj.cards)) proposed.push(...obj.cards);
      } catch {}
      return "";
    },
  );
  const refs = new Map(),
    restore = (s) => c.aliases.text(s, true, activeRefs),
    cards = [],
    ids = new Set(),
    today = new Date(now() + 28800000).toISOString().slice(0, 10);
  let activeRefs = refs;
  const forms = assistantForms(c.user, c.policy);
  for (const input of proposed.slice(0, 20)) {
    if (cards.length === 5) break;
    if (
      !input ||
      typeof input !== "object" ||
      !["open", "prefill", "copy"].includes(input.kind) ||
      typeof input.id !== "string" ||
      !/^card_[a-zA-Z0-9_-]{1,60}$/.test(input.id) ||
      ids.has(input.id) ||
      typeof input.title !== "string" ||
      input.title.length > 200
    )
      continue;
    let entry = null,
      target;
    if (input.target) {
      entry = c.aliases.entry(input.target.id, input.target.type);
      if (!entry || !c.aliases.seen.has(entry.code) || entry.id.startsWith("@"))
        continue;
      target = { type: entry.type, id: entry.id };
    }
    const cardRefs = new Map();
    activeRefs = cardRefs;
    const card = {
      id: input.id,
      kind: input.kind,
      title: restore(input.title),
      body:
        typeof input.body === "string"
          ? restore(input.body.slice(0, 2000))
          : "",
    };
    if (input.kind === "prefill") {
      const f = input.fields;
      if (
        !forms.includes(input.form) ||
        target?.type !== "lead" ||
        (c.requiredTarget && target.id !== c.requiredTarget) ||
        !f ||
        typeof f !== "object" ||
        !["phone", "wechat", "visit", "other"].includes(f.channel) ||
        typeof f.content !== "string" ||
        !f.content.trim() ||
        f.content.length > 2000
      )
        continue;
      if (
        f.next_followup !== undefined &&
        (!validDay(f.next_followup) || f.next_followup < today)
      )
        continue;
      Object.assign(card, {
        form: input.form,
        target,
        fields: {
          channel: f.channel,
          content: restore(f.content),
          ...(f.next_followup !== undefined
            ? { next_followup: f.next_followup }
            : {}),
        },
      });
    } else if (input.kind === "copy") {
      if (
        typeof input.text !== "string" ||
        !input.text.trim() ||
        input.text.length > 4000
      )
        continue;
      card.text = restore(input.text);
      if (target) card.target = target;
    } else {
      if (typeof input.route !== "string" || input.route.length > 300) continue;
      let route = input.route;
      for (const e of c.aliases.entries.values())
        if (c.aliases.seen.has(e.code))
          route = route.replaceAll(
            "id=" + e.code,
            "id=" + encodeURIComponent(e.id),
          );
      const objectRoute = [...c.aliases.entries.values()].some(
        (e) => c.aliases.seen.has(e.code) && c.aliases.ref(e).route === route,
      );
      const globalRoutes = new Set([
        "#today",
        "#schedule",
        "#students",
        ...(c.user.roles.includes("supervisor") ? ["#finance"] : []),
        ...(forms.length ? ["#enrol-leads"] : []),
      ]);
      if (!objectRoute && !globalRoutes.has(route)) continue;
      card.route = route;
      if (target) card.target = target;
    }
    if (
      !card.title.trim() ||
      (card.kind === "prefill" && !card.fields.content.trim()) ||
      (card.kind === "copy" && !card.text.trim())
    )
      continue;
    for (const [key, ref] of cardRefs) refs.set(key, ref);
    ids.add(input.id);
    cards.push(card);
    if (entry) refs.set(entry.code, c.aliases.ref(entry));
  }
  activeRefs = refs;
  markdown = restore(markdown).trim();
  return { markdown, cards, refs: [...refs.values()] };
}
