/*
 * Audit log of sensitive actions, per organization. Stores who (user id), what
 * (action), on what (target id) and a few non-personal details. Kept for the
 * org's auditRetentionDays (default 365).
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export const AUDIT_ACTIONS = [
  "auth.signin", "auth.signin_failed", "auth.sso_signin", "auth.password_changed", "auth.totp_on", "auth.totp_off",
  "org.created", "org.branding", "org.asset", "org.settings", "org.closed", "org.reopened", "org.export",
  "member.invited", "member.invite_revoked", "member.joined", "member.role", "member.disabled", "member.enabled", "member.removed",
  "billing.plan", "billing.payment_failed", "billing.payment_ok", "billing.canceled", "licence.installed",
  "sso.config", "privacy.deletion_requested", "privacy.deletion_done", "privacy.deletion_rejected",
  "meeting.deleted", "recording.started", "recording.deleted",
];

export function openAudit(db) {
  return {
    async record(orgId, actorId, action, target = null, meta = {}, q = db) {
      await q.query("insert into audit_events (org_id, actor_id, action, target, meta) values ($1, $2, $3, $4, $5)", [orgId, actorId, action, target, JSON.stringify(meta)]);
    },
    async list(orgId, { before = null, limit = 50 } = {}) {
      const rows = await db.query(
        `select a.id, a.actor_id, a.action, a.target, a.meta, a.at, u.name as actor_name
           from audit_events a left join users u on u.id = a.actor_id and u.org_id = a.org_id
          where a.org_id = $1 and ($2::bigint is null or a.id < $2) order by a.id desc limit $3`,
        [orgId, before, Math.min(Math.max(Number(limit) || 50, 1), 200)],
      );
      return rows.map((r) => ({ id: Number(r.id), actorId: r.actor_id, actorName: r.actor_name, action: r.action, target: r.target, meta: r.meta, at: new Date(r.at).toISOString() }));
    },
    async sweep(now = Date.now()) {
      const gone = await db.query(
        "delete from audit_events a using orgs o where o.id = a.org_id and a.at < to_timestamp(($1 - coalesce((o.settings->>'auditRetentionDays')::bigint, 365) * $2) / 1000.0) returning a.id",
        [now, DAY_MS],
      );
      return gone.length;
    },
  };
}
