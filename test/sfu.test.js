import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { boot, isT, stateWith } from "./server-helpers.js";

let s;
before(async () => (s = await boot()));
after(() => s.stop());

let seq = 0;
async function ask(c, op, data = {}) {
  const id = ++seq;
  c.send({ t: "sfu", id, op, data });
  return c.next(isT("sfu", (m) => m.id === id));
}

async function room({ waitingRoom = false } = {}) {
  const m = await s.create();
  const host = s.client({ headers: { cookie: s.hostCookie } });
  await host.opened;
  host.send({ t: "join", code: m.code, clientId: `h-${m.code}`, name: "Hana" });
  const hj = await host.next(isT("joined"));
  if (waitingRoom) {
    host.send({ t: "act", action: { type: "settings", waitingRoom: true } });
    await host.next(isT("state", (x) => x.room.settings.waitingRoom));
  }
  const guest = s.client();
  await guest.opened;
  guest.send({ t: "join", code: m.code, clientId: `g-${m.code}`, name: "Gus" });
  return { m, host, guest, hostId: hj.you };
}

describe("media server signalling", () => {
  test("admitted people get the router's codecs; nothing works before joining media", async () => {
    const { host, guest } = await room();
    const gj = await guest.next(isT("joined"));
    assert.equal((await ask(guest, "transport", { direction: "send" })).error, "not_joined");
    const res = await ask(guest, "join");
    assert.equal(res.ok, true);
    const mimes = res.data.rtpCapabilities.codecs.map((c) => c.mimeType);
    assert.ok(mimes.includes("audio/opus") && mimes.includes("video/VP8"));
    assert.deepEqual(res.data.producers, []);
    assert.ok(s.server.sfu.keyOf(gj.you).endsWith(":main"));
    host.close();
    guest.close();
  });

  test("people still waiting can't use media", async () => {
    const { host, guest } = await room({ waitingRoom: true });
    await guest.next(isT("waiting"));
    assert.deepEqual(await ask(guest, "join"), { t: "sfu", id: seq, ok: false, error: "forbidden" });
    host.close();
    guest.close();
  });

  test("transports come back with ICE candidates on the shared media port", async () => {
    const { host, guest } = await room();
    await guest.next(isT("joined"));
    await ask(guest, "join");
    const { data } = await ask(guest, "transport", { direction: "send" });
    assert.ok(data.iceParameters.usernameFragment);
    const protocols = data.iceCandidates.map((c) => c.protocol).sort();
    assert.deepEqual(protocols, ["tcp", "udp"]);
    assert.ok(data.iceCandidates.every((c) => c.port > 0 && c.address === "127.0.0.1"));
    assert.equal((await ask(guest, "transport", { direction: "sideways" })).error, "invalid");
    host.close();
    guest.close();
  });

  test("producing checks the source: kind must match and only the presenter may send a screen", async () => {
    const { host, guest } = await room();
    await guest.next(isT("joined"));
    await ask(guest, "join");
    const { data: t } = await ask(guest, "transport", { direction: "send" });
    assert.equal((await ask(guest, "produce", { transportId: t.id, source: "mic", kind: "video", rtpParameters: {} })).error, "invalid");
    assert.equal((await ask(guest, "produce", { transportId: t.id, source: "screen", kind: "video", rtpParameters: {} })).error, "forbidden");
    assert.equal((await ask(guest, "consume", { producerId: "nope", rtpCapabilities: {} })).error, "not_found");
    host.close();
    guest.close();
  });

  test("moving to a breakout room resets the media session; leaving closes it", async () => {
    const { host, guest } = await room();
    const gj = await guest.next(isT("joined"));
    await host.next(stateWith(2));
    await ask(guest, "join");
    assert.ok(s.server.sfu.keyOf(gj.you).endsWith(":main"));
    host.send({ t: "act", action: { type: "breakout.create", count: 1 } });
    host.send({ t: "act", action: { type: "breakout.assign", id: gj.you, roomId: "b1" } });
    host.send({ t: "act", action: { type: "breakout.open" } });
    await guest.next(isT("sfu-event", (e) => e.event === "reset"));
    assert.equal(s.server.sfu.keyOf(gj.you), null);
    assert.ok((await ask(guest, "join")).data.rtpCapabilities);
    assert.ok(s.server.sfu.keyOf(gj.you).endsWith(":b1"));
    guest.send({ t: "leave" });
    await guest.closed;
    assert.equal(s.server.sfu.keyOf(gj.you), null);
    host.close();
  });
});
