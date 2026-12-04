/*
 * Outgoing email. There is no mail provider yet (an owner decision), so the only
 * provider is the outbox: messages are stored per org and shown in the admin
 * console, where an admin can copy an invite link by hand. A real provider
 * implements the same send({ orgId, to, subject, body }).
 */
import { randomUUID } from "node:crypto";

const OUTBOX_KEEP_DAYS = 30;

export function openMailer(db) {
  return {
    provider: "outbox",
    async send({ orgId, to, subject, body }) {
      await db.query("insert into outbox (id, org_id, to_email, subject, body) values ($1, $2, $3, $4, $5)", [randomUUID(), orgId, to, subject, body]);
    },
    async list(orgId) {
      return (await db.query("select id, to_email, subject, body, created_at from outbox where org_id = $1 order by created_at desc limit 50", [orgId])).map((r) => ({
        id: r.id, to: r.to_email, subject: r.subject, body: r.body, at: new Date(r.created_at).toISOString(),
      }));
    },
    sweep: async (now = Date.now()) => (await db.query("delete from outbox where created_at < $1 returning id", [new Date(now - OUTBOX_KEEP_DAYS * 86_400_000)])).length,
  };
}
