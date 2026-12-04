/*
 * Meetings. A meeting belongs to one organization; its code is the shareable link.
 * Row-level writes only (no whole-file rewrites).
 */
import { newCode } from "../shared/codes.js";

const shape = (r) =>
  r && {
    code: r.code,
    orgId: r.org_id,
    ownerId: r.owner_id,
    title: r.title,
    startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : null,
    personal: r.personal,
    banned: r.banned ?? [],
    createdAt: new Date(r.created_at).toISOString(),
  };

export function openStore(db) {
  return {
    async create({ orgId, title, startsAt, ownerId, personal = false }, q = db) {
      if (personal) {
        const existing = await q.one("select * from meetings where owner_id = $1 and personal", [ownerId]);
        if (existing) return shape(existing);
      }
      for (;;) {
        const row = await q.one(
          "insert into meetings (code, org_id, owner_id, title, starts_at, personal) values ($1, $2, $3, $4, $5, $6) on conflict (code) do nothing returning *",
          [newCode(), orgId, ownerId, title, startsAt, personal],
        );
        if (row) return shape(row);
      }
    },
    /* Unscoped lookup by code, for the join path only; callers check the org's guest policy. */
    get: async (code) => (code ? shape(await db.one("select * from meetings where code = $1", [code])) : null),
    inOrg: async (orgId, code) => (code ? shape(await db.one("select * from meetings where code = $1 and org_id = $2", [code, orgId])) : null),
    ownedBy: async (orgId, ownerId) => (await db.query("select * from meetings where org_id = $1 and owner_id = $2 order by created_at desc", [orgId, ownerId])).map(shape),
    count: async (orgId) => (await db.one("select count(*)::int as n from meetings where org_id = $1", [orgId])).n,
    async remove(orgId, code, ownerId) {
      return (await db.query("delete from meetings where code = $1 and org_id = $2 and owner_id = $3 returning code", [code, orgId, ownerId])).length > 0;
    },
    async ban(code, clientId) {
      await db.query("update meetings set banned = banned || $2::jsonb where code = $1 and not banned ? $3", [code, JSON.stringify([clientId]), clientId]);
    },
  };
}
