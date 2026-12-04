/*
 * ICE servers handed to people who joined a meeting. All of it is opt-in:
 *   MEET_STUN_URLS   stun:stun.example.com:3478,...       (a STUN server you choose, ideally your own)
 *   MEET_TURN_URLS   turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349
 *   MEET_TURN_SECRET shared secret of your TURN server (coturn: use-auth-secret / static-auth-secret)
 *   MEET_TURN=1      the small relay built into this server (one machine, small installs)
 * TURN credentials follow the TURN REST convention coturn accepts: they expire on their own.
 */
import { createHmac, randomBytes } from "node:crypto";

const list = (v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const URL_RE = /^(stun|stuns|turn|turns):[^\s,]+$/;

export function parseIceEnv(env = process.env) {
  const stunUrls = list(env.MEET_STUN_URLS);
  const turnUrls = list(env.MEET_TURN_URLS);
  for (const u of [...stunUrls, ...turnUrls]) if (!URL_RE.test(u)) throw new Error(`bad ICE URL: ${u}`);
  if (stunUrls.some((u) => !u.startsWith("stun"))) throw new Error("MEET_STUN_URLS takes stun: or stuns: URLs");
  if (turnUrls.some((u) => !u.startsWith("turn"))) throw new Error("MEET_TURN_URLS takes turn: or turns: URLs");
  if (turnUrls.length && !env.MEET_TURN_SECRET) throw new Error("MEET_TURN_URLS needs MEET_TURN_SECRET");
  const ttl = Number(env.MEET_TURN_TTL_S ?? 12 * 3600);
  if (!Number.isInteger(ttl) || ttl < 60 || ttl > 7 * 86400) throw new Error("MEET_TURN_TTL_S must be 60..604800 seconds");
  return { stunUrls, turnUrls, turnSecret: env.MEET_TURN_SECRET ?? null, ttl, builtin: env.MEET_TURN === "1" };
}

export function turnCredential(secret, ttlSeconds, now = Date.now()) {
  const username = `${Math.floor(now / 1000) + ttlSeconds}:ym${randomBytes(4).toString("hex")}`;
  return { username, credential: createHmac("sha1", secret).update(username).digest("base64") };
}

export function iceServersFor(ice, builtinRelay, now = Date.now()) {
  const out = [];
  if (builtinRelay) out.push(...builtinRelay.iceServers);
  if (ice.stunUrls.length) out.push({ urls: ice.stunUrls });
  if (ice.turnUrls.length) out.push({ urls: ice.turnUrls, ...turnCredential(ice.turnSecret, ice.ttl, now) });
  return out;
}

/* What the admin console shows: no secrets. */
export const describeIce = (ice, builtinRelay) => ({
  stun: ice.stunUrls,
  turn: ice.turnUrls,
  turnCredentials: ice.turnUrls.length ? `time-limited, ${Math.round(ice.ttl / 3600)} h` : null,
  builtinRelay: builtinRelay ? { port: builtinRelay.port } : null,
});
