/*
 * Self-hosted licences: a text file holding a JSON payload signed with Ed25519,
 * checked offline against the public keys below. The private key and the signing
 * tool live outside the app (licensing/, git-ignored).
 *
 *   -----BEGIN YAC MEET LICENCE-----
 *   base64url(payload).base64url(signature)
 *   -----END YAC MEET LICENCE-----
 *
 * payload: { v: 1, id, licensee, plan, seats, issuedAt, expiresAt }
 */
import { createPublicKey, verify } from "node:crypto";
import { PLANS } from "../shared/plans.js";

export const GRACE_MS = 14 * 24 * 60 * 60 * 1000;

/* Development key: the owner must replace it with the production key before the first sale (licensing/README.md). */
export const PUBLIC_KEYS = [
  `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAp76oaL/N+TtsHB5rW6w0C8n3pZWCOoECCXMRYsEf23M=
-----END PUBLIC KEY-----`,
];

const BLOCK = /-----BEGIN YAC MEET LICENCE-----\s*([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\s*-----END YAC MEET LICENCE-----/;

export function parseLicence(text, publicKeys = PUBLIC_KEYS) {
  const m = typeof text === "string" && text.length < 10_000 ? text.match(BLOCK) : null;
  if (!m) return { error: "licence_format" };
  const body = Buffer.from(m[1], "base64url");
  const sig = Buffer.from(m[2], "base64url");
  const ok = publicKeys.some((pem) => {
    try {
      return verify(null, body, createPublicKey(pem), sig);
    } catch {
      return false;
    }
  });
  if (!ok) return { error: "licence_signature" };
  let payload;
  try {
    payload = JSON.parse(body.toString());
  } catch {
    return { error: "licence_format" };
  }
  const { v, plan, seats, expiresAt, licensee } = payload ?? {};
  if (v !== 1 || !PLANS[plan] || plan === "trial" || !(seats === null || Number.isInteger(seats)) || !Number.isFinite(Date.parse(expiresAt)) || typeof licensee !== "string") {
    return { error: "licence_format" };
  }
  return { licence: payload };
}

/* ok until expiry, then a grace period with a warning, then read-only. */
export function licenceState(licence, now = Date.now()) {
  if (!licence) return { state: "none" };
  const end = Date.parse(licence.expiresAt);
  if (now <= end) return { state: "valid", expiresAt: licence.expiresAt };
  if (now <= end + GRACE_MS) return { state: "grace", expiresAt: licence.expiresAt, readOnlyAt: new Date(end + GRACE_MS).toISOString() };
  return { state: "expired", expiresAt: licence.expiresAt };
}
