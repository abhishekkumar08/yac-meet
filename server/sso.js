/*
 * Single sign-on, per organization (Enterprise plan).
 *
 * OIDC: authorization code flow with PKCE (S256), state and nonce, single-use state rows
 * that expire after 10 minutes. The ID token's signature (RS256/ES256 from the IdP's JWKS),
 * issuer, audience, expiry, nonce and verified email are checked, the email domain must be
 * allowed, and the IdP must report a second factor (amr) — no exemptions.
 * SAML: the interface is here; no SAML implementation ships yet.
 *
 *   browser ─/api/sso/start?org=slug─► IdP ─code─► /api/sso/callback ─token + JWKS─► session
 */
import { createHash, createPublicKey, randomBytes, verify as verifySig } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const STATE_TTL_MS = 10 * 60 * 1000;
const MFA_AMR = new Set(["mfa", "otp", "hwk", "swk", "sms", "fpt", "face", "iris", "retina", "sc", "pop"]);
const b64url = (buf) => Buffer.from(buf).toString("base64url");

function privateAddress(ip) {
  if (ip.includes(":")) {
    const v = ip.toLowerCase();
    return v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:") ? true : v === "::";
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
const metadataAddress = (ip) => ip.startsWith("169.254.") || ip.toLowerCase().startsWith("fe80") || ip === "fd00:ec2::254";

/* Outbound calls go only to https (plain http only when explicitly allowed for a local test IdP), never to link-local/metadata, and to private ranges only when allowed. */
export async function checkOutbound(rawUrl, { allowPrivate, allowHttp = false }) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("sso_url");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!addrs.length || addrs.some(metadataAddress)) throw new Error("sso_url");
  const priv = addrs.some(privateAddress);
  if (priv && !allowPrivate) throw new Error("sso_url");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && priv && allowHttp)) throw new Error("sso_url");
  if (url.username || url.password) throw new Error("sso_url");
  return url;
}

async function getJson(url, opts, init = {}) {
  await checkOutbound(url, opts);
  const res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error("sso_idp");
  return res.json();
}

function verifyJwt(token, jwks) {
  const parts = String(token).split(".");
  if (parts.length !== 3) throw new Error("sso_token");
  const header = JSON.parse(Buffer.from(parts[0], "base64url"));
  const payload = JSON.parse(Buffer.from(parts[1], "base64url"));
  const alg = { RS256: "sha256", ES256: "sha256" }[header.alg];
  if (!alg) throw new Error("sso_token");
  const jwk = (jwks.keys ?? []).find((k) => (!header.kid || k.kid === header.kid) && (k.kty === (header.alg === "RS256" ? "RSA" : "EC")));
  if (!jwk) throw new Error("sso_token");
  const key = createPublicKey({ key: jwk, format: "jwk" });
  const ok = verifySig(alg, Buffer.from(`${parts[0]}.${parts[1]}`), header.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key, Buffer.from(parts[2], "base64url"));
  if (!ok) throw new Error("sso_token");
  return payload;
}

export function checkClaims(claims, { issuer, clientId, nonce, allowedDomains, now = Date.now() }) {
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== issuer || !aud.includes(clientId) || claims.nonce !== nonce) throw new Error("sso_token");
  if (!(claims.exp * 1000 > now) || (claims.iat && claims.iat * 1000 > now + 5 * 60_000)) throw new Error("sso_token");
  const email = typeof claims.email === "string" ? claims.email.toLowerCase() : "";
  if (!email || claims.email_verified === false) throw new Error("sso_email");
  if (!allowedDomains.includes(email.split("@")[1])) throw new Error("sso_domain");
  if (!Array.isArray(claims.amr) || !claims.amr.some((m) => MFA_AMR.has(m))) throw new Error("sso_mfa");
  return { subject: String(claims.sub), email, name: typeof claims.name === "string" && claims.name.trim() ? claims.name : email.split("@")[0] };
}

export function cleanSsoConfig(input) {
  const issuer = typeof input.issuer === "string" ? input.issuer.trim().replace(/\/+$/, "") : "";
  const clientId = typeof input.clientId === "string" ? input.clientId.trim() : "";
  const domains = Array.isArray(input.allowedDomains) ? input.allowedDomains.map((d) => String(d).trim().toLowerCase()).filter(Boolean) : [];
  if (input.protocol === "saml") return { error: "saml_not_available" };
  if (!/^https?:\/\/[^\s]+$/.test(issuer) || !clientId || clientId.length > 200 || !domains.length || domains.some((d) => !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d))) return { error: "invalid" };
  if (input.defaultRole && !["admin", "member"].includes(input.defaultRole)) return { error: "invalid" };
  return {
    config: {
      issuer,
      clientId,
      clientSecret: typeof input.clientSecret === "string" && input.clientSecret ? input.clientSecret.slice(0, 500) : undefined,
      allowedDomains: domains.slice(0, 20),
      defaultRole: input.defaultRole ?? "member",
      enabled: input.enabled === true,
    },
  };
}

export function openSso(db, vault, { publicUrl, allowPrivate, allowHttp = false, clock = { now: () => Date.now() } }) {
  const redirectUri = () => `${publicUrl()}/api/sso/callback`;
  const opts = { allowPrivate, allowHttp };

  async function discovery(issuer) {
    const doc = await getJson(`${issuer}/.well-known/openid-configuration`, opts);
    if (doc.issuer !== issuer) throw new Error("sso_idp");
    return doc;
  }

  return {
    async getConfig(orgId) {
      const r = await db.one("select * from sso_configs where org_id = $1", [orgId]);
      return r && { protocol: r.protocol, issuer: r.issuer, clientId: r.client_id, hasSecret: !!r.client_secret_sealed, allowedDomains: r.allowed_domains, defaultRole: r.default_role, enabled: r.enabled, redirectUri: redirectUri() };
    },
    async saveConfig(orgId, c) {
      await db.query(
        `insert into sso_configs (org_id, protocol, issuer, client_id, client_secret_sealed, allowed_domains, default_role, enabled) values ($1, 'oidc', $2, $3, $4, $5, $6, $7)
         on conflict (org_id) do update set issuer = $2, client_id = $3, client_secret_sealed = coalesce($4, sso_configs.client_secret_sealed), allowed_domains = $5, default_role = $6, enabled = $7`,
        [orgId, c.issuer, c.clientId, c.clientSecret === undefined ? null : vault.sealText(c.clientSecret), JSON.stringify(c.allowedDomains), c.defaultRole, c.enabled],
      );
    },
    enabledFor: (orgId) => db.one("select * from sso_configs where org_id = $1 and enabled", [orgId]),

    /* Returns the IdP URL to send the browser to. */
    async start(orgId) {
      const cfg = await db.one("select * from sso_configs where org_id = $1 and enabled", [orgId]);
      if (!cfg) throw new Error("sso_off");
      const doc = await discovery(cfg.issuer);
      await checkOutbound(doc.authorization_endpoint, opts);
      const state = b64url(randomBytes(24));
      const nonce = b64url(randomBytes(24));
      const verifier = b64url(randomBytes(32));
      await db.query("delete from sso_states where created_at < $1", [clock.now() - STATE_TTL_MS]);
      await db.query("insert into sso_states (state, org_id, nonce, verifier, created_at) values ($1, $2, $3, $4, $5)", [state, orgId, nonce, verifier, clock.now()]);
      const url = new URL(doc.authorization_endpoint);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: cfg.client_id,
        redirect_uri: redirectUri(),
        scope: "openid email profile",
        state,
        nonce,
        code_challenge: b64url(createHash("sha256").update(verifier).digest()),
        code_challenge_method: "S256",
      }).toString();
      return url.toString();
    },

    /* Checks everything and returns { orgId, subject, email, name, defaultRole }. */
    async finish({ state, code }) {
      if (typeof state !== "string" || typeof code !== "string" || !state || !code) throw new Error("sso_state");
      const st = await db.one("delete from sso_states where state = $1 returning *", [state]);
      if (!st || clock.now() - Number(st.created_at) > STATE_TTL_MS) throw new Error("sso_state");
      const cfg = await db.one("select * from sso_configs where org_id = $1 and enabled", [st.org_id]);
      if (!cfg) throw new Error("sso_off");
      const doc = await discovery(cfg.issuer);
      const secret = cfg.client_secret_sealed ? vault.openText(cfg.client_secret_sealed) : null;
      const tokens = await getJson(doc.token_endpoint, opts, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          ...(secret ? { authorization: `Basic ${Buffer.from(`${encodeURIComponent(cfg.client_id)}:${encodeURIComponent(secret)}`).toString("base64")}` } : {}),
        },
        body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(), code_verifier: st.verifier, ...(secret ? {} : { client_id: cfg.client_id }) }),
      });
      const jwks = await getJson(doc.jwks_uri, opts);
      const claims = verifyJwt(tokens.id_token, jwks);
      const who = checkClaims(claims, { issuer: cfg.issuer, clientId: cfg.client_id, nonce: st.nonce, allowedDomains: cfg.allowed_domains, now: clock.now() });
      return { orgId: st.org_id, defaultRole: cfg.default_role, ...who };
    },
  };
}

/* SAML 2.0 hook. A provider must implement start(orgId) → redirect URL and finish(request) → identity, with signed assertions. */
export const samlProvider = {
  available: false,
  start: async () => {
    throw new Error("saml_not_available");
  },
  finish: async () => {
    throw new Error("saml_not_available");
  },
};
