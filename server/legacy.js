/*
 * One-time import of the pre-database data (sealed JSON files) into a default org.
 * Runs only when the database has no orgs yet and the old files exist.
 * The old files are copied to data/backups/pre-postgres-<time>/ first and never deleted.
 * Recording files (.bin) stay where they are; the recordings folder is the same.
 */
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { openVault } from "./vault.js";

const FILES = ["users.json", "meetings.json", "sessions.json", join("recordings", "index.json"), join("keys", "master.key")];

export async function importLegacy({ db, vault, dataDir, mode, billing, legacyKeys, now = Date.now() }) {
  if (!dataDir) return null;
  const usersFile = join(dataDir, "users.json");
  const meetingsFile = join(dataDir, "meetings.json");
  const recIndex = join(dataDir, "recordings", "index.json");
  if (![usersFile, meetingsFile, recIndex].some(existsSync)) return null;
  if ((await db.one("select count(*)::int as n from orgs")).n > 0) return null;

  const backup = join(dataDir, "backups", `pre-postgres-${new Date(now).toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(backup, { recursive: true, mode: 0o700 });
  for (const f of FILES) if (existsSync(join(dataDir, f))) cpSync(join(dataDir, f), join(backup, f.replace(/[\\/]/g, "_")));

  /* The old files were sealed with the data folder's key file. */
  const old = legacyKeys ? openVault(legacyKeys) : vault;
  const users = old.readLegacyJson(usersFile, []);
  const meetings = old.readLegacyJson(meetingsFile, []);
  const recs = old.readLegacyJson(recIndex, []);
  if (!users.length && !meetings.length && !recs.length) return null;

  const counts = await db.tx(async (q) => {
    const orgId = randomUUID();
    const first = [...users].sort((a, b) => a.createdAt - b.createdAt)[0];
    const name = first ? `${first.name}'s organization` : "My organization";
    await q.query("insert into orgs (id, slug, name) values ($1, $2, $3)", [orgId, "default", name]);
    for (const u of users) {
      const totpSecret = u.totpEnabled && u.totpSecret ? vault.sealText(u.totpSecret) : null;
      await q.query(
        `insert into users (id, org_id, email, name, role, pass_hash, password_changed_at, totp_enabled, totp_secret, totp_last_step, feed_hash, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [u.id, orgId, u.email, u.name, u.id === first.id ? "owner" : "member", u.passHash, u.passwordChangedAt ?? 0, !!totpSecret, totpSecret, u.totpLastStep ?? null, u.feedHash ?? null, u.createdAt ?? now],
      );
    }
    const known = new Set(users.map((u) => u.id));
    for (const m of meetings) {
      await q.query(
        "insert into meetings (code, org_id, owner_id, title, starts_at, personal, banned, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing",
        [m.code, orgId, known.has(m.ownerId) ? m.ownerId : null, m.title, m.startsAt, !!m.personal, JSON.stringify(m.banned ?? []), m.createdAt ?? new Date(now).toISOString()],
      );
    }
    for (const r of recs) {
      await q.query(
        "insert into recordings (id, org_id, owner_id, code, title, mime, key_sealed, started_at, size, done, duration_ms) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
        [r.id, orgId, known.has(r.ownerId) ? r.ownerId : null, r.code, r.title, r.mime, vault.sealText(r.key), r.startedAt, r.size, r.done, r.durationMs],
      );
    }
    await billing.startTrial(q, orgId);
    await q.query("insert into audit_events (org_id, actor_id, action, meta) values ($1, null, 'org.created', $2)", [orgId, JSON.stringify({ source: "import" })]);
    return { users: users.length, meetings: meetings.length, recordings: recs.length };
  });
  return { counts, backup };
}
