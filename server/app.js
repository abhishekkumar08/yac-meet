import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { WebSocketServer } from "ws";
import { parseCode } from "../shared/codes.js";
import { createHub } from "./hub.js";
import { openStore } from "./store.js";
import { startTurn } from "./turn.js";

const BODY_MAX = 4096;
/* This machine's own names: anything else in Host is a DNS-rebinding attempt. */
function localHostnames() {
  const ips = Object.values(networkInterfaces()).flat().filter(Boolean).map((i) => (i.family === "IPv6" ? `[${i.address}]` : i.address));
  return new Set(["localhost", "127.0.0.1", "[::1]", ...ips]);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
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
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {});
      } catch {
        reject(new HttpError(400, "bad json"));
      }
    });
    req.on("error", reject);
  });
}

function publicMeeting(m, hub) {
  const { count, waitingRoom } = hub.liveInfo(m.code);
  return { code: m.code, title: m.title, startsAt: m.startsAt, live: count > 0, count, waitingRoom };
}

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

export async function startServer({ port, host = "127.0.0.1", dataDir, turn: turnOptions }) {
  const store = openStore(dataDir);
  const names = localHostnames();
  const turn = turnOptions ? await startTurn(turnOptions) : null;
  const hub = createHub({ store, ice: { iceServers: turn?.iceServers ?? [] } });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  wss.on("connection", (ws) => hub.handleConnection(ws));

  const json = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };

  async function route(req, res) {
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && url.pathname === "/api/health") return json(res, 200, { ok: true });

    if (req.method === "POST" && url.pathname === "/api/meetings") {
      const body = await readJson(req);
      const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "Meeting";
      let startsAt = null;
      if (body.startsAt != null) {
        const d = new Date(body.startsAt);
        if (typeof body.startsAt !== "string" || Number.isNaN(d.getTime())) throw new HttpError(400, "bad startsAt");
        startsAt = d.toISOString();
      }
      const { meeting, hostKey } = store.create({ title, startsAt });
      return json(res, 201, { ...publicMeeting(meeting, hub), hostKey });
    }

    if (req.method === "GET" && url.pathname === "/api/meetings") {
      const codes = (url.searchParams.get("codes") ?? "").split(",").map(parseCode).filter(Boolean).slice(0, 100);
      return json(res, 200, codes.map((c) => store.get(c)).filter(Boolean).map((m) => publicMeeting(m, hub)));
    }

    const one = url.pathname.match(/^\/api\/meetings\/([^/]+)$/);
    if (req.method === "GET" && one) {
      const m = store.get(parseCode(decodeURIComponent(one[1])));
      return m ? json(res, 200, publicMeeting(m, hub)) : json(res, 404, { error: "not_found" });
    }

    json(res, 404, { error: "not_found" });
  }

  const handler = (req, res) => {
    if (!hostAllowed(req, names)) return json(res, 403, { error: "forbidden" });
    route(req, res).catch((err) => {
      if (res.headersSent) return;
      json(res, err.status ?? 500, { error: err.status ? err.message : "server_error" });
      if (!err.status) console.error(err);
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
    close: () =>
      new Promise((resolve) => {
        hub.close();
        turn?.stop();
        for (const ws of wss.clients) ws.terminate();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
