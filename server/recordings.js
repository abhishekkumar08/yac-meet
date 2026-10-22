/*
 * Recordings saved on this Mac. Each one has its own AES-256-GCM key kept in
 * the sealed index; the .bin file holds sealed frames as chunks arrive.
 * Deleting drops the key and the file, so nothing can be recovered.
 */
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export const MAX_CHUNK = 8 * 1024 * 1024;
export const MAX_RECORDING = 2 * 1024 * 1024 * 1024;
export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const MIME_TYPES = new Set(["video/webm"]);
const WEBM_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function openRecordings(dataDir, vault) {
  const dir = join(dataDir, "recordings");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const indexFile = join(dir, "index.json");
  const recs = new Map(vault.readJson(indexFile, []).map((r) => [r.id, r]));
  const save = () => vault.writeJson(indexFile, [...recs.values()]);
  const fileOf = (id) => join(dir, `${id}.bin`);
  const mine = (id, ownerId) => (typeof id === "string" && ID.test(id) && recs.get(id)?.ownerId === ownerId ? recs.get(id) : null);
  const view = (r) => ({ id: r.id, code: r.code, title: r.title, mime: r.mime, startedAt: r.startedAt, size: r.size, done: r.done, durationMs: r.durationMs });

  function erase(id) {
    recs.delete(id);
    if (existsSync(fileOf(id))) unlinkSync(fileOf(id));
  }

  return {
    create({ ownerId, code, title, mime }, now = Date.now()) {
      const rec = { id: randomUUID(), ownerId, code, title, mime, key: vault.newKey().toString("base64"), startedAt: now, size: 0, done: false, durationMs: null };
      recs.set(rec.id, rec);
      save();
      return view(rec);
    },
    /* Returns null when not found, else "too_large" | "bad_type" | "ok". */
    append(id, ownerId, buf) {
      const rec = mine(id, ownerId);
      if (!rec || rec.done) return null;
      if (buf.length > MAX_CHUNK || rec.size + buf.length > MAX_RECORDING) return "too_large";
      if (rec.size === 0 && !buf.subarray(0, 4).equals(WEBM_MAGIC)) return "bad_type";
      appendFileSync(fileOf(id), vault.sealChunk(Buffer.from(rec.key, "base64"), buf), { mode: 0o600 });
      rec.size += buf.length;
      save();
      return "ok";
    },
    finish(id, ownerId, durationMs) {
      const rec = mine(id, ownerId);
      if (!rec) return null;
      rec.done = true;
      rec.durationMs = Number.isFinite(durationMs) && durationMs >= 0 ? Math.round(durationMs) : null;
      save();
      return view(rec);
    },
    list: (ownerId) => [...recs.values()].filter((r) => r.ownerId === ownerId).sort((a, b) => b.startedAt - a.startedAt).map(view),
    /* Decrypts frame by frame, so a long recording never sits in memory whole. */
    open(id, ownerId) {
      const rec = mine(id, ownerId);
      if (!rec) return null;
      const key = Buffer.from(rec.key, "base64");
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
      return { mime: rec.mime, title: rec.title, size: rec.size, chunks };
    },
    remove(id, ownerId) {
      if (!mine(id, ownerId)) return false;
      erase(id);
      save();
      return true;
    },
    sweep(now = Date.now()) {
      const old = [...recs.values()].filter((r) => now - r.startedAt > RETENTION_MS);
      old.forEach((r) => erase(r.id));
      if (old.length) save();
    },
  };
}
