import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { GRACE_MS } from "../shared/room.js";
import { boot, isT, stateWith } from "./server-helpers.js";

let s;
before(async () => (s = await boot()));
after(() => s.stop());

async function joinAs(m, name, extra = {}) {
  const c = s.client({ ...extra.wsOpts, ...(extra.cookie ? { headers: { cookie: extra.cookie } } : {}) });
  await c.opened;
  c.send({ t: "join", code: m.code, clientId: `client-${name}`, name, ...extra.msg });
  return c;
}

async function hostAndGuest({ waitingRoom = false } = {}) {
  const m = await s.create();
  const host = await joinAs(m, "Hana", { cookie: s.hostCookie });
  const hostJoined = await host.next(isT("joined"));
  if (waitingRoom) {
    host.send({ t: "act", action: { type: "settings", waitingRoom: true } });
    await host.next(isT("state", (x) => x.room.settings.waitingRoom));
  }
  const guest = await joinAs(m, "Ana");
  return { m, host, guest, hostId: hostJoined.you };
}

describe("joining over the socket", () => {
  test("host and guest both get a state with two people", async () => {
    const { host, guest } = await hostAndGuest();
    const joined = await guest.next(isT("joined"));
    assert.ok(joined.session);
    const st = await guest.next(stateWith(2));
    assert.deepEqual(st.room.participants.map((p) => [p.name, p.role]), [["Hana", "host"], ["Ana", "guest"]]);
    await host.next(stateWith(2));
    host.close();
    guest.close();
  });

  test("waiting room: guest waits, host gets a knock, admit lets them in", async () => {
    const { m, host, guest } = await hostAndGuest({ waitingRoom: true });
    const waiting = await guest.next(isT("waiting"));
    const knock = await host.next(isT("event", (e) => e.kind === "knock"));
    assert.equal(knock.id, waiting.you);
    host.send({ t: "act", action: { type: "admit", id: waiting.you } });
    await guest.next(isT("event", (e) => e.kind === "admitted"));
    await guest.next(stateWith(2));
    const info = await (await s.api(`/api/meetings/${m.code}`)).json();
    assert.deepEqual([info.live, info.count, info.waitingRoom], [true, 2, true]);
    host.close();
    guest.close();
  });

  test("unknown meeting code is an error", async () => {
    const c = s.client();
    await c.opened;
    c.send({ t: "join", code: "zzz-zzzz-zzz", clientId: "x", name: "X" });
    assert.equal((await c.next(isT("error"))).code, "not_found");
    c.close();
  });

  test("refused actions come back as an error naming the action", async () => {
    const { host, guest } = await hostAndGuest();
    await guest.next(isT("joined"));
    guest.send({ t: "act", action: { type: "muteAll" } });
    assert.deepEqual(await guest.next(isT("error")), { t: "error", code: "forbidden", action: "muteAll" });
    host.close();
    guest.close();
  });
});

describe("ICE config", () => {
  test("without a relay the join reply carries no ICE servers", async () => {
    const { host, guest } = await hostAndGuest();
    assert.deepEqual((await guest.next(isT("joined"))).ice, { iceServers: [] });
    host.close();
    guest.close();
  });

  test("with a relay the join reply carries its turn: server", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const srv = await boot({ dataDir: mkdtempSync(join(tmpdir(), "yac-meet-turn-")), turn: { port: 0 } });
    const m = await srv.create();
    const c = srv.client();
    await c.opened;
    c.send({ t: "join", code: m.code, clientId: "x", name: "X" });
    const { ice } = await c.next(isT("joined"));
    assert.match(ice.iceServers[0].urls[0], /^turn:127\.0\.0\.1:\d+\?transport=udp$/);
    assert.ok(ice.iceServers[0].credential);
    c.close();
    await srv.stop();
  });
});

describe("signalling relay", () => {
  test("signals reach an admitted peer in the same room, with the sender id", async () => {
    const { host, guest, hostId } = await hostAndGuest();
    const gj = await guest.next(isT("joined"));
    await host.next(stateWith(2));
    host.send({ t: "signal", to: gj.you, data: { sdp: "offer" } });
    assert.deepEqual(await guest.next(isT("signal")), { t: "signal", from: hostId, data: { sdp: "offer" } });
    host.close();
    guest.close();
  });

  test("signals to someone still waiting are dropped", async () => {
    const { host, guest } = await hostAndGuest({ waitingRoom: true });
    const w = await guest.next(isT("waiting"));
    host.send({ t: "signal", to: w.you, data: { sdp: "x" } });
    await assert.rejects(guest.next(isT("signal"), 300));
    host.close();
    guest.close();
  });

  test("signals across breakout rooms are dropped", async () => {
    const { host, guest } = await hostAndGuest();
    const gj = await guest.next(isT("joined"));
    host.send({ t: "act", action: { type: "breakout.create", count: 1 } });
    host.send({ t: "act", action: { type: "breakout.assign", id: gj.you, roomId: "b1" } });
    host.send({ t: "act", action: { type: "breakout.open" } });
    await guest.next(isT("state", (x) => x.room.breakouts.open));
    host.send({ t: "signal", to: gj.you, data: { sdp: "x" } });
    await assert.rejects(guest.next(isT("signal"), 300));
    host.close();
    guest.close();
  });
});

describe("reconnect", () => {
  test("resuming with the session within grace keeps the same seat", async () => {
    const { m, host, guest } = await hostAndGuest();
    const gj = await guest.next(isT("joined"));
    guest.close();
    await guest.closed;
    await host.next(isT("state", (x) => x.room.participants.find((p) => p.id === gj.you)?.connected === false));
    const again = s.client();
    await again.opened;
    again.send({ t: "join", code: m.code, clientId: "client-Ana", name: "Ana", session: gj.session });
    const back = await again.next(isT("joined"));
    assert.equal(back.you, gj.you);
    assert.equal(back.resumed, true);
    await host.next(isT("state", (x) => x.room.participants.find((p) => p.id === gj.you)?.connected === true));
    host.close();
    again.close();
  });

  test("after grace the seat is gone", async () => {
    const { host, guest } = await hostAndGuest();
    await guest.next(isT("joined"));
    guest.close();
    await guest.closed;
    await host.next(isT("state", (x) => x.room.participants.some((p) => !p.connected)));
    s.server.hub.tick(Date.now() + GRACE_MS + 10);
    await host.next(stateWith(1));
    host.close();
  });
});

describe("removal and ending", () => {
  test("a removed guest is kicked and cannot come back", async () => {
    const { m, host, guest } = await hostAndGuest();
    const gj = await guest.next(isT("joined"));
    host.send({ t: "act", action: { type: "remove", id: gj.you } });
    assert.equal((await guest.next(isT("kicked"))).reason, "removed");
    await guest.closed;
    const again = await joinAs(m, "Ana");
    assert.equal((await again.next(isT("error"))).code, "removed");
    host.close();
    again.close();
  });

  test("after end, guests are refused until the owner starts it again", async () => {
    const { m, host, guest } = await hostAndGuest();
    await guest.next(isT("joined"));
    host.send({ t: "act", action: { type: "end" } });
    await guest.next(isT("kicked"));
    const again = await joinAs(m, "Ana2");
    assert.equal((await again.next(isT("error"))).code, "ended");
    const back = await joinAs(m, "Hana2", { cookie: s.hostCookie });
    await back.next(isT("joined"));
    const late = await joinAs(m, "Ana3");
    await late.next(isT("joined"));
    back.close();
    late.close();
  });

  test("removal survives the empty room being cleared from memory", async () => {
    const { m, host, guest } = await hostAndGuest();
    const gj = await guest.next(isT("joined"));
    host.send({ t: "act", action: { type: "remove", id: gj.you } });
    await guest.closed;
    host.send({ t: "leave" });
    await host.closed;
    s.server.hub.tick(Date.now() + 1);
    s.server.hub.tick(Date.now() + GRACE_MS + 10);
    const again = await joinAs(m, "Ana");
    assert.equal((await again.next(isT("error"))).code, "removed");
    again.close();
  });

  test("end kicks everyone with reason ended", async () => {
    const { host, guest } = await hostAndGuest();
    await guest.next(isT("joined"));
    host.send({ t: "act", action: { type: "end" } });
    assert.equal((await guest.next(isT("kicked"))).reason, "ended");
    assert.equal((await host.next(isT("kicked"))).reason, "ended");
  });
});

describe("hardening", () => {
  test("bad JSON and unknown messages are ignored and the hub keeps working", async () => {
    const { host, guest } = await hostAndGuest();
    await guest.next(isT("joined"));
    guest.send("{nope");
    guest.send({ t: "launch-missiles" });
    guest.send({ t: "act", action: { type: "hand", up: true } });
    await host.next(isT("state", (x) => x.room.participants.some((p) => p.hand)));
    host.close();
    guest.close();
  });

  test("oversize frames close only that socket", async () => {
    const { host, guest } = await hostAndGuest();
    await guest.next(isT("joined"));
    guest.send("x".repeat(70 * 1024));
    await guest.closed;
    host.send({ t: "act", action: { type: "hand", up: true } });
    await host.next(isT("state", (x) => x.room.participants.some((p) => p.hand)));
    host.close();
  });

  test("sockets from a foreign origin are refused", async () => {
    const c = s.client({ origin: "http://evil.example" });
    await assert.rejects(c.opened, /403/);
  });

  test("sockets from the page's own origin are accepted", async () => {
    const c = s.client({ origin: s.base });
    await c.opened;
    c.close();
  });

  test("another local site on a different port is refused", async () => {
    const c = s.client({ origin: "http://127.0.0.1:9999" });
    await assert.rejects(c.opened, /403/);
  });

  test("the meeting owner is host because of their signed-in session, not a key in the browser", async () => {
    const m = await s.create();
    const owner = await joinAs(m, "Hana", { cookie: s.hostCookie });
    const ownerState = await owner.next(isT("state"));
    assert.equal(ownerState.room.participants[0].role, "host");
    const other = await s.signUp("ana@example.test", "Ana");
    const guest = await joinAs(m, "Ana", { cookie: other });
    const st = await guest.next(stateWith(2));
    assert.deepEqual(st.room.participants.map((p) => p.role), ["host", "guest"]);
    owner.close();
    guest.close();
  });

  test("a rebound hostname is refused even when origin and host agree", async () => {
    const port = new URL(s.base).port;
    const c = s.client({ origin: `http://evil.example:${port}`, headers: { host: `evil.example:${port}` } });
    await assert.rejects(c.opened, /403/);
  });
});
