/*
 * The server: HTTP API, WebSocket signalling, media server, and (in production) the built web app.
 *
 *   request ─host check─► rate limit ─► CSRF (writes) ─► route ─► session ─► permission ─► handler
 *                                                                    │
 *                                     every query is scoped by the signed-in user's org_id
 */
import { createServer } from "node:http";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { can } from "../shared/roles.js";
import { openAccounts } from "./accounts.js";
import { openAudit } from "./audit.js";
import { openBilling } from "./billing/index.js";
import { openDb } from "./db.js";
import { allowedHostnames, clearedCookie, clientIp, cookieValue, createRateLimiter, hostAllowed, HttpError, originAllowed, readJson, securityHeaders, serveStatic, sessionCookie } from "./http.js";
import { createHub } from "./hub.js";
import { iceServersFor } from "./ice.js";
import { importLegacy } from "./legacy.js";
import { log, reportError } from "./log.js";
import { openMailer } from "./mailer.js";
import { createMetrics } from "./metrics.js";
import { openOrgs } from "./orgs.js";
import { openRecordings } from "./recordings.js";
import { openSso } from "./sso.js";
import { openStore } from "./store.js";
import { startSfu } from "./sfu.js";
import { startTurn } from "./turn.js";
import { masterKeys, openVault } from "./vault.js";
import { adminRoutes } from "./routes/admin.js";
import { coreRoutes } from "./routes/core.js";
import { joinPolicy } from "./policy.js";

export { HttpError };

export const PRODUCT = { name: "yac meet" };

const SWEEP_MS = 60 * 60 * 1000;
const AUTH_PATHS = /^\/api\/(auth\/|setup$|invites\/[^/]+\/accept$|sso\/)/;

/*
 * options: everything from loadConfig() plus, for tests and tools,
 *   db (an open database), clock, publicKeys (licence keys), turn / sfu overrides.
 */
export async function startServer(options) {
  const cfg = { mode: "hosted", host: "127.0.0.1", ice: { stunUrls: [], turnUrls: [], turnSecret: null, ttl: 43200, builtin: false }, allowedHosts: [], egressMbps: 300, currency: "INR", ...options };
  const clock = cfg.clock ?? { now: () => Date.now() };
  const metrics = createMetrics();
  const vault = openVault(cfg.keys ?? masterKeys({ dataDir: cfg.dataDir }));
  const ownDb = !cfg.db;
  const db = cfg.db ?? (await openDb({ url: cfg.databaseUrl, dir: cfg.databaseUrl ? undefined : join(cfg.dataDir, "pg") }));
  const recordingsDir = cfg.recordingsDir ?? join(cfg.dataDir, "recordings");

  const orgs = openOrgs(db);
  const accounts = openAccounts(db, vault, { clock, productName: PRODUCT.name });
  const store = openStore(db);
  const recordings = openRecordings(db, vault, recordingsDir);
  const audit = openAudit(db);
  const mailer = openMailer(db);
  const billing = openBilling(db, { mode: cfg.mode, currency: cfg.currency, publicKeys: cfg.publicKeys, clock });
  const publicUrlOf = (req) => cfg.publicUrl ?? `${req?.headers["x-forwarded-proto"] === "https" && cfg.trustProxy ? "https" : "http"}://${req?.headers.host ?? `127.0.0.1:${cfg.port}`}`;
  let lastHost = null;
  const sso = openSso(db, vault, { publicUrl: () => cfg.publicUrl ?? (lastHost ? `http://${lastHost}` : `http://127.0.0.1:${cfg.port}`), allowPrivate: !!cfg.ssoAllowPrivate, allowHttp: !!cfg.ssoAllowHttp, clock });

  const imported = await importLegacy({ db, vault, dataDir: cfg.dataDir, mode: cfg.mode, legacyKeys: cfg.legacyKeys, billing });
  if (imported) log("info", "imported legacy data", imported.counts);

  const turn = cfg.turn ?? (cfg.ice.builtin ? { port: cfg.turnPort ?? 3478, ips: ["127.0.0.1", ...(cfg.lan && cfg.sfu?.announced ? [cfg.sfu.announced] : [])] } : null);
  const relay = turn ? await startTurn(turn) : null;
  const sfu = await startSfu(cfg.sfu ?? {});
  const hub = createHub({
    store,
    sfu,
    iceFor: () => iceServersFor(cfg.ice, relay, clock.now()),
    joinPolicy: (meeting, user) => joinPolicy({ orgs, billing, meeting, user }),
    egressMbps: cfg.egressMbps,
    metrics,
  });

  const limiter = createRateLimiter();
  const allowed = allowedHostnames(cfg.allowedHosts, !cfg.production || cfg.allowedHosts.length === 0);
  const https = cfg.publicUrl?.startsWith("https:");
  const baseHeaders = securityHeaders(https);

  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  wss.on("connection", (ws, req, user) => {
    ws.user = user && !user.passwordExpired ? user : null;
    hub.handleConnection(ws);
  });

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { ...baseHeaders, "content-type": "application/json", "cache-control": "no-store", ...headers });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };

  /* Shared helpers handed to the route modules. */
  const svc = {
    cfg,
    clock,
    db,
    vault,
    orgs,
    accounts,
    store,
    recordings,
    audit,
    mailer,
    billing,
    sso,
    hub,
    sfu,
    relay,
    metrics,
    send,
    product: PRODUCT,
    baseHeaders,
    publicUrlOf,
    signedIn: (res, status, { user, token }, extra = {}) => send(res, status, { user, ...extra }, { "set-cookie": sessionCookie(token) }),
    clearedCookie,
    needUser(ctx) {
      if (!ctx.user) throw new HttpError(401, "sign_in");
      return ctx.user;
    },
    async org(ctx) {
      ctx.orgCache ??= await orgs.get(svc.needUser(ctx).orgId);
      return ctx.orgCache;
    },
    async access(ctx) {
      ctx.accessCache ??= await billing.access(await svc.org(ctx));
      return ctx.accessCache;
    },
    async writable(ctx) {
      const a = await svc.access(ctx);
      if (a.readOnly) throw new HttpError(403, "read_only");
      return a;
    },
    record: (ctx, action, target = null, meta = {}) => audit.record(ctx.user.orgId, ctx.user.id, action, target, meta),
  };

  const routes = [...coreRoutes(svc), ...adminRoutes(svc)];

  async function route(req, res) {
    const url = new URL(req.url, "http://x");
    const write = req.method !== "GET" && req.method !== "HEAD";
    const ip = clientIp(req, cfg.trustProxy);
    if (write && (!originAllowed(req) || req.headers["sec-fetch-site"] === "cross-site")) throw new HttpError(403, "forbidden");
    if (AUTH_PATHS.test(url.pathname) && !limiter.take(`auth:${ip}`, 20, 60_000)) throw new HttpError(429, "rate_limited");
    if (write && !url.pathname.endsWith("/chunks") && !limiter.take(`write:${ip}`, 120, 60_000)) throw new HttpError(429, "rate_limited");
    for (const [method, pattern, handler, opts = {}] of routes) {
      const match = req.method === method && url.pathname.match(pattern);
      if (!match) continue;
      const type = req.headers["content-type"] ?? "";
      const bodyType = opts.raw ?? /^application\/json\b/;
      if (write && !bodyType.test(type)) throw new HttpError(415, "wrong_type");
      const user = await accounts.session(cookieValue(req));
      if (user?.passwordExpired && !opts.expiredOk) throw new HttpError(403, "password_expired");
      const ctx = { req, res, url, ip, user, body: write && !opts.raw ? await readJson(req, opts.bodyMax) : {} };
      if (opts.perm) {
        svc.needUser(ctx);
        if (!can(user.role, opts.perm)) throw new HttpError(403, "forbidden");
      }
      const out = await handler(ctx, ...match.slice(1).map((m) => (m === undefined ? m : decodeURIComponent(m))));
      if (!res.headersSent && out !== undefined) send(res, 200, out, user ? { "set-cookie": sessionCookie(cookieValue(req)) } : {});
      return;
    }
    if (cfg.staticDir && !url.pathname.startsWith("/api/") && serveStatic(cfg.staticDir, req, res, baseHeaders)) return;
    throw new HttpError(404, "not_found");
  }

  const handler = (req, res) => {
    if (!hostAllowed(req, allowed)) return send(res, 403, { error: "forbidden" });
    lastHost = req.headers.host;
    const started = process.hrtime.bigint();
    res.on("finish", () => {
      const group = (new URL(req.url, "http://x").pathname.match(/^\/(api\/[a-z]+|[a-z]+)/)?.[1] ?? "static").replace("/", "_");
      metrics.inc("http_requests_total", { group, status: `${String(res.statusCode)[0]}xx` });
      if (res.statusCode >= 500) log("warn", "request failed", { method: req.method, group, status: res.statusCode, ms: Number(process.hrtime.bigint() - started) / 1e6 });
    });
    route(req, res).catch((err) => {
      if (res.headersSent) return res.destroy();
      send(res, err.status ?? 500, { error: err.status ? err.message : "server_error" });
      if (!err.status) reportError(err, { method: req.method, path: new URL(req.url, "http://x").pathname.replace(/[0-9a-f-]{36}|[a-z]{5}-[a-z]{5}|[a-z]{3}-[a-z]{4}-[a-z]{3}/g, ":id") });
    });
  };

  const server = createServer(handler);
  server.on("upgrade", async (req, socket, head) => {
    const ip = clientIp(req, cfg.trustProxy);
    if (new URL(req.url, "http://x").pathname !== "/ws" || !hostAllowed(req, allowed) || !originAllowed(req) || !limiter.take(`ws:${ip}`, 30, 60_000)) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    try {
      const user = await accounts.session(cookieValue(req));
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req, user));
    } catch (err) {
      reportError(err, { where: "upgrade" });
      socket.destroy();
    }
  });

  async function sweep() {
    try {
      await recordings.sweep(clock.now());
      await audit.sweep(clock.now());
      await mailer.sweep(clock.now());
      await billing.renew();
      for (const id of await orgs.dueForPurge(clock.now())) {
        await recordings.eraseWhere("org_id", id);
        await orgs.purge(id);
        log("info", "org purged after grace period", { org: id });
      }
    } catch (err) {
      reportError(err, { where: "sweep" });
    }
  }
  await sweep();
  const sweepTimer = setInterval(sweep, SWEEP_MS);
  sweepTimer.unref();

  await new Promise((resolve) => server.listen(cfg.port, cfg.host, resolve));
  const port = server.address().port;
  cfg.port = port;
  return {
    port,
    hub,
    sfu,
    db,
    accounts,
    recordings,
    store,
    orgs,
    billing,
    audit,
    vault,
    sweep,
    close: () =>
      new Promise((resolve) => {
        hub.shutdown();
        hub.close();
        limiter.close();
        clearInterval(sweepTimer);
        relay?.stop();
        sfu.close();
        for (const ws of wss.clients) ws.terminate();
        server.close(async () => {
          if (ownDb) await db.close().catch(() => {});
          resolve();
        });
        server.closeAllConnections?.();
      }),
  };
}
