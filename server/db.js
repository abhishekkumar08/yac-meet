/*
 * One SQL interface over two Postgres engines:
 *   DATABASE_URL set  → node-postgres pool (hosted, Docker installs)
 *   otherwise         → PGlite, Postgres compiled to WebAssembly, in the data folder (dev, tests, demo)
 *
 *   db.query(sql, params) → rows      db.one(sql, params) → row | null
 *   db.tx(async (q) => ...)           q has query/one, runs in one transaction
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MIGRATIONS = fileURLToPath(new URL("./migrations/", import.meta.url));

const bytes = (v) => (v instanceof Uint8Array && !Buffer.isBuffer(v) ? Buffer.from(v) : v);
const fixRow = (row) => {
  for (const k in row) row[k] = bytes(row[k]);
  return row;
};

function api(run, exec, tx, close, kind) {
  const query = async (sql, params = []) => (await run(sql, params)).map(fixRow);
  const one = async (sql, params) => (await query(sql, params))[0] ?? null;
  return { kind, query, one, exec, tx, close };
}

async function openPg(url) {
  const { default: pg } = await import("pg");
  pg.types.setTypeParser(20, Number);
  pg.types.setTypeParser(1700, Number);
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL ?? 10) });
  pool.on("error", () => {});
  const run = async (sql, params) => (await pool.query(sql, params)).rows;
  const tx = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const q = (sql, params = []) => client.query(sql, params).then((r) => r.rows.map(fixRow));
      const out = await fn({ query: q, one: async (s, p) => (await q(s, p))[0] ?? null });
      await client.query("commit");
      return out;
    } catch (err) {
      await client.query("rollback").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };
  return api(run, (sql) => pool.query(sql), tx, () => pool.end(), "postgres");
}

async function openLite(dir) {
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = dir ? new PGlite(dir) : new PGlite();
  await lite.waitReady;
  const run = async (sql, params) => (await lite.query(sql, params)).rows;
  const tx = (fn) =>
    lite.transaction((t) => {
      const q = (sql, params = []) => t.query(sql, params).then((r) => r.rows.map(fixRow));
      return fn({ query: q, one: async (s, p) => (await q(s, p))[0] ?? null });
    });
  return api(run, (sql) => lite.exec(sql), tx, () => lite.close(), "embedded");
}

export async function openDb({ url, dir } = {}) {
  const db = url ? await openPg(url) : await openLite(dir);
  await migrate(db);
  return db;
}

/* Numbered .sql files in server/migrations, each applied once, in order, in its own transaction. */
export async function migrate(db) {
  await db.exec("create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await db.query("select version from schema_migrations")).map((r) => r.version));
  const applied = [];
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    const version = file.replace(/\.sql$/, "");
    if (done.has(version)) continue;
    const sql = readFileSync(MIGRATIONS + file, "utf8");
    await db.exec(`begin;\n${sql}\ninsert into schema_migrations (version) values ('${version}');\ncommit;`);
    applied.push(version);
  }
  return applied;
}

/* Every table that holds business rows, children first: used by tests, backup and restore. */
export const TABLES = [
  "outbox",
  "sso_states",
  "sso_configs",
  "deletion_requests",
  "consents",
  "audit_events",
  "invoices",
  "subscriptions",
  "licences",
  "org_assets",
  "invites",
  "recordings",
  "meetings",
  "sessions",
  "users",
  "orgs",
];
