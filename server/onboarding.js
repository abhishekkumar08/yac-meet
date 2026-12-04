/*
 * Creating an organization with its first owner, and accepting invites.
 * Both record the person's acceptance of the terms and privacy notice.
 */
import { randomUUID } from "node:crypto";

export const LEGAL_VERSION = "2026-11-draft";

export async function recordConsents(q, orgId, userId) {
  for (const kind of ["terms", "privacy"]) {
    await q.query("insert into consents (id, org_id, user_id, kind, version) values ($1, $2, $3, $4, $5)", [randomUUID(), orgId, userId, kind, LEGAL_VERSION]);
  }
}

/* Returns { org, user } or { error }; rolls back everything on error. */
export async function createOrgWithOwner({ db, orgs, accounts, billing }, { orgName, name, email, password, demo = false, ssoSubject = null }) {
  class Abort extends Error {}
  try {
    return await db.tx(async (q) => {
      const made = await orgs.create(q, { name: orgName, demo });
      if (made.error) throw Object.assign(new Abort(), { out: made });
      const u = await accounts.createUser(q, { orgId: made.org.id, email, name, password, role: "owner", ssoSubject });
      if (u.error) throw Object.assign(new Abort(), { out: u });
      await billing.startTrial(q, made.org.id);
      await recordConsents(q, made.org.id, u.user.id);
      await q.query("insert into audit_events (org_id, actor_id, action) values ($1, $2, 'org.created')", [made.org.id, u.user.id]);
      return { org: made.org, user: u.user };
    });
  } catch (err) {
    if (err instanceof Abort) return err.out;
    throw err;
  }
}
