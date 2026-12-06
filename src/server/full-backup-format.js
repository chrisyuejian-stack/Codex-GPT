import { viewOptions } from "./student-view-options.js";
import { campusTags } from "./campus-scope.js";
import { backupTables } from "./backup-model.js";
import { b64, unb64, bytes, textBytes, sha, fail, now, normalizeFormat } from "./core.js";
export const FULL_BACKUP_VERSION = 37;
export const MAX_FULL_BACKUP_BYTES = 16 * 1024 * 1024;
export const fullBackupTables = Object.fromEntries(
  Object.entries(backupTables).filter(
    ([name]) =>
      !["sessions", "security_limits", "backup_runs", "app_state"].includes(
        name,
      ),
  ),
);
export const fullTableSignature = () =>
  sha(
    JSON.stringify(
      Object.entries(fullBackupTables)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, s]) => [name, s.columns]),
    ),
  );
export const environmentFingerprint = (env) => {
  for (const key of ["FIELD_KEY", "HMAC_KEY", "PW_PEPPER"])
    if (typeof env[key] !== "string" || env[key].length < 32)
      fail(
        503,
        "请为备份Worker配置与Pages相同的字段/手机号/密码密钥",
        "CONFIG_MISSING",
      );
  return sha(
    JSON.stringify([
      "fengqin-data-keys-v1",
      env.FIELD_KEY,
      env.HMAC_KEY,
      env.PW_PEPPER,
    ]),
  );
};
const CONTEXT = "fengqin-full-backup-v1";
function passwordInput(password) {
  if (
    typeof password !== "string" ||
    password.trim().length < 12 ||
    password.length > 256
  )
    fail(422, "备份密码须为12到256字符", "invalid_backup_password");
  return password;
}
async function passwordKey(password, salt, iterations) {
  const material = await crypto.subtle.importKey(
    "raw",
    textBytes(passwordInput(password)),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function passwordSeal(payload, password) {
  const plain = textBytes(JSON.stringify(payload));
  if (plain.byteLength > MAX_FULL_BACKUP_BYTES)
    fail(413, "完整备份超过16MiB上限；未导出部分数据", "backup_too_large");
  const salt = bytes(16),
    iv = bytes(12),
    iterations = 100000,
    key = await passwordKey(password, salt, iterations);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: textBytes(CONTEXT) },
    key,
    plain,
  );
  return {
    format: CONTEXT,
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations,
    salt: b64(salt),
    iv: b64(iv),
    cipher: b64(cipher),
  };
}
export async function passwordOpen(envelope, password) {
  if (
    !envelope ||
    envelope.format !== CONTEXT ||
    envelope.version !== 1 ||
    envelope.kdf !== "PBKDF2-SHA256" ||
    envelope.iterations !== 100000
  )
    fail(
      422,
      "备份格式不兼容，仅支持枫琴全量备份v1",
      "backup_version_mismatch",
    );
  try {
    const salt = unb64(envelope.salt),
      iv = unb64(envelope.iv),
      cipher = unb64(envelope.cipher);
    if (
      salt.length !== 16 ||
      iv.length !== 12 ||
      cipher.length > MAX_FULL_BACKUP_BYTES + 16
    )
      throw Error("bounds");
    const key = await passwordKey(password, salt, envelope.iterations),
      plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: textBytes(CONTEXT) },
        key,
        cipher,
      );
    return JSON.parse(new TextDecoder().decode(plain));
  } catch (e) {
    if (e.status === 422) throw e;
    fail(400, "备份密码不正确或文件已损坏", "backup_decryption_failed");
  }
}
export async function validateFullPayload(payload, env, tenantId) {
  if (
    !payload ||
    payload.format !== "fengqin-database" ||
    payload.schema_version !== FULL_BACKUP_VERSION ||
    payload.migration_version !== FULL_BACKUP_VERSION ||
    payload.table_signature !== (await fullTableSignature())
  )
    fail(
      422,
      "备份数据库版本不兼容，当前仅支持0037结构",
      "backup_version_mismatch",
    );
  if (payload.tenant_id !== tenantId)
    fail(
      422,
      "备份属于其他固定机构，不能覆盖当前实例",
      "backup_instance_mismatch",
    );
  if (payload.environment_fingerprint !== (await environmentFingerprint(env)))
    fail(
      422,
      "字段加密、手机号索引或密码密钥不一致，请使用原环境密钥",
      "backup_key_mismatch",
    );
  if (
    !Number.isSafeInteger(payload.created_at) ||
    payload.created_at < 0 ||
    !Number.isFinite(new Date(payload.created_at).getTime()) ||
    !payload.tables ||
    typeof payload.tables !== "object" ||
    !Array.isArray(payload.media)
  )
    fail(422, "备份结构不完整", "invalid_backup");
  if (
    Object.keys(payload.tables).sort().join() !==
    Object.keys(fullBackupTables).sort().join()
  )
    fail(422, "备份表清单不完整或包含未知表", "invalid_backup");
  if (
    !payload.counts ||
    Object.keys(payload.counts).sort().join() !==
      Object.keys(fullBackupTables).sort().join()
  )
    fail(422, "备份缺少每表行数", "invalid_backup");
  for (const [name, spec] of Object.entries(fullBackupTables)) {
    const rows = payload.tables[name];
    if (!Array.isArray(rows))
      fail(422, "备份表格式不正确：" + name, "invalid_backup");
    if (payload.counts[name] !== rows.length)
      fail(422, "备份行数与实际内容不一致：" + name, "invalid_backup");
    const seen = new Set();
    for (const row of rows) {
      if (
        !row ||
        typeof row !== "object" ||
        Array.isArray(row) ||
        Object.keys(row).sort().join() !== [...spec.columns].sort().join() ||
        Object.values(row).some(
          (v) => v !== null && !["string", "number"].includes(typeof v),
        )
      )
        fail(422, "备份字段不完整：" + name, "invalid_backup");
      if (spec.tenant && row.tenant_id !== tenantId)
        fail(422, "备份中包含其他机构记录", "invalid_backup");
      const pk =
          spec.pk ||
          (spec.tenant
            ? spec.columns.includes("id")
              ? ["tenant_id", "id"]
              : ["tenant_id"]
            : ["id"]),
        id = JSON.stringify(pk.map((k) => row[k]));
      if (seen.has(id))
        fail(422, "备份包含重复主键：" + name, "invalid_backup");
      seen.add(id);
    }
  }
  if (
    payload.tables.tenants.length !== 1 ||
    payload.tables.tenants[0].id !== tenantId ||
    payload.tables.app_instance.length !== 1 ||
    payload.tables.app_instance[0].tenant_id !== tenantId
  )
    fail(422, "固定机构记录不匹配", "invalid_backup");

  for (const student of payload.tables.students) {
    try { viewOptions(student.view_options); } catch { fail(422,"备份学员显示设置无效","invalid_backup"); }
  }
  for (const teacher of payload.tables.teachers) {
    try { const tags=JSON.parse(teacher.campuses); if(JSON.stringify(campusTags(tags))!==JSON.stringify(tags)) throw Error(); } catch { fail(422,"备份老师校区标签无效","invalid_backup"); }
  }
  for (const usage of payload.tables.ai_usage) {
    try {
      const tools=JSON.parse(usage.tools_json),cards=JSON.parse(usage.assistant_cards);
      if(!Array.isArray(tools)||tools.length>50||tools.some(t=>typeof t!=='string'||!/^[a-z_]{1,64}$/.test(t))||!Array.isArray(cards)||cards.length>5||typeof usage.input_hash!=='string'||(usage.input_hash&&unb64(usage.input_hash).length!==32))throw Error();
      for(const c of cards)if(!c||typeof c.id!=='string'||c.id.length>64||!['open','prefill','copy'].includes(c.kind)||(c.target&&(!['student','lead','teacher','employee'].includes(c.target.type)||typeof c.target.id!=='string')))throw Error();
    } catch {fail(422,'助手审计元数据无效','invalid_backup');}
  }
  for (const f of payload.tables.assistant_feedback) {
    const usage=payload.tables.ai_usage.find(u=>u.request_id===f.request_id&&u.user_id===f.user_id&&u.tool==='assistant'&&u.result==='ok');
    const target=f.target_type===null&&f.target_id===null?null:{type:f.target_type,id:f.target_id};
    if(!usage||!payload.tables.users.some(u=>u.id===f.user_id)||!['adopted','dismissed','saved','copied'].includes(f.action)||!JSON.parse(usage.assistant_cards).some(c=>c.id===f.card_id&&c.kind===f.card_kind&&JSON.stringify(c.target??null)===JSON.stringify(target)))fail(422,'助手反馈归属或卡片不存在','invalid_backup');
  }
  for (const u of payload.tables.users) {
    let roles;
    try {
      roles = JSON.parse(u.roles);
    } catch {
      fail(422, "备份账号角色损坏", "invalid_backup");
    }
    if (
      !Array.isArray(roles) ||
      !roles.length ||
      new Set(roles).size !== roles.length ||
      roles.some(
        (x) =>
          ![
            "supervisor",
            "academic",
            "finance",
            "consultant",
            "external_consultant",
            "teacher",
            "student",
          ].includes(x),
      ) ||
      (roles.includes("student") && !u.student_id) ||
      (roles.includes("teacher") && !u.teacher_id)
    )
      fail(422, "备份账号角色或档案关联无效", "invalid_backup");
  }
  if (
    !payload.tables.users.some(
      (u) =>
        u.active === 1 &&
        u.deleted_at === null &&
        JSON.parse(u.roles).includes("supervisor"),
    )
  )
    fail(422, "备份必须保留至少一位有效主管", "invalid_backup");
  for (const user of payload.tables.users) {
    const roles = JSON.parse(user.roles);
    const external = roles.includes("external_consultant");
    if (typeof user.scope_campus !== "string" ||
        (external ? roles.length !== 1 || !user.scope_campus.trim() || user.scope_campus.length > 50 || user.scope_campus !== user.scope_campus.trim() : user.scope_campus !== ""))
      fail(422, "备份账号校区范围无效", "invalid_backup");
    if (
      !roles.includes("student") &&
      !roles.includes("teacher") &&
      (user.student_id || user.teacher_id)
    )
      fail(422, "员工账号不能关联个人档案", "invalid_backup");
    for (const role of ["student", "teacher"])
      if (roles.includes(role)) {
        if (roles.length !== 1)
          fail(422, "个人账号不能混用其他角色", "invalid_backup");
        const profile = payload.tables[
          role === "student" ? "students" : "teachers"
        ].find((x) => x.id === user[role + "_id"]);
        if (
          !profile ||
          (user.active === 1 &&
            user.deleted_at === null &&
            (profile.deleted_at !== null || profile.status !== "active"))
        )
          fail(422, "备份账号关联的学员/教师档案不可用", "invalid_backup");
      }
  }
  const images = payload.tables.gallery_images.filter(
      (x) => x.deleted_at === null && x.r2_key,
    ),
    media = new Map();
  for (const file of payload.media) {
    if (
      !file ||
      typeof file.key !== "string" ||
      typeof file.text !== "string" ||
      media.has(file.key) ||
      !images.some((x) => x.r2_key === file.key) ||
      !file.key.startsWith("promo/" + tenantId + "/gallery/")
    )
      fail(422, "备份媒体清单无效", "invalid_backup");
    media.set(file.key, file.text);
  }
  const missing = payload.missing_media || [];
  if (
    !Array.isArray(missing) ||
    new Set(missing).size !== missing.length ||
    missing.some(
      (key) =>
        typeof key !== "string" ||
        media.has(key) ||
        !images.some((x) => x.r2_key === key),
    )
  )
    fail(422, "备份缺失媒体声明无效", "invalid_backup");
  if (images.some((x) => !media.has(x.r2_key) && !missing.includes(x.r2_key)))
    fail(422, "备份缺少图库文件", "invalid_backup");
  for (const table of ["course_types", "lessons", "teacher_rates"])
    for (const row of payload.tables[table])
      normalizeFormat(row.format, "备份课程形式");
  return {
    schema_version: payload.schema_version,
    migration_version: payload.migration_version,
    created_at: payload.created_at,
    counts: Object.fromEntries(
      Object.entries(payload.tables).map(([t, rows]) => [t, rows.length]),
    ),
    media_count: payload.media.length,
    missing_media_count: missing.length,
    warnings: missing.length
      ? [
          "该备份记录了" +
            missing.length +
            "个原本已缺失的图库文件；恢复需要额外确认，无法从该文件恢复这些图片",
        ]
      : [],
  };
}

export function normalizeFullBackupFormats(payload, at = now()) {
  if (!payload?.tables) return payload;
  const rates = payload.tables.teacher_rates || [];
  const activeGroupRates = rates.filter(
    (r) =>
      r.deleted_at === null && (r.format === "group" || r.format === "class"),
  );
  const losers = new Set();
  for (const r of activeGroupRates) {
    const beaten = activeGroupRates.some(
      (other) =>
        other !== r &&
        other.tenant_id === r.tenant_id &&
        other.teacher_id === r.teacher_id &&
        (other.course_type_id ?? null) === (r.course_type_id ?? null) &&
        other.format !== r.format &&
        other.effective_from <= r.effective_to &&
        other.effective_to >= r.effective_from &&
        (other.created_at > r.created_at ||
          (other.created_at === r.created_at && other.id > r.id)),
    );
    if (beaten) losers.add(r);
  }
  for (const r of losers) {
    r.deleted_at = at;
    r.updated_at = at;
    r.version = (Number(r.version) || 1) + 1;
  }
  for (const table of ["course_types", "lessons", "teacher_rates"])
    for (const row of payload.tables[table] || [])
      row.format = normalizeFormat(row.format, "备份课程形式");
  return payload;
}
