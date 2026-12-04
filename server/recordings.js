/*
 * Recordings. The index lives in the database (org-scoped); the .bin file holds
 * sealed frames as chunks arrive. Each recording has its own AES-256-GCM key,
 * stored sealed with the master key. Deleting drops the key and the file, so
 * nothing can be recovered.
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export const MAX_CHUNK = 8 * 1024 * 1024;
export const MAX_RECORDING = 2 * 1024 * 1024 * 1024;
export const MIME_TYPES = new Set(["video/webm"]);
const DAY_MS = 24 * 60 * 60 * 1000;
const WEBM_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function openRecordings(db, vault, dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const fileOf = (id) => join(dir, `${id}.bin`);
  const mine = (orgId, id, ownerId) =>
    typeof id === "string" && ID.test(id) ? db.one("select * from recordings where id = $1 and org_id = $2 and owner_id = $3", [id, orgId, ownerId]) : null;
  const view = (r) => ({ id: r.id, code: r.code, title: r.title, mime: r.mime, startedAt: Number(r.started_at), size: Number(r.size), done: r.done, durationMs: r.duration_ms });

  function eraseFile(id) {
    if (existsSync(fileOf(id))) unlinkSync(fileOf(id));
  }

  return {
    fileOf,
    async create({ orgId, ownerId, code, title, mime }, now = Date.now()) {
      const row = await db.one(
        "insert into recordings (id, org_id, owner_id, code, title, mime, key_sealed, started_at) values ($1, $2, $3, $4, $5, $6, $7, $8) returning *",
        [randomUUID(), orgId, ownerId, code, title, mime, vault.sealText(vault.newKey().toString("base64")), now],
      );
      return view(row);
    },
    usedBytes: async (orgId) => Number((await db.one("select coalesce(sum(size), 0)::bigint as n from recordings where org_id = $1", [orgId])).n),
    /* Returns null when not found, else "too_large" | "bad_type" | "ok". */
    async append(orgId, id, ownerId, buf, { storageLeft = Infinity } = {}) {
      const rec = await mine(orgId, id, ownerId);
      if (!rec || rec.done) return null;
      const size = Number(rec.size);
      if (buf.length > MAX_CHUNK || size + buf.length > MAX_RECORDING) return "too_large";
      if (buf.length > storageLeft) return "storage_full";
      if (size === 0 && !buf.subarray(0, 4).equals(WEBM_MAGIC)) return "bad_type";
      const key = Buffer.from(vault.openText(rec.key_sealed), "base64");
      appendFileSync(fileOf(id), vault.sealChunk(key, buf), { mode: 0o600 });
      await db.query("update recordings set size = size + $2 where id = $1", [id, buf.length]);
      return "ok";
    },
    async finish(orgId, id, ownerId, durationMs) {
      const rec = await mine(orgId, id, ownerId);
      if (!rec) return null;
      const ms = Number.isFinite(durationMs) && durationMs >= 0 && durationMs < 2 ** 31 ? Math.round(durationMs) : null;
      return view(await db.one("update recordings set done = true, duration_ms = $2 where id = $1 returning *", [id, ms]));
    },
    list: async (orgId, ownerId) => (await db.query("select * from recordings where org_id = $1 and owner_id = $2 order by started_at desc", [orgId, ownerId])).map(view),
    listOrg: async (orgId) => (await db.query("select * from recordings where org_id = $1 order by started_at desc", [orgId])).map((r) => ({ ...view(r), ownerId: r.owner_id })),
    /* Decrypts frame by frame, so a long recording never sits in memory whole. */
    async open(orgId, id, ownerId) {
      const rec = await mine(orgId, id, ownerId);
      if (!rec) return null;
      const key = Buffer.from(vault.openText(rec.key_sealed), "base64");
      const file = fileOf(id);
      function* chunks() {
        if (!existsSync(file)) return;
        const fd = openSync(file, "r");
        try {
          const head = Buffer.alloc(32);
          for (let at = 0; readSync(fd, head, 0, 32, at) === 32; ) {
            const len = head.readUInt32BE(0);
            const body = Buffer.alloc(len);
            readSync(fd, body, 0, len, at + 32);
            yield* vault.openChunks(key, Buffer.concat([head, body]));
            at += 32 + len;
          }
        } finally {
          closeSync(fd);
        }
      }
      return { mime: rec.mime, title: rec.title, size: Number(rec.size), chunks };
    },
    async remove(orgId, id, ownerId) {
      if (!(await mine(orgId, id, ownerId))) return false;
      await db.query("delete from recordings where id = $1", [id]);
      eraseFile(id);
      return true;
    },
    /* Erases files of every recording owned by these people or orgs (account deletion, org purge). */
    async eraseWhere(column, value) {
      if (!["owner_id", "org_id"].includes(column)) throw new Error("bad column");
      const gone = await db.query(`delete from recordings where ${column} = $1 returning id`, [value]);
      gone.forEach((r) => eraseFile(r.id));
      return gone.length;
    },
    /* Each org's own retention setting; default 30 days. */
    async sweep(now = Date.now()) {
      const old = await db.query(
        "delete from recordings r using orgs o where o.id = r.org_id and r.started_at < $1 - coalesce((o.settings->>'recordingRetentionDays')::bigint, 30) * $2 returning r.id",
        [now, DAY_MS],
      );
      old.forEach((r) => eraseFile(r.id));
      return old.length;
    },
  };
}
