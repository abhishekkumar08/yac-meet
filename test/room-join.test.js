import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { join, act, leave, disconnect, reconnect, expire, GRACE_MS, MAX_PARTICIPANTS } from "../shared/room.js";
import { mkRoom, enter, ok, setup, T0 } from "./room-helpers.js";

describe("joining", () => {
  test("the host-key holder joins as host, others as guests, with their lobby media state", () => {
    const room = mkRoom();
    const host = enter(room, "Hana", { host: true, audio: true, video: true });
    const ana = enter(room, "Ana", { audio: false, video: true });
    assert.equal(host.role, "host");
    assert.equal(ana.role, "guest");
    assert.deepEqual([ana.state, ana.audio, ana.video, ana.connected], ["in", false, true, true]);
  });

  test("names are trimmed, capped at 40 chars and must not be empty", () => {
    const room = mkRoom();
    assert.equal(enter(room, `  ${"x".repeat(60)} `).name.length, 40);
    assert.deepEqual(join(room, { clientId: "z", name: "   " }, T0), { error: "invalid" });
  });

  test("waiting room holds guests but lets the host key straight in and tells hosts who knocked", () => {
    const room = mkRoom();
    room.settings.waitingRoom = true;
    const host = enter(room, "Hana", { host: true });
    const res = join(room, { clientId: "a", name: "Ana" }, T0);
    assert.equal(host.state, "in");
    assert.equal(res.status, "waiting");
    assert.deepEqual(res.effects, [{ type: "event", to: [host.id], event: { kind: "knock", id: res.participant.id, name: "Ana" } }]);
  });

  test("a locked meeting refuses new guests but not the host key", () => {
    const room = mkRoom();
    room.locked = true;
    assert.deepEqual(join(room, { clientId: "a", name: "Ana" }, T0), { error: "locked" });
    assert.equal(enter(room, "Hana", { host: true }).role, "host");
  });

  test("an ended meeting refuses everyone", () => {
    const room = mkRoom();
    room.ended = true;
    assert.deepEqual(join(room, { clientId: "a", name: "Ana", isHostKey: true }, T0), { error: "ended" });
  });

  test("the meeting is full at MAX_PARTICIPANTS", () => {
    const room = mkRoom();
    for (let i = 0; i < MAX_PARTICIPANTS; i++) enter(room, `p${i}`);
    assert.deepEqual(join(room, { clientId: "late", name: "Late" }, T0), { error: "full" });
  });

  test("the same browser joining again replaces its old seat", () => {
    const room = mkRoom();
    const first = enter(room, "Ana", { clientId: "same" });
    const res = join(room, { clientId: "same", name: "Ana" }, T0 + 5);
    assert.deepEqual(res.effects, [{ type: "kick", id: first.id, reason: "replaced" }]);
    assert.equal(room.participants.size, 1);
  });

  test("the host-key holder reclaims host and the stand-in becomes co-host", () => {
    const { room, host, ana } = setup();
    ok(leave(room, host.id, T0 + 100));
    assert.equal(ana.role, "host");
    const back = enter(room, "Hana", { host: true });
    assert.equal(back.role, "host");
    assert.equal(ana.role, "cohost");
  });
});

describe("waiting room actions", () => {
  function waitingSetup() {
    const room = mkRoom();
    room.settings.waitingRoom = true;
    const host = enter(room, "Hana", { host: true });
    const w1 = join(room, { clientId: "w1", name: "W1" }, T0 + 1).participant;
    const w2 = join(room, { clientId: "w2", name: "W2" }, T0 + 2).participant;
    return { room, host, w1, w2 };
  }

  test("admit lets one person in and tells them", () => {
    const { room, host, w1, w2 } = waitingSetup();
    const res = ok(act(room, host.id, { type: "admit", id: w1.id }, T0 + 5));
    assert.equal(w1.state, "in");
    assert.equal(w2.state, "waiting");
    assert.deepEqual(res.effects, [{ type: "event", to: [w1.id], event: { kind: "admitted" } }]);
  });

  test("admit all lets everyone in", () => {
    const { room, host, w1, w2 } = waitingSetup();
    ok(act(room, host.id, { type: "admit", id: "all" }, T0 + 5));
    assert.deepEqual([w1.state, w2.state], ["in", "in"]);
  });

  test("deny removes the person and kicks them", () => {
    const { room, host, w1 } = waitingSetup();
    const res = ok(act(room, host.id, { type: "deny", id: w1.id }, T0 + 5));
    assert.equal(room.participants.has(w1.id), false);
    assert.deepEqual(res.effects, [{ type: "kick", id: w1.id, reason: "denied" }]);
  });

  test("turning the waiting room off admits everyone waiting", () => {
    const { room, host, w1, w2 } = waitingSetup();
    ok(act(room, host.id, { type: "settings", waitingRoom: false }, T0 + 5));
    assert.deepEqual([w1.state, w2.state], ["in", "in"]);
  });

  test("people still waiting cannot do anything", () => {
    const { room, w1 } = waitingSetup();
    for (const action of [{ type: "chat", text: "hi" }, { type: "hand", up: true }, { type: "media", audio: true }, { type: "react", emoji: "👍" }]) {
      assert.deepEqual(act(room, w1.id, action, T0 + 5), { error: "forbidden" }, action.type);
    }
  });

  test("admit of someone not waiting is invalid", () => {
    const { room, host } = waitingSetup();
    assert.deepEqual(act(room, host.id, { type: "admit", id: host.id }, T0 + 5), { error: "invalid" });
  });
});

describe("leaving and host hand-over", () => {
  test("host leaving hands host to the earliest co-host", () => {
    const { room, host, ana, bo, act: a } = setup();
    ok(a(host, { type: "role", id: bo.id, role: "cohost" }));
    ok(leave(room, host.id, T0 + 100));
    assert.equal(bo.role, "host");
    assert.equal(ana.role, "guest");
  });

  test("with no co-host, the earliest participant becomes host", () => {
    const { room, host, ana, bo } = setup();
    ok(leave(room, host.id, T0 + 100));
    assert.equal(ana.role, "host");
    assert.equal(bo.role, "guest");
  });

  test("leaving clears spotlight, recording and screen share owned by that person", () => {
    const { room, host, ana, act: a } = setup();
    ok(a(host, { type: "spotlight", id: ana.id }));
    ok(a(ana, { type: "screen", streamId: "s1" }));
    ok(a(host, { type: "record", on: true }));
    ok(leave(room, ana.id, T0 + 100));
    assert.equal(room.spotlight, null);
    ok(leave(room, host.id, T0 + 200));
    assert.equal(room.recording, null);
  });
});

describe("reconnect grace", () => {
  test("a dropped connection keeps the seat until the grace period ends", () => {
    const { room, ana } = setup();
    disconnect(room, ana.id, T0 + 100);
    assert.equal(ana.connected, false);
    expire(room, T0 + 100 + GRACE_MS - 1);
    assert.equal(room.participants.has(ana.id), true);
    reconnect(room, ana.id);
    expire(room, T0 + 100 + GRACE_MS + 1);
    assert.equal(room.participants.has(ana.id), true);
    assert.equal(ana.connected, true);
  });

  test("after the grace period the seat is gone and host passes on", () => {
    const { room, host, ana } = setup();
    disconnect(room, host.id, T0 + 100);
    expire(room, T0 + 100 + GRACE_MS);
    assert.equal(room.participants.has(host.id), false);
    assert.equal(ana.role, "host");
  });
});
