/*
 * What an organization may do right now: its plan, limits and whether it is read-only.
 *
 * Hosted: a subscription with a payment provider (mock only for now).
 *   trialing ─checkout─► active ─renewal fails─► past_due ─3 failures─► unpaid (read-only)
 *        └─trial ends without checkout─► read-only          canceled (read-only)
 * Self-hosted: a signed licence file (see licence.js); without one, a 14-day evaluation.
 */
import { randomUUID } from "node:crypto";
import { PLANS, PAID_PLANS } from "../../shared/plans.js";
import { licenceState, parseLicence, PUBLIC_KEYS } from "../licence.js";
import { mockProvider } from "./mock.js";

const DAY = 86_400_000;
const PERIOD_MS = 30 * DAY;
export const MAX_FAILED = 3;

const iso = (d) => (d ? new Date(d).toISOString() : null);

export function openBilling(db, { mode, provider = mockProvider, currency = "INR", publicKeys = PUBLIC_KEYS, clock = { now: () => Date.now() } }) {
  const seatsUsed = async (orgId) =>
    (await db.one(
      "select (select count(*) from users where org_id = $1 and not disabled and deleted_at is null) + (select count(*) from invites where org_id = $1 and accepted_at is null and revoked_at is null and expires_at > now()) as n",
      [orgId],
    )).n;

  async function invoiceNumber(q) {
    const { n } = await q.one("select count(*)::int + 1 as n from invoices");
    return `INV-${String(n).padStart(6, "0")}`;
  }

  async function issueInvoice(q, sub, orgId, status, now) {
    const seats = Math.max(1, await seatsUsed(orgId));
    const plan = PLANS[sub.plan];
    const row = await q.one(
      "insert into invoices (id, org_id, number, plan, amount_minor, currency, status, period_start, period_end, paid_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *",
      [randomUUID(), orgId, await invoiceNumber(q), sub.plan, plan.pricePerSeatMinor * seats, currency, status, new Date(now), new Date(now + PERIOD_MS), status === "paid" ? new Date(now) : null],
    );
    return row;
  }

  async function licenceOf(orgId) {
    const row = await db.one("select body from licences where org_id = $1", [orgId]);
    return row ? parseLicence(row.body, publicKeys).licence ?? null : null;
  }

  return {
    provider,
    currency,

    async startTrial(q, orgId) {
      if (mode !== "hosted") return;
      await q.query("insert into subscriptions (org_id, plan, status, trial_ends_at, provider) values ($1, 'trial', 'trialing', $2, $3)", [orgId, new Date(clock.now() + PLANS.trial.trialDays * DAY), provider.id]);
    },

    /* { planId, plan, status, readOnly, reason, seats: { used, limit }, ...details } */
    async access(org) {
      const now = clock.now();
      const used = await seatsUsed(org.id);
      if (org.status === "closing") return { planId: "trial", plan: PLANS.trial, status: "closing", readOnly: true, reason: "closing", seats: { used, limit: 0 } };
      if (mode === "self-hosted") {
        const licence = await licenceOf(org.id);
        const ls = licenceState(licence, now);
        if (ls.state === "none") {
          const ends = Date.parse(org.createdAt) + PLANS.trial.trialDays * DAY;
          const readOnly = now > ends;
          return { planId: "trial", plan: PLANS.trial, status: readOnly ? "evaluation_over" : "evaluation", readOnly, reason: readOnly ? "licence_needed" : null, evaluationEndsAt: iso(ends), seats: { used, limit: PLANS.trial.limits.seats } };
        }
        const plan = PLANS[licence.plan];
        const limit = licence.seats === null ? plan.limits.seats : licence.seats;
        return {
          planId: licence.plan,
          plan: { ...plan, limits: { ...plan.limits, seats: limit } },
          status: `licence_${ls.state}`,
          readOnly: ls.state === "expired",
          reason: ls.state === "expired" ? "licence_expired" : null,
          licence: { licensee: licence.licensee, seats: licence.seats, expiresAt: licence.expiresAt, id: licence.id, readOnlyAt: ls.readOnlyAt ?? null },
          seats: { used, limit },
        };
      }
      const sub = await db.one("select * from subscriptions where org_id = $1", [org.id]);
      if (!sub) return { planId: "trial", plan: PLANS.trial, status: "none", readOnly: true, reason: "no_subscription", seats: { used, limit: 0 } };
      const plan = PLANS[sub.plan];
      const trialOver = sub.status === "trialing" && now > new Date(sub.trial_ends_at).getTime();
      const readOnly = trialOver || sub.status === "unpaid" || sub.status === "canceled";
      return {
        planId: sub.plan,
        plan,
        status: trialOver ? "trial_over" : sub.status,
        readOnly,
        reason: readOnly ? (trialOver ? "trial_over" : sub.status) : null,
        trialEndsAt: iso(sub.trial_ends_at),
        periodEnd: iso(sub.current_period_end),
        failedAttempts: sub.failed_attempts,
        testCard: sub.provider_ref === "mock_decline" ? "declining" : "working",
        seats: { used, limit: plan.limits.seats },
      };
    },

    seatsUsed,

    /* Pick or change a paid plan (mock checkout: no card details, nothing charged for real). */
    async changePlan(orgId, planId) {
      if (mode !== "hosted" || !PAID_PLANS.includes(planId)) return { error: "invalid_plan" };
      const limit = PLANS[planId].limits.seats;
      if (limit !== null && (await seatsUsed(orgId)) > limit) return { error: "too_many_seats" };
      const now = clock.now();
      return db.tx(async (q) => {
        const sub = await q.one("select * from subscriptions where org_id = $1 for update", [orgId]);
        const ref = sub?.provider_ref ?? (await provider.checkout({ orgId, planId })).ref;
        const next = { plan: planId };
        const charge = await provider.charge({ ref, orgId });
        const status = charge.ok ? "active" : "past_due";
        await q.query(
          `insert into subscriptions (org_id, plan, status, current_period_end, provider, provider_ref, failed_attempts) values ($1, $2, $3, $4, $5, $6, $7)
           on conflict (org_id) do update set plan = $2, status = $3, current_period_end = $4, provider_ref = $6, failed_attempts = $7, updated_at = now()`,
          [orgId, planId, status, new Date(now + PERIOD_MS), provider.id, ref, charge.ok ? 0 : 1],
        );
        await issueInvoice(q, next, orgId, charge.ok ? "paid" : "open", now);
        return { ok: charge.ok };
      });
    },

    async cancel(orgId) {
      if (mode !== "hosted") return { error: "invalid" };
      const row = await db.one("update subscriptions set status = 'canceled', updated_at = now() where org_id = $1 and status <> 'canceled' returning org_id", [orgId]);
      await provider.cancel({ orgId });
      return row ? { ok: true } : { error: "invalid" };
    },

    /* Test mode only: switch the test card between paying and declining. */
    async setTestCard(orgId, declining) {
      if (!provider.testMode) return { error: "invalid" };
      await db.query("update subscriptions set provider_ref = $2 where org_id = $1", [orgId, declining ? "mock_decline" : "mock_ok"]);
      return { ok: true };
    },

    /*
     * Renewal and dunning, run hourly and on demand ("retry payment").
     * Due subscriptions are charged; a past-due one is retried at most daily; each failure counts,
     * the third makes the subscription unpaid (read-only).
     */
    async renew(orgId = null) {
      const now = clock.now();
      const due = await db.query(
        `select * from subscriptions where ($1::uuid is null or org_id = $1)
           and ((status = 'active' and current_period_end < $2) or (status = 'past_due' and ($1::uuid is not null or updated_at < $3)))`,
        [orgId, new Date(now), new Date(now - DAY)],
      );
      const results = [];
      for (const sub of due) {
        const charge = await provider.charge({ ref: sub.provider_ref, orgId: sub.org_id });
        await db.tx(async (q) => {
          const open = await q.one("select id from invoices where org_id = $1 and status = 'open' order by created_at desc limit 1", [sub.org_id]);
          if (charge.ok) {
            if (open) await q.query("update invoices set status = 'paid', paid_at = now() where id = $1", [open.id]);
            else await issueInvoice(q, sub, sub.org_id, "paid", now);
            await q.query("update subscriptions set status = 'active', failed_attempts = 0, current_period_end = $2, updated_at = now() where org_id = $1", [sub.org_id, new Date(now + PERIOD_MS)]);
          } else {
            if (!open) await issueInvoice(q, sub, sub.org_id, "open", now);
            const failed = sub.failed_attempts + 1;
            const status = failed >= MAX_FAILED ? "unpaid" : "past_due";
            if (status === "unpaid") await q.query("update invoices set status = 'uncollectible' where org_id = $1 and status = 'open'", [sub.org_id]);
            await q.query("update subscriptions set status = $2, failed_attempts = $3, updated_at = now() where org_id = $1", [sub.org_id, status, failed]);
          }
        });
        results.push({ orgId: sub.org_id, ok: charge.ok });
      }
      return results;
    },

    async invoices(orgId) {
      return (await db.query("select * from invoices where org_id = $1 order by created_at desc", [orgId])).map((r) => ({
        id: r.id, number: r.number, plan: r.plan, amountMinor: r.amount_minor, currency: r.currency, status: r.status,
        periodStart: iso(r.period_start), periodEnd: iso(r.period_end), createdAt: iso(r.created_at), paidAt: iso(r.paid_at),
      }));
    },
    invoice: (orgId, id) => db.one("select * from invoices where org_id = $1 and id = $2", [orgId, id]),

    async installLicence(orgId, text) {
      if (mode !== "self-hosted") return { error: "invalid" };
      const out = parseLicence(text, publicKeys);
      if (out.error) return out;
      await db.query("insert into licences (org_id, body) values ($1, $2) on conflict (org_id) do update set body = excluded.body, installed_at = now()", [orgId, text.trim()]);
      return out;
    },
  };
}
