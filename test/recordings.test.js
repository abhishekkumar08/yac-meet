import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { boot, isT } from "./server-helpers.js";

const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
const DAY = 24 * 60 * 60 * 1000;

let s;
before(async () => (s = await boot()));
after(() => s.stop());

const raw = (path, body, cookie, type = "application/octet-stream") => s.api(path, { method: "POST", headers: { "content-type": type, origin: s.base, cookie }, body });
const get = (path, cookie) => s.api(path, { headers: cookie ? { cookie } : {} });

/* Host joins their own meeting and turns recording on, as the app does before uploading. */
async function recordingRoom() {
  const m = await s.create({ title: "Design review" });
  const host = s.client({ headers: { cookie: s.hostCookie } });
  await host.opened;
  host.send({ t: "join", code: m.code, clientId: `c-${m.code}`, name: "Hana" });
  await host.next(isT("joined"));
  host.send({ t: "act", action: { type: "record", on: true } });
  await host.next(isT("state", (x) => x.room.recording));
  return { m, host };
}

describe("recordings", () => {
  test("only the signed-in person who is recording can start an upload", async () => {
    const { m, host } = await recordingRoom();
    assert.equal((await s.post("/api/recordings", { code: m.code, mime: "video/webm" })).status, 401);
    const other = await s.signUp("rec-other@example.test", "Other");
    assert.equal((await s.post("/api/recordings", { code: m.code, mime: "video/webm" }, other)).status, 403);
    assert.equal((await s.post("/api/recordings", { code: m.code, mime: "video/x-msvideo" }, s.hostCookie)).status, 415);
    assert.equal((await s.post("/api/recordings", { code: m.code, mime: "video/webm" }, s.hostCookie)).status, 201);
    host.close();
  });

  test("chunks are checked, stored encrypted, and play back byte for byte for the owner only", async () => {
    const { m, host } = await recordingRoom();
    const { id } = await (await s.post("/api/recordings", { code: m.code, mime: "video/webm" }, s.hostCookie)).json();
    assert.equal((await raw(`/api/recordings/${id}/chunks`, Buffer.from("not a video"), s.hostCookie)).status, 415);
    assert.equal((await raw(`/api/recordings/${id}/chunks`, WEBM, s.hostCookie, "application/json")).status, 415);
    assert.equal((await raw(`/api/recordings/${id}/chunks`, WEBM, s.hostCookie)).status, 204);
    assert.equal((await raw(`/api/recordings/${id}/chunks`, Buffer.from("more-bytes"), s.hostCookie)).status, 204);
    assert.equal((await s.post(`/api/recordings/${id}/finish`, { durationMs: 4200 }, s.hostCookie)).status, 200);

    const list = await (await get("/api/recordings", s.hostCookie)).json();
    const rec = list.find((r) => r.id === id);
    assert.deepEqual([rec.title, rec.done, rec.durationMs, rec.size], ["Design review", true, 4200, WEBM.length + 10]);
    assert.equal("key" in rec, false);

    const file = await get(`/api/recordings/${id}/file`, s.hostCookie);
    assert.equal(file.headers.get("content-type"), "video/webm");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), Buffer.concat([WEBM, Buffer.from("more-bytes")]));
    assert.equal(readFileSync(join(s.dataDir, "recordings", `${id}.bin`)).includes(Buffer.from("more-bytes")), false);

    const stranger = await s.signUp("rec-stranger@example.test", "Stranger");
    assert.equal((await get(`/api/recordings/${id}/file`, stranger)).status, 404);
    assert.equal((await raw(`/api/recordings/${id}/chunks`, WEBM, stranger)).status, 404);
    host.close();
  });

  test("oversize chunks are refused", async () => {
    const { m, host } = await recordingRoom();
    const { id } = await (await s.post("/api/recordings", { code: m.code, mime: "video/webm" }, s.hostCookie)).json();
    const big = Buffer.concat([WEBM, Buffer.alloc(8 * 1024 * 1024)]);
    assert.equal((await raw(`/api/recordings/${id}/chunks`, big, s.hostCookie)).status, 413);
    host.close();
  });

  test("delete erases the recording and its key", async () => {
    const { m, host } = await recordingRoom();
    const { id } = await (await s.post("/api/recordings", { code: m.code, mime: "video/webm" }, s.hostCookie)).json();
    await raw(`/api/recordings/${id}/chunks`, WEBM, s.hostCookie);
    const del = await s.api(`/api/recordings/${id}`, { method: "DELETE", headers: { "content-type": "application/json", origin: s.base, cookie: s.hostCookie } });
    assert.equal(del.status, 204);
    assert.equal(existsSync(join(s.dataDir, "recordings", `${id}.bin`)), false);
    assert.equal((await get(`/api/recordings/${id}/file`, s.hostCookie)).status, 404);
    host.close();
  });

  test("recordings expire after 30 days", async () => {
    const { m, host } = await recordingRoom();
    const { id } = await (await s.post("/api/recordings", { code: m.code, mime: "video/webm" }, s.hostCookie)).json();
    s.server.recordings.sweep(Date.now() + 31 * DAY);
    assert.equal((await get(`/api/recordings/${id}/file`, s.hostCookie)).status, 404);
    host.close();
  });

  test("malformed ids are simply not found", async () => {
    assert.equal((await get("/api/recordings/..%2F..%2Fkeys%2Fmaster.key/file", s.hostCookie)).status, 404);
  });
});
