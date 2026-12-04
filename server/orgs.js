/*
 * Organizations (tenants): brand, settings, logo files, closing and reopening.
 * Every other table carries org_id and is always queried with it.
 */
import { randomUUID } from "node:crypto";

export const CLOSE_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

export const DEFAULT_SETTINGS = {
  externalGuests: true,
  waitingRoomDefault: false,
  recording: true,
  recordingRetentionDays: 30,
  auditRetentionDays: 365,
};

const HEX = /^#[0-9a-f]{6}$/i;
const ASSET_KINDS = new Set(["logo_light", "logo_dark", "favicon"]);
export const ASSET_MAX = 256 * 1024;
const MAGIC = [
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mime: "image/webp", bytes: [0x52, 0x49, 0x46, 0x46], at8: [0x57, 0x45, 0x42, 0x50] },
];

/* The file's own bytes decide its type; the declared type must agree. SVG is refused (it can carry script). */
export function sniffImage(buf, declared) {
  const hit = MAGIC.find((m) => m.bytes.every((b, i) => buf[i] === b) && (!m.at8 || m.at8.every((b, i) => buf[8 + i] === b)));
  return hit && hit.mime === declared ? hit.mime : null;
}

export function slugify(name) {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
  return base || "org";
}

const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
const url = (v) => {
  const t = text(v, 300);
  if (t === undefined || t === "") return t;
  try {
    return ["https:", "http:"].includes(new URL(t).protocol) ? t : null;
  } catch {
    return null;
  }
};
const email = (v) => {
  const t = text(v, 200);
  return t === undefined || t === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t : null;
};
const domain = (v) => {
  const t = text(v, 253)?.toLowerCase();
  return t === undefined || t === "" || /^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/.test(t) ? t : null;
};

/* Returns { brand } with only the fields that were sent and valid, or { error }. */
export function cleanBrand(input, { mayHidePoweredBy }) {
  const out = {};
  const fields = {
    displayName: text(input.displayName, 60),
    senderName: text(input.senderName, 60),
    supportEmail: email(input.supportEmail),
    supportUrl: url(input.supportUrl),
    customDomain: domain(input.customDomain),
    accent: input.accent === null ? "" : text(input.accent, 7),
  };
  for (const [k, v] of Object.entries(fields)) {
    if (v === null) return { error: `invalid_${k}` };
    if (v !== undefined) out[k] = v;
  }
  if (out.displayName === "") return { error: "invalid_displayName" };
  if (out.accent && !HEX.test(out.accent)) return { error: "invalid_accent" };
  if (input.poweredBy !== undefined) {
    if (typeof input.poweredBy !== "boolean") return { error: "invalid_poweredBy" };
    if (!input.poweredBy && !mayHidePoweredBy) return { error: "plan" };
    out.poweredBy = input.poweredBy;
  }
  return { brand: out };
}

export function cleanSettings(input, { retentionDaysMax }) {
  const out = {};
  for (const k of ["externalGuests", "waitingRoomDefault", "recording"]) {
    if (input[k] === undefined) continue;
    if (typeof input[k] !== "boolean") return { error: `invalid_${k}` };
    out[k] = input[k];
  }
  for (const [k, max] of [["recordingRetentionDays", retentionDaysMax], ["auditRetentionDays", 3650]]) {
    if (input[k] === undefined) continue;
    const n = input[k];
    if (!Number.isInteger(n) || n < 1) return { error: `invalid_${k}` };
    if (n > max) return { error: "plan" };
    out[k] = n;
  }
  return { settings: out };
}

export function openOrgs(db) {
  const shape = (o) =>
    o && {
      id: o.id,
      slug: o.slug,
      name: o.name,
      status: o.status,
      closingAt: o.closing_at ? new Date(o.closing_at).toISOString() : null,
      demo: o.demo,
      createdAt: new Date(o.created_at).toISOString(),
      settings: { ...DEFAULT_SETTINGS, ...o.settings },
      brand: { displayName: o.name, senderName: o.name, supportEmail: "", supportUrl: "", customDomain: "", accent: "", poweredBy: true, ...o.brand },
    };

  return {
    shape,
    async create(q, { name, demo = false }) {
      const clean = text(name, 80);
      if (!clean) return { error: "invalid_org" };
      const base = slugify(clean);
      let slug = base;
      for (let i = 2; await q.one("select 1 from orgs where slug = $1", [slug]); i++) slug = `${base}-${i}`;
      const row = await q.one("insert into orgs (id, slug, name, demo) values ($1, $2, $3, $4) returning *", [randomUUID(), slug, clean, demo]);
      return { org: shape(row) };
    },
    get: async (id) => shape(await db.one("select * from orgs where id = $1", [id])),
    bySlug: async (slug) => shape(await db.one("select * from orgs where slug = $1", [String(slug).toLowerCase()])),
    count: async () => (await db.one("select count(*)::int as n from orgs")).n,
    first: async () => shape(await db.one("select * from orgs order by created_at limit 1")),
    async updateBrand(id, brand, name) {
      const row = await db.one("update orgs set brand = brand || $2::jsonb, name = coalesce($3, name) where id = $1 returning *", [id, JSON.stringify(brand), name ?? null]);
      return shape(row);
    },
    async updateSettings(id, settings) {
      return shape(await db.one("update orgs set settings = settings || $2::jsonb where id = $1 returning *", [id, JSON.stringify(settings)]));
    },
    async setAsset(orgId, kind, mime, data) {
      if (!ASSET_KINDS.has(kind)) return false;
      await db.query(
        "insert into org_assets (org_id, kind, mime, data) values ($1, $2, $3, $4) on conflict (org_id, kind) do update set mime = excluded.mime, data = excluded.data, updated_at = now()",
        [orgId, kind, mime, data],
      );
      return true;
    },
    removeAsset: (orgId, kind) => db.query("delete from org_assets where org_id = $1 and kind = $2", [orgId, kind]),
    asset: (orgId, kind) => (ASSET_KINDS.has(kind) ? db.one("select mime, data, updated_at from org_assets where org_id = $1 and kind = $2", [orgId, kind]) : null),
    assetKinds: async (orgId) => (await db.query("select kind, updated_at from org_assets where org_id = $1", [orgId])).map((r) => ({ kind: r.kind, v: new Date(r.updated_at).getTime() })),
    async close(id, now = Date.now()) {
      return shape(await db.one("update orgs set status = 'closing', closing_at = $2 where id = $1 and status = 'active' returning *", [id, new Date(now + CLOSE_GRACE_MS)]));
    },
    async reopen(id) {
      return shape(await db.one("update orgs set status = 'active', closing_at = null where id = $1 and status = 'closing' returning *", [id]));
    },
    dueForPurge: async (now = Date.now()) => (await db.query("select id from orgs where status = 'closing' and closing_at < $1", [new Date(now)])).map((r) => r.id),
    purge: (id) => db.query("delete from orgs where id = $1 and status = 'closing'", [id]),
  };
}
