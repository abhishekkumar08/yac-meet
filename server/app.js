import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { WebSocketServer } from "ws";
import { parseCode } from "../shared/codes.js";
import { openAccounts, SESSION_IDLE_MS } from "./accounts.js";
import { createHub } from "./hub.js";
import { openStore } from "./store.js";
import { startSfu } from "./sfu.js";
import { startTurn } from "./turn.js";
import { openVault } from "./vault.js";
import { MAX_CHUNK, MIME_TYPES, openRecordings } from "./recordings.js";
import { calendarFeed } from "./ics.js";

const BODY_MAX = 4096;
const COOKIE = "ym_session";

/* This machine's own names: anything else in Host is a DNS-rebinding attempt. */
function localHostnames() {
  const ips = Object.values(networkInterfaces()).flat().filter(Boolean).map((i) => (i.family === "IPv6" ? `[${i.address}]` : i.address));
  return new Set(["localhost", "127.0.0.1", "[::1]", ...ips]);
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readRaw(req, limit) {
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

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size <= BODY_MAX) chunks.push(c);
    });
    req.on("end", () => {
      if (size > BODY_MAX) return reject(new HttpError(413, "too large"));
      let body;
      try {
        body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
      } catch {
        return reject(new HttpError(400, "bad json"));
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) return reject(new HttpError(400, "bad json"));
      resolve(body);
    });
    req.on("error", reject);
  });
}

export function cookieValue(req, name = COOKIE) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

const sessionCookie = (token) => `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Expires=${new Date(Date.now() + SESSION_IDLE_MS).toUTCString()}`;
const clearedCookie = `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;

function hostAllowed(req, names) {
  try {
    return names.has(new URL(`http://${req.headers.host}`).hostname);
  } catch {
    return false;
  }
}

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function startsAtFrom(value) {
  if (value == null) return null;
  const d = new Date(value);
  if (typeof value !== "string" || Number.isNaN(d.getTime())) throw new HttpError(400, "bad startsAt");
  return d.toISOString();
}

export async function startServer({ port, host = "127.0.0.1", dataDir, turn: turnOptions, sfu: sfuOptions = {} }) {
  const vault = openVault(dataDir);
  const store = openStore(dataDir, vault);
  const accounts = openAccounts(dataDir);
  const recordings = openRecordings(dataDir, vault);
  recordings.sweep();
  const sweepTimer = setInterval(() => recordings.sweep(), 60 * 60 * 1000);
  sweepTimer.unref();
  const names = localHostnames();
  const turn = turnOptions ? await startTurn(turnOptions) : null;
  const sfu = await startSfu(sfuOptions);
  const hub = createHub({ store, sfu, ice: { iceServers: turn?.iceServers ?? [] } });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  wss.on("connection", (ws, req) => {
    const user = accounts.session(cookieValue(req));
    ws.user = user && !user.passwordExpired ? user : null;
    hub.handleConnection(ws);
  });

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };

  const publicMeeting = (m, user) => {
    const { count, waitingRoom } = hub.liveInfo(m.code);
    return { code: m.code, title: m.title, startsAt: m.startsAt, personal: !!m.personal, live: count > 0, count, waitingRoom, owned: !!user && m.ownerId === user.id };
  };

  const needUser = (ctx) => {
    if (!ctx.user) throw new HttpError(401, "sign_in");
    return ctx.user;
  };

  const signedIn = (res, status, { user, token }) => send(res, status, { user }, { "set-cookie": sessionCookie(token) });

  /* [method, path pattern, handler(ctx, ...captures)] */
  const routes = [
    ["GET", /^\/api\/health$/, () => ({ ok: true })],

    ["POST", /^\/api\/auth\/signup$/, async ({ body, res }) => {
      const out = await accounts.signUp(body);
      if (out.error) throw new HttpError(out.error === "email_taken" ? 409 : 400, out.error);
      return signedIn(res, 201, await accounts.signIn({ email: body.email, password: body.password }));
    }],
    ["POST", /^\/api\/auth\/signin$/, async ({ body, res }) => {
      const out = await accounts.signIn(body);
      if (out.error) throw new HttpError(out.error === "locked" ? 429 : 401, out.error);
      return signedIn(res, 200, out);
    }],
    ["POST", /^\/api\/auth\/signout$/, ({ req, res }) => {
      accounts.signOut(cookieValue(req));
      send(res, 204, undefined, { "set-cookie": clearedCookie });
    }, { expiredOk: true }],

    ["GET", /^\/api\/me$/, (ctx) => ({ user: needUser(ctx) }), { expiredOk: true }],
    ["PATCH", /^\/api\/me$/, (ctx) => {
      const out = accounts.rename(needUser(ctx).id, ctx.body.name);
      if (out.error) throw new HttpError(400, out.error);
      return out;
    }],
    ["POST", /^\/api\/me\/password$/, async (ctx) => {
      const out = await accounts.changePassword(needUser(ctx).id, ctx.body.current, ctx.body.next);
      if (out.error) throw new HttpError(400, out.error);
      send(ctx.res, 204, undefined, { "set-cookie": clearedCookie });
    }, { expiredOk: true }],
    ["POST", /^\/api\/me\/totp\/begin$/, (ctx) => {
      const out = accounts.beginTotp(needUser(ctx).id);
      if (out.error) throw new HttpError(400, out.error);
      return out;
    }],
    ["POST", /^\/api\/me\/totp\/confirm$/, (ctx) => {
      const out = accounts.confirmTotp(needUser(ctx).id, ctx.body.code);
      if (out.error) throw new HttpError(400, out.error);
      return out;
    }],
    ["POST", /^\/api\/me\/totp\/disable$/, (ctx) => {
      const out = accounts.disableTotp(needUser(ctx).id, ctx.body.code);
      if (out.error) throw new HttpError(400, out.error);
      return out;
    }],
    ["POST", /^\/api\/me\/feed$/, (ctx) => {
      const token = accounts.newFeedToken(needUser(ctx).id);
      const origin = ctx.req.headers.origin ?? `http://${ctx.req.headers.host}`;
      return { url: `${origin}/api/calendar/${token}.ics` };
    }],
    ["GET", /^\/api\/calendar\/([A-Za-z0-9_-]+)\.ics$/, ({ res, req }, token) => {
      const user = accounts.userByFeedToken(token);
      if (!user) throw new HttpError(404, "not_found");
      const origin = `http://${req.headers.host}`;
      res.writeHead(200, { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-store" });
      res.end(calendarFeed(store.ownedBy(user.id).filter((m) => m.startsAt), origin));
    }],

    ["POST", /^\/api\/meetings$/, (ctx) => {
      const user = needUser(ctx);
      const { title: raw, startsAt, personal } = ctx.body;
      const fallback = personal === true ? `${user.name}'s room` : "Meeting";
      const title = typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 120) : fallback;
      const meeting = store.create({ title, startsAt: personal === true ? null : startsAtFrom(startsAt), ownerId: user.id, personal: personal === true });
      return send(ctx.res, 201, publicMeeting(meeting, user));
    }],
    ["GET", /^\/api\/meetings\/mine$/, (ctx) => store.ownedBy(needUser(ctx).id).map((m) => publicMeeting(m, ctx.user))],
    ["GET", /^\/api\/meetings$/, ({ url, user }) => {
      const codes = (url.searchParams.get("codes") ?? "").split(",").map(parseCode).filter(Boolean).slice(0, 100);
      return codes.map((c) => store.get(c)).filter(Boolean).map((m) => publicMeeting(m, user));
    }],
    ["GET", /^\/api\/meetings\/([^/]+)$/, ({ user }, code) => {
      const m = store.get(parseCode(decodeURIComponent(code)));
      if (!m) throw new HttpError(404, "not_found");
      return publicMeeting(m, user);
    }],
    ["POST", /^\/api\/recordings$/, (ctx) => {
      const user = needUser(ctx);
      const meeting = store.get(parseCode(String(ctx.body.code ?? "")));
      if (!meeting || hub.recorderUserId(meeting.code) !== user.id) throw new HttpError(403, "forbidden");
      if (!MIME_TYPES.has(ctx.body.mime)) throw new HttpError(415, "bad_type");
      return send(ctx.res, 201, recordings.create({ ownerId: user.id, code: meeting.code, title: meeting.title, mime: ctx.body.mime }));
    }],
    ["POST", /^\/api\/recordings\/([^/]+)\/chunks$/, async (ctx, id) => {
      const user = needUser(ctx);
      const out = recordings.append(id, user.id, await readRaw(ctx.req, MAX_CHUNK + 1));
      if (!out) throw new HttpError(404, "not_found");
      if (out === "too_large") throw new HttpError(413, "too large");
      if (out === "bad_type") throw new HttpError(415, "bad_type");
      send(ctx.res, 204);
    }, { raw: true }],
    ["POST", /^\/api\/recordings\/([^/]+)\/finish$/, (ctx, id) => {
      const rec = recordings.finish(id, needUser(ctx).id, ctx.body.durationMs);
      if (!rec) throw new HttpError(404, "not_found");
      return rec;
    }],
    ["GET", /^\/api\/recordings$/, (ctx) => recordings.list(needUser(ctx).id)],
    ["GET", /^\/api\/recordings\/([^/]+)\/file$/, (ctx, id) => {
      const rec = recordings.open(id, needUser(ctx).id);
      if (!rec) throw new HttpError(404, "not_found");
      const disposition = ctx.url.searchParams.get("download") === "1" ? "attachment" : "inline";
      ctx.res.writeHead(200, { "content-type": rec.mime, "content-length": rec.size, "cache-control": "no-store", "content-disposition": `${disposition}; filename="recording-${id.slice(0, 8)}.webm"` });
      try {
        for (const chunk of rec.chunks()) ctx.res.write(chunk);
        ctx.res.end();
      } catch {
        ctx.res.destroy();
      }
    }],
    ["DELETE", /^\/api\/recordings\/([^/]+)$/, (ctx, id) => {
      if (!recordings.remove(id, needUser(ctx).id)) throw new HttpError(404, "not_found");
      send(ctx.res, 204);
    }],

    ["DELETE", /^\/api\/meetings\/([^/]+)$/, (ctx, code) => {
      if (!store.remove(parseCode(decodeURIComponent(code)), needUser(ctx).id)) throw new HttpError(404, "not_found");
      send(ctx.res, 204);
    }],
  ];

  async function route(req, res) {
    const url = new URL(req.url, "http://x");
    const write = req.method !== "GET" && req.method !== "HEAD";
    if (write && (!originAllowed(req) || req.headers["sec-fetch-site"] === "cross-site")) throw new HttpError(403, "forbidden");
    for (const [method, pattern, handler, opts = {}] of routes) {
      const match = req.method === method && url.pathname.match(pattern);
      if (!match) continue;
      const type = req.headers["content-type"] ?? "";
      if (write && !(opts.raw ? /^application\/octet-stream\b/ : /^application\/json\b/).test(type)) throw new HttpError(415, "wrong_type");
      const user = accounts.session(cookieValue(req));
      if (user?.passwordExpired && !opts.expiredOk) throw new HttpError(403, "password_expired");
      const ctx = { req, res, url, user, body: write && !opts.raw ? await readJson(req) : {} };
      const out = await handler(ctx, ...match.slice(1));
      if (!res.headersSent && out !== undefined) send(res, 200, out, user ? { "set-cookie": sessionCookie(cookieValue(req)) } : {});
      return;
    }
    throw new HttpError(404, "not_found");
  }

  const handler = (req, res) => {
    if (!hostAllowed(req, names)) return send(res, 403, { error: "forbidden" });
    route(req, res).catch((err) => {
      if (res.headersSent) return;
      send(res, err.status ?? 500, { error: err.status ? err.message : "server_error" });
      if (!err.status) console.error(`yac meet: ${req.method} ${JSON.stringify(new URL(req.url, "http://x").pathname)} failed: ${err.name}`);
    });
  };

  const server = createServer(handler);
  server.on("upgrade", (req, socket, head) => {
    if (new URL(req.url, "http://x").pathname !== "/ws" || !hostAllowed(req, names) || !originAllowed(req)) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  await new Promise((resolve) => server.listen(port, host, resolve));
  return {
    port: server.address().port,
    hub,
    sfu,
    accounts,
    recordings,
    store,
    vault,
    close: () =>
      new Promise((resolve) => {
        hub.close();
        clearInterval(sweepTimer);
        turn?.stop();
        sfu.close();
        for (const ws of wss.clients) ws.terminate();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
