#!/usr/bin/env node
// 按 docs/fengqin/部署手册.md 执行 0037 临时库全量演练与生产 D1 迁移。
// 安全红线：仅输出计数、布尔校验结论、耗时与回滚书签，绝不打印任何业务行内容；演练完毕自动销毁临时库与 /tmp 临时文件。

import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROD_DB = "fengqin-crm-prod";
const PROD_DB_ID = "f4eaf652-ce6d-4098-909b-0f6563dbfd31";
const PARITY_DB = "fengqin-parity-tmp";
const MIGRATION_FILE = "migrations/0037_assistant_feedback.sql";
const MAX_CHUNK_BYTES = 50_000;
const MAX_STR_CHUNK_CHARS = 16_000;

function ident(name) {
  return '"' + String(name).replaceAll('"', '""') + '"';
}

function sqlLiteral(val) {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "number") {
    if (!Number.isFinite(val)) throw new Error("Non-finite number in SQL row");
    return String(val);
  }
  if (typeof val === "bigint") return val.toString();
  if (val instanceof Uint8Array || Buffer.isBuffer(val)) {
    return "X'" + Buffer.from(val).toString("hex") + "'";
  }
  return "'" + String(val).replaceAll("'", "''") + "'";
}

function topoSortTables(schemaDb, tables) {
  const tableSet = new Set(tables);
  const deps = new Map(tables.map((t) => [t, new Set()]));
  for (const t of tables) {
    const fks = schemaDb.prepare(`PRAGMA foreign_key_list(${ident(t)})`).all();
    for (const fk of fks) {
      if (fk.table && fk.table !== t && tableSet.has(fk.table)) {
        deps.get(t).add(fk.table);
      }
    }
  }
  const priority = new Map([
    ["tenants", 0],
    ["app_instance", 1],
    ["app_state", 2],
    ["teachers", 3],
    ["students", 4],
    ["users", 5],
  ]);
  const ready = tables
    .filter((t) => deps.get(t).size === 0)
    .sort((a, b) => (priority.get(a) ?? 99) - (priority.get(b) ?? 99) || a.localeCompare(b));
  const ordered = [];
  const placed = new Set();
  while (ready.length) {
    const cur = ready.shift();
    if (placed.has(cur)) continue;
    placed.add(cur);
    ordered.push(cur);
    for (const [t, d] of deps.entries()) {
      if (!placed.has(t) && d.has(cur)) {
        d.delete(cur);
        if (d.size === 0) {
          ready.push(t);
          ready.sort(
            (a, b) => (priority.get(a) ?? 99) - (priority.get(b) ?? 99) || a.localeCompare(b),
          );
        }
      }
    }
  }
  for (const t of tables) {
    if (!placed.has(t)) ordered.push(t);
  }
  return ordered;
}

export function buildParitySqlChunks({ rootDir, prodDataSql, outDir, maxMigrationNum = 36 }) {
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const migDir = path.join(rootDir, "migrations");
  const migFiles = readdirSync(migDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f) && Number(f.slice(0, 4)) <= maxMigrationNum)
    .sort();

  const schemaChunks = [];
  let curSchema = "";
  let schemaIdx = 1;
  const flushSchema = () => {
    if (!curSchema.trim()) return;
    const file = path.join(outDir, `schema_${String(schemaIdx++).padStart(2, "0")}.sql`);
    writeFileSync(file, curSchema, { mode: 0o600 });
    schemaChunks.push(file);
    curSchema = "";
  };

  const schemaDb = new DatabaseSync(":memory:");
  const dataDb = new DatabaseSync(":memory:");
  try {
    schemaDb.exec("PRAGMA foreign_keys = OFF");
    dataDb.exec("PRAGMA foreign_keys = OFF");

    for (const f of migFiles) {
      const content = readFileSync(path.join(migDir, f), "utf8");
      schemaDb.exec(content);
      dataDb.exec(content);
      const nextBlock = `-- ${f}\n${content}\n`;
      if (
        curSchema &&
        Buffer.byteLength(curSchema, "utf8") + Buffer.byteLength(nextBlock, "utf8") > MAX_CHUNK_BYTES
      ) {
        flushSchema();
      }
      curSchema += nextBlock;
    }
    flushSchema();

    const allSchemaTriggers = schemaDb
      .prepare("SELECT name, sql FROM sqlite_master WHERE type='trigger' ORDER BY name")
      .all();
    const deferredTriggerNames = allSchemaTriggers.map((r) => r.name);
    const deferredTriggerSqls = allSchemaTriggers.map((r) => r.sql.trim().replace(/;?$/, ";"));

    const userTables = schemaDb
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
      )
      .all()
      .map((r) => r.name);

    for (const trName of deferredTriggerNames) {
      dataDb.exec(`DROP TRIGGER IF EXISTS ${ident(trName)}`);
    }
    dataDb.exec("PRAGMA foreign_keys = OFF");
    for (const t of userTables) {
      dataDb.exec(`DELETE FROM ${ident(t)}`);
    }
    dataDb.exec("CREATE TABLE IF NOT EXISTS _cf_KV (key TEXT PRIMARY KEY, value BLOB)");
    if (prodDataSql && prodDataSql.trim()) {
      dataDb.exec(prodDataSql);
    }

    const orderedTables = topoSortTables(schemaDb, userTables);

    const dataChunks = [];
    let curData = "";
    let dataIdx = 1;
    const pushStmt = (stmt) => {
      const line = stmt.endsWith("\n") ? stmt : stmt + "\n";
      const bytes = Buffer.byteLength(line, "utf8");
      if (bytes > 95_000) {
        throw new Error(`Generated single SQL statement exceeds D1 100KB safety limit (${bytes}B)`);
      }
      if (curData && Buffer.byteLength(curData, "utf8") + bytes > MAX_CHUNK_BYTES) {
        const file = path.join(outDir, `data_${String(dataIdx++).padStart(3, "0")}.sql`);
        writeFileSync(file, curData, { mode: 0o600 });
        dataChunks.push(file);
        curData = "";
      }
      curData += line;
    };

    for (const trName of deferredTriggerNames) {
      pushStmt(`DROP TRIGGER IF EXISTS ${ident(trName)};`);
    }

    let totalRows = 0;
    for (const table of orderedTables) {
      const colInfos = schemaDb.prepare(`PRAGMA table_info(${ident(table)})`).all();
      const cols = colInfos.map((c) => c.name);
      const pkCols = colInfos
        .filter((c) => c.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((c) => c.name);
      const rows = dataDb.prepare(`SELECT * FROM ${ident(table)}`).all();
      if (!rows.length) continue;

      for (const row of rows) {
        totalRows++;
        const largeUpdates = [];
        const vals = cols.map((col) => {
          const v = row[col];
          if (typeof v === "string" && v.length > MAX_STR_CHUNK_CHARS) {
            largeUpdates.push({ col, full: v });
            return "''";
          }
          return sqlLiteral(v);
        });
        pushStmt(
          `INSERT OR REPLACE INTO ${ident(table)} (${cols.map(ident).join(",")}) VALUES (${vals.join(",")});`,
        );
        if (largeUpdates.length) {
          if (!pkCols.length) {
            throw new Error(`Table ${table} has >16K string column without primary key`);
          }
          const whereClause = pkCols
            .map((pk) => `${ident(pk)}=${sqlLiteral(row[pk])}`)
            .join(" AND ");
          for (const { col, full } of largeUpdates) {
            for (let i = 0; i < full.length; i += MAX_STR_CHUNK_CHARS) {
              const part = full.slice(i, i + MAX_STR_CHUNK_CHARS);
              pushStmt(
                `UPDATE ${ident(table)} SET ${ident(col)}=${ident(col)}||${sqlLiteral(part)} WHERE ${whereClause};`,
              );
            }
          }
        }
      }
    }

    for (const sql of deferredTriggerSqls) {
      pushStmt(sql);
    }

    if (curData.trim()) {
      const file = path.join(outDir, `data_${String(dataIdx++).padStart(3, "0")}.sql`);
      writeFileSync(file, curData, { mode: 0o600 });
      dataChunks.push(file);
    }

    return { schemaChunks, dataChunks, totalRows, tableCount: orderedTables.length };
  } finally {
    schemaDb.close();
    dataDb.close();
  }
}

function writeOpsWranglerConfig(configPath, parityDbId = null) {
  let content = `name = "fq-d1-ops"\ncompatibility_date = "2026-11-16"\n\n[[d1_databases]]\nbinding = "PROD_DB"\ndatabase_name = "${PROD_DB}"\ndatabase_id = "${PROD_DB_ID}"\n`;
  if (parityDbId) {
    content += `\n[[d1_databases]]\nbinding = "PARITY_DB"\ndatabase_name = "${PARITY_DB}"\ndatabase_id = "${parityDbId}"\n`;
  }
  writeFileSync(configPath, content, { mode: 0o600 });
}

function runWrangler(args, configPath = null) {
  const fullArgs = configPath ? ["-c", configPath, ...args] : args;
  const bin = process.env.WRANGLER_BIN || "wrangler";
  return execFileSync(bin, fullArgs, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

export function parseWranglerJson(out) {
  const trimmed = String(out || "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const lines = trimmed.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const ch = lines[i].trimStart()[0];
      if (ch === "[" || ch === "{") {
        try {
          return JSON.parse(lines.slice(i).join("\n"));
        } catch {
          // Continue scanning until the JSON block starts.
        }
      }
    }
    throw new Error("Unable to parse JSON payload from wrangler output");
  }
}

function d1Query(dbName, sql, configPath) {
  const out = runWrangler(
    ["d1", "execute", dbName, "--remote", "--yes", "--json", "--command", sql],
    configPath,
  );
  const parsed = parseWranglerJson(out);
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!first?.success) {
    throw new Error(`D1 query failed on ${dbName}`);
  }
  return first;
}

function d1ExecFile(dbName, filePath, configPath) {
  const out = runWrangler(
    ["d1", "execute", dbName, "--remote", "--yes", "--json", "--file", filePath],
    configPath,
  );
  const parsed = parseWranglerJson(out);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  if (items.some((x) => !x?.success)) {
    throw new Error(`D1 file execution failed on ${dbName}: ${path.basename(filePath)}`);
  }
  return {
    statements: items.length,
    durationMs: Number(
      items.reduce((sum, x) => sum + Number(x?.meta?.duration || 0), 0).toFixed(2),
    ),
    changes: items.reduce((sum, x) => sum + Number(x?.meta?.changes || 0), 0),
  };
}

const BASELINE_COUNTS_SQL = `
SELECT
  (SELECT count(*) FROM students) AS students,
  (SELECT count(*) FROM users) AS users,
  (SELECT count(*) FROM teachers) AS teachers,
  (SELECT count(*) FROM lessons) AS lessons,
  (SELECT count(*) FROM leads) AS leads,
  (SELECT count(*) FROM lead_followups) AS lead_followups,
  (SELECT count(*) FROM ai_usage) AS ai_usage,
  (SELECT count(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%') AS user_tables,
  (SELECT count(*) FROM sqlite_master WHERE type='trigger') AS triggers;
`.trim();

const VERIFY_0037_SQL = `
SELECT
  (SELECT count(*) FROM sqlite_master WHERE type='table' AND name='assistant_feedback') AS has_feedback_table,
  (SELECT count(*) FROM sqlite_master WHERE type='index' AND name='assistant_feedback_by_time') AS has_feedback_idx,
  (SELECT count(*) FROM sqlite_master WHERE type='index' AND name='ai_usage_assistant_request') AS has_usage_idx,
  (SELECT count(*) FROM pragma_table_info('ai_usage') WHERE name IN ('tools_json','input_hash','assistant_cards')) AS usage_new_cols;
`.trim();

function assertEqualCounts(label, a, b, keys) {
  for (const k of keys) {
    if (Number(a[k]) !== Number(b[k])) {
      throw new Error(`${label} mismatch on ${k}: expected ${a[k]}, got ${b[k]}`);
    }
  }
}

function runSelfTest(rootDir) {
  const tmpDir = mkdtempSync(path.join(tmpdir(), "fq-self-test-"));
  try {
    const bigBg = "data:image/png;base64," + "A".repeat(340_000);
    const dumpSql = `
      INSERT INTO "_cf_KV" VALUES ('cf_meta', X'0102');
      INSERT INTO "ai_settings" VALUES ('main',80,50,NULL,NULL,1,0,'migration0022',0);
      INSERT INTO "users" ("tenant_id","id","phone_hmac","phone_enc","phone_last4","name","roles","teacher_id","student_id","salt","digest","iterations","must_change","active","created_at","created_by","updated_at","updated_by","version","scope_campus")
        VALUES ('ten_1','usr_stu','h1','e1','0001','测试学员','["student"]',NULL,'stu_1','ps','ph',100000,0,1,1000,'sys',1000,'sys',1,'');
      INSERT INTO "students" ("tenant_id","id","name","nickname","status","created_at","created_by","updated_at","updated_by","version")
        VALUES ('ten_1','stu_1','欧阳修','欧阳同学','active',1000,'sys',1000,'sys',1);
      INSERT INTO "tenants" ("id","slug","name","type","city","status","staff_seat_limit","student_seat_limit","created_at","created_by","updated_at","updated_by","version")
        VALUES ('ten_1','fengqin','枫琴','music','杭州','active',50,500,1000,'sys',1000,'sys',1);
      INSERT INTO "tenant_branding" ("tenant_id","id","display_name","login_bg","created_at","created_by","updated_at","updated_by","version")
        VALUES ('ten_1','default','枫琴教务中心','${bigBg}',1000,'sys',1000,'sys',1);
      INSERT INTO "audit_log" ("tenant_id","id","at","actor_id","actor_label","module","action","entity_id","summary","before_json","after_json")
        VALUES ('ten_1','aud_1',1000,'usr_stu','测试','settings','update','default','更新背景','{}','${bigBg}');
    `;

    const chunks = buildParitySqlChunks({
      rootDir,
      prodDataSql: dumpSql,
      outDir: path.join(tmpDir, "chunks"),
      maxMigrationNum: 36,
    });
    const targetDb = new DatabaseSync(":memory:");
    targetDb.exec("PRAGMA foreign_keys = ON");
    for (const f of chunks.schemaChunks) {
      const content = readFileSync(f, "utf8");
      if (Buffer.byteLength(content, "utf8") > 95_000) throw new Error("Schema chunk too big");
      targetDb.exec(content);
    }
    for (const f of chunks.dataChunks) {
      const content = readFileSync(f, "utf8");
      if (Buffer.byteLength(content, "utf8") > 95_000) throw new Error("Data chunk too big");
      targetDb.exec(content);
    }
    const triggerCount = targetDb
      .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger'")
      .get().n;
    if (triggerCount !== 70) {
      throw new Error(`Expected 70 triggers restored after data chunks, got ${triggerCount}`);
    }
    const mig37Path = path.join(rootDir, MIGRATION_FILE);
    if (existsSync(mig37Path)) {
      targetDb.exec(readFileSync(mig37Path, "utf8"));
    }
    const restoredBg = targetDb
      .prepare("SELECT length(login_bg) AS len FROM tenant_branding WHERE tenant_id='ten_1'")
      .get().len;
    const restoredAuditLen = targetDb
      .prepare("SELECT length(after_json) AS len FROM audit_log WHERE tenant_id='ten_1' AND id='aud_1'")
      .get().len;
    if (restoredBg !== bigBg.length || restoredAuditLen !== bigBg.length) {
      throw new Error(`Big column length mismatch: ${restoredBg} / ${restoredAuditLen}`);
    }
    const fkErrors = targetDb.prepare("PRAGMA foreign_key_check").all();
    const integrity = targetDb.prepare("PRAGMA integrity_check").get().integrity_check;
    if (fkErrors.length || integrity !== "ok") {
      throw new Error("FK or integrity check failed in self-test");
    }
    targetDb.close();
    const samplePrefixed = parseWranglerJson(
      '├ Checking if file needs uploading\n│ Uploaded\n[\n  {\n    "success": true,\n    "meta": { "duration": 1.25 }\n  }\n]\n',
    );
    if (!Array.isArray(samplePrefixed) || !samplePrefixed[0]?.success) {
      throw new Error("parseWranglerJson failed on prefixed Wrangler v4 output");
    }
    console.log(
      JSON.stringify({
        selfTest: "ok",
        has0037File: existsSync(mig37Path),
        schemaChunks: chunks.schemaChunks.length,
        dataChunks: chunks.dataChunks.length,
        restoredBigColumnChars: restoredBg,
      }),
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const rootDir = process.env.REPO_ROOT || fileURLToPath(new URL("../../", import.meta.url));
  const args = new Set(process.argv.slice(2));
  if (args.has("--self-test")) {
    runSelfTest(rootDir);
    return;
  }

  const applyProd = args.has("--apply-prod");
  const migPath = path.join(rootDir, MIGRATION_FILE);
  if (!existsSync(migPath)) {
    console.log(
      JSON.stringify({ status: "migration_file_not_present_skipping", file: MIGRATION_FILE }),
    );
    return;
  }

  const tmpDir = mkdtempSync(path.join(tmpdir(), "fq-parity-0037-"));
  const opsConfigPath = path.join(tmpDir, "ops-wrangler.toml");
  writeOpsWranglerConfig(opsConfigPath, null);

  let parityCreated = false;
  let parityDbId = null;
  try {
    // 1. Check current production D1 state (read-only).
    const prodVerifyBefore = d1Query(PROD_DB, VERIFY_0037_SQL, opsConfigPath).results[0];
    if (Number(prodVerifyBefore.has_feedback_table) === 1) {
      if (
        Number(prodVerifyBefore.has_feedback_idx) !== 1 ||
        Number(prodVerifyBefore.has_usage_idx) !== 1 ||
        Number(prodVerifyBefore.usage_new_cols) !== 3
      ) {
        throw new Error(
          `Partial 0037 state detected on ${PROD_DB}: ${JSON.stringify(prodVerifyBefore)}`,
        );
      }
      console.log(
        JSON.stringify({
          status: "already_applied",
          database: PROD_DB,
          verify0037: prodVerifyBefore,
        }),
      );
      return;
    }

    const prodBaseline = d1Query(PROD_DB, BASELINE_COUNTS_SQL, opsConfigPath).results[0];
    console.log(JSON.stringify({ step: "prod_baseline_counts", counts: prodBaseline }));

    // 2. Full parity dry-run on disposable APAC D1 fengqin-parity-tmp.
    try {
      runWrangler(["d1", "delete", PARITY_DB, "--skip-confirmation"], opsConfigPath);
    } catch {
      // Ignore if parity DB did not exist.
    }
    const createOut = runWrangler(
      ["d1", "create", PARITY_DB, "--location", "apac", "--update-config=false"],
      opsConfigPath,
    );
    parityCreated = true;
    const idMatch = createOut.match(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
    );
    if (!idMatch) {
      throw new Error("Could not parse UUID from wrangler d1 create output");
    }
    parityDbId = idMatch[0];
    writeOpsWranglerConfig(opsConfigPath, parityDbId);
    console.log(JSON.stringify({ step: "parity_db_created", name: PARITY_DB, id: parityDbId }));

    const exportFile = path.join(tmpDir, "prod-data.sql");
    runWrangler(
      [
        "d1",
        "export",
        PROD_DB,
        "--remote",
        "--no-schema",
        "--skip-confirmation",
        "--output",
        exportFile,
      ],
      opsConfigPath,
    );
    const prodDataSql = readFileSync(exportFile, "utf8");
    const chunks = buildParitySqlChunks({
      rootDir,
      prodDataSql,
      outDir: path.join(tmpDir, "chunks"),
      maxMigrationNum: 36,
    });
    rmSync(exportFile, { force: true });

    for (const f of chunks.schemaChunks) d1ExecFile(PARITY_DB, f, opsConfigPath);
    for (const f of chunks.dataChunks) d1ExecFile(PARITY_DB, f, opsConfigPath);

    const parityBefore = d1Query(PARITY_DB, BASELINE_COUNTS_SQL, opsConfigPath).results[0];
    const rowKeys = [
      "students",
      "users",
      "teachers",
      "lessons",
      "leads",
      "lead_followups",
      "ai_usage",
      "user_tables",
      "triggers",
    ];
    assertEqualCounts("parity_baseline", prodBaseline, parityBefore, rowKeys);
    console.log(JSON.stringify({ step: "parity_baseline_verified", counts: parityBefore }));

    const dryRunExec = d1ExecFile(PARITY_DB, migPath, opsConfigPath);
    const parityVerify = d1Query(PARITY_DB, VERIFY_0037_SQL, opsConfigPath).results[0];
    if (
      Number(parityVerify.has_feedback_table) !== 1 ||
      Number(parityVerify.has_feedback_idx) !== 1 ||
      Number(parityVerify.has_usage_idx) !== 1 ||
      Number(parityVerify.usage_new_cols) !== 3
    ) {
      throw new Error(`Parity 0037 schema verification failed: ${JSON.stringify(parityVerify)}`);
    }
    const parityAfter = d1Query(PARITY_DB, BASELINE_COUNTS_SQL, opsConfigPath).results[0];
    assertEqualCounts("parity_post_0037_rows", prodBaseline, parityAfter, [
      "students",
      "users",
      "teachers",
      "lessons",
      "leads",
      "lead_followups",
      "ai_usage",
      "triggers",
    ]);
    if (Number(parityAfter.user_tables) !== Number(prodBaseline.user_tables) + 1) {
      throw new Error(
        `Expected user_tables +1 after 0037 (${prodBaseline.user_tables} -> ${parityAfter.user_tables})`,
      );
    }

    // Exercise INSERT + UNIQUE + CHECK constraints on disposable parity DB only.
    d1Query(
      PARITY_DB,
      "INSERT INTO assistant_feedback (tenant_id,id,user_id,request_id,card_id,card_kind,action,target_type,target_id,created_at) SELECT id,'asf_parity_probe','usr_probe','air_probe','card_1','prefill','adopted','lead','lead_probe',1700000000000 FROM tenants LIMIT 1;",
      opsConfigPath,
    );
    let uniqueBlocked = false;
    try {
      d1Query(
        PARITY_DB,
        "INSERT INTO assistant_feedback (tenant_id,id,user_id,request_id,card_id,card_kind,action,target_type,target_id,created_at) SELECT id,'asf_parity_probe_2','usr_probe','air_probe','card_1','prefill','adopted','lead','lead_probe',1700000000001 FROM tenants LIMIT 1;",
        opsConfigPath,
      );
    } catch {
      uniqueBlocked = true;
    }
    let checkBlocked = false;
    try {
      d1Query(
        PARITY_DB,
        "INSERT INTO assistant_feedback (tenant_id,id,user_id,request_id,card_id,card_kind,action,created_at) SELECT id,'asf_parity_bad','usr_probe','air_probe','card_2','invalid_kind','adopted',1700000000002 FROM tenants LIMIT 1;",
        opsConfigPath,
      );
    } catch {
      checkBlocked = true;
    }
    if (!uniqueBlocked || !checkBlocked) {
      throw new Error(
        `Constraint check failed on parity DB: uniqueBlocked=${uniqueBlocked}, checkBlocked=${checkBlocked}`,
      );
    }
    d1Query(
      PARITY_DB,
      "DELETE FROM assistant_feedback WHERE id='asf_parity_probe';",
      opsConfigPath,
    );

    console.log(
      JSON.stringify({
        step: "parity_0037_passed",
        parityDbId,
        exec: dryRunExec,
        verify0037: parityVerify,
        countsAfter: parityAfter,
        constraintsVerified: { uniqueBlocked, checkBlocked },
      }),
    );

    // Delete parity DB immediately after dry-run passes before touching prod.
    runWrangler(["d1", "delete", PARITY_DB, "--skip-confirmation"], opsConfigPath);
    parityCreated = false;
    console.log(JSON.stringify({ step: "parity_db_deleted", name: PARITY_DB, id: parityDbId }));

    if (!applyProd) {
      console.log(JSON.stringify({ status: "dry_run_complete_only" }));
      return;
    }

    // 3. Record Time Travel bookmark & apply 0037 to production D1 fengqin-crm-prod.
    writeOpsWranglerConfig(opsConfigPath, null);
    const ttRaw = runWrangler(["d1", "time-travel", "info", PROD_DB, "--json"], opsConfigPath);
    let bookmark = null;
    try {
      const ttJson = parseWranglerJson(ttRaw);
      bookmark = ttJson?.bookmark || ttJson?.result?.bookmark || null;
    } catch {
      const m = ttRaw.match(/[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{32}/i);
      bookmark = m ? m[0] : ttRaw.trim();
    }
    if (!bookmark) {
      throw new Error("Refusing to migrate production D1 without a valid Time Travel bookmark");
    }
    console.log(JSON.stringify({ step: "prod_time_travel_bookmark", database: PROD_DB, bookmark }));

    const prodExec = d1ExecFile(PROD_DB, migPath, opsConfigPath);
    const prodVerifyAfter = d1Query(PROD_DB, VERIFY_0037_SQL, opsConfigPath).results[0];
    const prodCountsAfter = d1Query(PROD_DB, BASELINE_COUNTS_SQL, opsConfigPath).results[0];

    if (
      Number(prodVerifyAfter.has_feedback_table) !== 1 ||
      Number(prodVerifyAfter.has_feedback_idx) !== 1 ||
      Number(prodVerifyAfter.has_usage_idx) !== 1 ||
      Number(prodVerifyAfter.usage_new_cols) !== 3
    ) {
      throw new Error(
        `Production 0037 schema verification failed: ${JSON.stringify(prodVerifyAfter)}`,
      );
    }
    assertEqualCounts("prod_post_0037_rows", prodBaseline, prodCountsAfter, [
      "students",
      "users",
      "teachers",
      "lessons",
      "leads",
      "lead_followups",
      "ai_usage",
      "triggers",
    ]);
    console.log(
      JSON.stringify({
        status: "prod_0037_applied_and_verified",
        database: PROD_DB,
        bookmark,
        exec: prodExec,
        verify0037: prodVerifyAfter,
        countsAfter: prodCountsAfter,
      }),
    );
  } finally {
    if (parityCreated) {
      try {
        runWrangler(["d1", "delete", PARITY_DB, "--skip-confirmation"], opsConfigPath);
        console.log(JSON.stringify({ step: "parity_db_deleted_in_finally", name: PARITY_DB, id: parityDbId }));
      } catch (err) {
        console.error("Warning: failed to delete parity DB:", err.message);
      }
    }
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
