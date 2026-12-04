/*
 * HTTP plumbing: body readers, cookies, security headers, rate limits, static files.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { networkInterfaces } from "node:os";
import { SESSION_IDLE_MS } from "./accounts.js";

export const BODY_MAX = 16 * 1024;
export const COOKIE = "ym_session";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size <= limit) chunks.push(c);
    });
    req.on("end", () => (size > limit ? reject(new HttpError(413, "too large")) : resolve(Buffer.concat(chunks))));
    req.on("error", reject);
  });
}

export async function readJson(req, limit = BODY_MAX) {
  const buf = await readRaw(req, limit);
  let body;
  try {
    body = buf.length ? JSON.parse(buf) : {};
  } catch {
    throw new HttpError(400, "bad json");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "bad json");
  return body;
}

export function cookieValue(req, name = COOKIE) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) {
      try {
        return decodeURIComponent(v.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export const sessionCookie = (token) => `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Expires=${new Date(Date.now() + SESSION_IDLE_MS).toUTCString()}`;
export const clearedCookie = `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;

/* This machine's own names; anything else in Host is a DNS-rebinding attempt unless configured. */
export function allowedHostnames(extra = [], includeLocal = true) {
  const local = includeLocal
    ? Object.values(networkInterfaces()).flat().filter(Boolean).map((i) => (i.family === "IPv6" ? `[${i.address}]` : i.address))
    : [];
  return { names: new Set([...(includeLocal ? ["localhost", "127.0.0.1", "[::1]"] : []), ...local]), hosts: new Set(extra) };
}

export function hostAllowed(req, allowed) {
  const host = String(req.headers.host ?? "").toLowerCase();
  if (allowed.hosts.has(host)) return true;
  try {
    return allowed.names.has(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

export function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export function securityHeaders(https) {
  return {
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
    "cross-origin-opener-policy": "same-origin",
    "permissions-policy": "camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), picture-in-picture=(self), geolocation=(), payment=()",
    "content-security-policy": CSP,
    ...(https ? { "strict-transport-security": "max-age=31536000; includeSubDomains" } : {}),
  };
}

/* Fixed-window counters per key (IP + bucket). In memory: per server process. */
export function createRateLimiter() {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  }, 60_000);
  timer.unref();
  return {
    take(key, limit, windowMs, now = Date.now()) {
      const v = hits.get(key);
      if (!v || v.resetAt < now) {
        hits.set(key, { n: 1, resetAt: now + windowMs });
        return true;
      }
      v.n += 1;
      return v.n <= limit;
    },
    close: () => clearInterval(timer),
  };
}

export function clientIp(req, trustProxy) {
  if (trustProxy) {
    const fwd = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress ?? "unknown";
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".tflite": "application/octet-stream",
  ".binarypb": "application/octet-stream",
  ".data": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
};

/* Serves the built web app; unknown paths get index.html (client-side routes). */
export function serveStatic(dir, req, res, headers) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = normalize(join(dir, pathname));
  const inside = file.startsWith(dir.endsWith(sep) ? dir : dir + sep);
  const target = inside && existsSync(file) && statSync(file).isFile() ? file : join(dir, "index.html");
  const hashed = target.includes(`${sep}assets${sep}`);
  res.writeHead(200, {
    ...headers,
    "content-type": TYPES[extname(target)] ?? "application/octet-stream",
    "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
  });
  if (req.method === "HEAD") return res.end(), true;
  createReadStream(target).pipe(res);
  return true;
}
