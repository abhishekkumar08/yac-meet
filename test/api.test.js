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

  test("create returns a code and a host key; only a hash of the key is stored", async () => {
    const m = await s.create({ title: "  Weekly sync  " });
    assert.match(m.code, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
    assert.equal(m.title, "Weekly sync");
    assert.ok(m.hostKey.length >= 32);
    const file = readFileSync(join(s.dataDir, "meetings.json"), "utf8");
    assert.equal(file.includes(m.hostKey), false);
    assert.equal(file.includes(m.code), true);
  });

  test("get returns public details and live count; unknown code is 404", async () => {
    const m = await s.create({ startsAt: "2026-11-01T10:00:00.000Z" });
    const res = await s.api(`/api/meetings/${m.code}`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { code: m.code, title: "Meeting", startsAt: "2026-11-01T10:00:00.000Z", live: false, count: 0, waitingRoom: false });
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
    const res = await s.api("/api/meetings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ startsAt: "soon" }) });
    assert.equal(res.status, 400);
  });

  test("bodies over 4 KB are refused and bad JSON is a 400", async () => {
    const big = await s.api("/api/meetings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "x".repeat(5000) }) });
    assert.equal(big.status, 413);
    const bad = await s.api("/api/meetings", { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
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
  const s = await boot();
  const m = await s.create({ title: "Keep me" });
  await s.server.close();
  const again = await startServer({ port: 0, dataDir: s.dataDir });
  const res = await fetch(`http://127.0.0.1:${again.port}/api/meetings/${m.code}`);
  assert.equal((await res.json()).title, "Keep me");
  await again.close();
});
