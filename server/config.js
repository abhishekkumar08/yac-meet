/*
 * All environment settings, read and checked once at start. See .env.example.
 * Production refuses to start without its required settings.
 */
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { DEFAULT_EGRESS_MBPS } from "../shared/quality.js";
import { parseIceEnv } from "./ice.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const list = (v) => (v ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

export const lanIps = () => Object.values(networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const mode = env.YAC_MODE ?? "hosted";
  if (!["hosted", "self-hosted"].includes(mode)) throw new Error("YAC_MODE must be hosted or self-hosted");
  const require = (name) => {
    if (!env[name]) throw new Error(`${name} is required in production`);
    return env[name];
  };
  const publicUrl = production ? require("PUBLIC_URL") : env.PUBLIC_URL ?? null;
  if (publicUrl && !/^https?:\/\/[^/]+$/.test(publicUrl.replace(/\/$/, ""))) throw new Error("PUBLIC_URL must be like https://meet.example.com");
  if (production && !publicUrl.startsWith("https://")) throw new Error("PUBLIC_URL must use https in production (camera, mic and session cookies need it)");
  const lan = env.MEET_LAN === "1";
  const listenAll = production || lan;
  const announced = env.MEET_PUBLIC_IP ?? (lan ? lanIps()[0] : null);
  if (production && !announced) throw new Error("MEET_PUBLIC_IP is required in production (the address browsers reach the media port on)");
  const egress = Number(env.MEET_EGRESS_MBPS ?? DEFAULT_EGRESS_MBPS);
  if (!(egress > 0)) throw new Error("MEET_EGRESS_MBPS must be a positive number");
  return {
    production,
    mode,
    version: pkg.version,
    commit: env.GIT_SHA ?? null,
    port: Number(env.API_PORT ?? env.PORT ?? 3141),
    host: env.HOST ?? (production ? "0.0.0.0" : "127.0.0.1"),
    publicUrl: publicUrl?.replace(/\/$/, "") ?? null,
    allowedHosts: [...(publicUrl ? [new URL(publicUrl).host.toLowerCase()] : []), ...list(env.MEET_ALLOWED_HOSTS)],
    dataDir: env.MEET_DATA_DIR ?? fileURLToPath(new URL("../data", import.meta.url)),
    recordingsDir: env.MEET_RECORDINGS_DIR ?? null,
    databaseUrl: production ? require("DATABASE_URL") : env.DATABASE_URL ?? null,
    trustProxy: env.TRUST_PROXY === "1",
    staticDir: env.MEET_STATIC_DIR ?? (production ? fileURLToPath(new URL("../web/dist", import.meta.url)) : null),
    ice: parseIceEnv(env),
    turnPort: Number(env.MEET_TURN_PORT ?? 3478),
    lan,
    sfu: { port: Number(env.MEET_SFU_PORT ?? 3144), ips: [listenAll ? "0.0.0.0" : "127.0.0.1"], announced },
    egressMbps: egress,
    metricsToken: env.METRICS_TOKEN ?? null,
    ssoAllowPrivate: env.MEET_SSO_ALLOW_PRIVATE === "1" || mode === "self-hosted",
    ssoAllowHttp: !production && env.MEET_SSO_ALLOW_HTTP === "1",
    currency: env.BILLING_CURRENCY ?? "INR",
  };
}
