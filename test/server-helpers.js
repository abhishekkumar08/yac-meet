import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { startServer } from "../server/app.js";

export const TEST_PASSWORD = "Meeting-Room-42";

export async function boot(opts = {}) {
  const dataDir = opts.dataDir ?? mkdtempSync(join(tmpdir(), "yac-meet-test-"));
  const server = await startServer({ port: 0, dataDir, ...opts });
  const base = `http://127.0.0.1:${server.port}`;
  const post = (path, body, cookie) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const signUp = async (email, name) => {
    const res = await post("/api/auth/signup", { email, name, password: TEST_PASSWORD });
    return res.headers.get("set-cookie")?.split(";")[0];
  };
  const hostCookie = await signUp("hana@example.test", "Hana");
  return {
    server,
    base,
    dataDir,
    hostCookie,
    signUp,
    post,
    api: (path, init) => fetch(base + path, init),
    create: async (body = {}, cookie = hostCookie) => (await post("/api/meetings", body, cookie)).json(),
    client: (opts) => client(`ws://127.0.0.1:${server.port}/ws`, opts),
    async stop() {
      await server.close();
      if (!opts.keep) rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export function client(url, { origin, headers } = {}) {
  const ws = new WebSocket(url, { ...(origin ? { origin } : {}), ...(headers ? { headers } : {}) });
  const inbox = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw);
    inbox.push(msg);
    for (const w of [...waiters]) if (w.pred(msg)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.resolve(msg);
    }
  });
  const opened = new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
    ws.once("unexpected-response", (req, res) => reject(new Error(`status ${res.statusCode}`)));
  });
  const closed = new Promise((resolve) => ws.once("close", resolve));
  return {
    ws,
    inbox,
    opened,
    closed,
    send: (msg) => ws.send(typeof msg === "string" ? msg : JSON.stringify(msg)),
    next(pred, ms = 2000) {
      const seen = inbox.find(pred);
      if (seen) {
        inbox.splice(inbox.indexOf(seen), 1);
        return Promise.resolve(seen);
      }
      return new Promise((resolve, reject) => {
        const w = { pred, resolve: (m) => (clearTimeout(timer), inbox.splice(inbox.indexOf(m), 1), resolve(m)) };
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1);
          reject(new Error("timed out waiting for message"));
        }, ms);
        waiters.push(w);
      });
    },
    close: () => ws.close(),
  };
}

export const isT = (t, extra = () => true) => (m) => m.t === t && extra(m);
export const stateWith = (n) => isT("state", (m) => m.room.participants.length === n);
