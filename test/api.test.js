import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../server/app.js";
import { boot } from "./server-helpers.js";

describe("meetings API", () => {
  let s;
  before(async () => (s = await boot()));
  after(() => s.stop());

  test("create needs a signed-in account and stores meetings encrypted", async () => {
    const m = await s.create({ title: "  Weekly sync  " });
    assert.match(m.code, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
    assert.equal(m.title, "Weekly sync");
    assert.equal("hostKey" in m, false);
    const file = readFileSync(join(s.dataDir, "meetings.json"), "utf8");
    assert.equal(file.includes(m.code), false);
    assert.equal(file.includes("Weekly sync"), false);
    assert.equal((await s.post("/api/meetings", {})).status, 401);
  });

  test("each account has one personal room; asking again returns the same one", async () => {
    const cookie = await s.signUp("pr@example.test", "Pr");
    const a = await s.create({ personal: true }, cookie);
    const b = await s.create({ personal: true }, cookie);
    assert.equal(a.code, b.code);
    assert.equal(a.personal, true);
    assert.equal(a.title, "Pr's room");
  });

  test("mine lists only my meetings; owners can delete theirs and nobody else can", async () => {
    const mine = await s.create({ title: "Mine" });
    const other = await s.signUp("bo@example.test", "Bo");
    const theirs = await s.create({ title: "Theirs" }, other);
    const list = await (await s.api("/api/meetings/mine", { headers: { cookie: s.hostCookie } })).json();
    assert.ok(list.some((x) => x.code === mine.code));
    assert.equal(list.some((x) => x.code === theirs.code), false);
    const del = (code, cookie) => s.api(`/api/meetings/${code}`, { method: "DELETE", headers: { cookie, origin: s.base, "content-type": "application/json" } });
    assert.equal((await del(theirs.code, s.hostCookie)).status, 404);
    assert.equal((await del(mine.code, s.hostCookie)).status, 204);
    assert.equal((await s.api(`/api/meetings/${mine.code}`)).status, 404);
  });

  test("get returns public details and live count; unknown code is 404", async () => {
    const m = await s.create({ startsAt: "2026-11-01T10:00:00.000Z" });
    const res = await s.api(`/api/meetings/${m.code}`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { code: m.code, title: "Meeting", startsAt: "2026-11-01T10:00:00.000Z", personal: false, live: false, count: 0, waitingRoom: false, owned: false });
    assert.equal((await s.api("/api/meetings/zzz-zzzz-zzz")).status, 404);
    assert.equal((await s.api("/api/meetings/not-a-code")).status, 404);
  });

  test("list returns the requested meetings that exist", async () => {
    const a = await s.create({ title: "A" });
    const res = await s.api(`/api/meetings?codes=${a.code},zzz-zzzz-zzz`);
    assert.deepEqual((await res.json()).map((m) => m.title), ["A"]);
  });

  test("titles are capped at 120 chars and bad start times rejected", async () => {
    assert.equal((await s.create({ title: "x".repeat(200) })).title.length, 120);
    assert.equal((await s.post("/api/meetings", { startsAt: "soon" }, s.hostCookie)).status, 400);
  });

  test("bodies over 4 KB are refused and bad JSON is a 400", async () => {
    assert.equal((await s.post("/api/meetings", { title: "x".repeat(5000) }, s.hostCookie)).status, 413);
    const bad = await s.api("/api/meetings", { method: "POST", headers: { "content-type": "application/json", origin: s.base, cookie: s.hostCookie }, body: "{" });
    assert.equal(bad.status, 400);
  });

  test("requests for a hostname that isn't this machine are refused", async () => {
    const { request } = await import("node:http");
    const status = await new Promise((resolve) => {
      const req = request({ host: "127.0.0.1", port: new URL(s.base).port, path: "/api/health", headers: { host: "evil.example" } }, (res) => resolve(res.statusCode));
      req.end();
    });
    assert.equal(status, 403);
  });

  test("health answers", async () => {
    assert.deepEqual(await (await s.api("/api/health")).json(), { ok: true });
  });
});

test("meetings survive a restart", async () => {
  const s = await boot({ keep: true });
  const m = await s.create({ title: "Keep me" });
  await s.server.close();
  const again = await startServer({ port: 0, dataDir: s.dataDir });
  const res = await fetch(`http://127.0.0.1:${again.port}/api/meetings/${m.code}`);
  assert.equal((await res.json()).title, "Keep me");
  await again.close();
});
