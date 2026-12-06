import assert from "node:assert/strict";
import { fixture } from "./support.mjs";
import {
  setup,
  request,
  accountToken,
  lesson,
  pack,
} from "./fixtures-credit.mjs";
import { b64, bytes, sha, randomId } from "../src/server/core.js";
export const ok = (r, status = 200) => {
  assert.equal(r.status, status, r.text);
  return r.body;
};
export async function school(fn) {
  const f = await fixture();
  try {
    await fn({ ...(await setup(f, 2, "assistant37")), f });
  } finally {
    f.restore();
  }
}
export async function assistant(
  s,
  path = "chat",
  data = { messages: [{ role: "user", content: "帮我整理今天工作" }] },
  key = crypto.randomUUID(),
  token = s.token,
) {
  const response = await s.f.request(
      "https://school.test/" + s.t.slug + "/api/assistant/" + path,
      {
        method: "POST",
        headers: {
          Origin: "https://school.test",
          "Content-Type": "application/json",
          Cookie: "channel_session=" + token,
          "Idempotency-Key": key,
        },
        body: JSON.stringify(data),
      },
    ),
    text = await response.text();
  const events = text.startsWith("event:")
    ? text
        .trim()
        .split("\n\n")
        .map((block) => ({
          event: block.split("\n")[0].slice(7),
          data: JSON.parse(
            block
              .split("\n")
              .find((l) => l.startsWith("data: "))
              .slice(6),
          ),
        }))
    : [];
  return {
    status: response.status,
    body: text.startsWith("{") ? JSON.parse(text) : null,
    text,
    events,
    headers: response.headers,
  };
}
export const event = (r, name) => r.events.find((e) => e.event === name)?.data;
export function model(s, fn = () => ({ content: "工作已整理。" })) {
  s.modelCalls = [];
  s.f.env.AI_PROVIDER = async (req) => {
    s.modelCalls.push(structuredClone({ ...req, signal: undefined }));
    return fn(req, s.modelCalls.length);
  };
}
export async function linkedToken(s, role) {
  const data = {
    name: "角色测试",
    phone: "137" + String(Math.floor(Math.random() * 1e8)).padStart(8, "0"),
    roles: [role],
    ...(role === "teacher"
      ? { teacher_id: s.teacher }
      : role === "student"
        ? { student_id: s.students[0] }
        : role === "external_consultant"
          ? { scope_campus: "杭州校区" }
          : {}),
  };
  const created = ok(await request(s, "accounts", "POST", data), 201);
  s.f.db.raw
    .prepare("UPDATE users SET must_change=0 WHERE id=?")
    .run(created.id);
  const token = b64(bytes(32));
  await s.r.createSession(await sha(token), await s.r.user(created.id), {
    ip: "test",
    ua: "assistant",
  });
  return token;
}
