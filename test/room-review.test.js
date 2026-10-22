import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { act, disconnect, expire, join, GRACE_MS } from "../shared/room.js";
import { enter, mkRoom, ok, setup, T0 } from "./room-helpers.js";

describe("review fixes: rules", () => {
  test("rejoining cannot skip 'unmuting off'; the host key can", () => {
    const room = mkRoom();
    room.settings.allowUnmute = false;
    const g = join(room, { clientId: "g", name: "G", audio: true }, T0).participant;
    const h = join(room, { clientId: "h", name: "H", audio: true, isHostKey: true }, T0).participant;
    assert.equal(g.audio, false);
    assert.equal(h.audio, true);
  });

  test("a dropped connection stops that person's screen share", () => {
    const { room, ana, bo, act: a } = setup();
    ok(a(ana, { type: "screen", streamId: "s1" }));
    disconnect(room, ana.id, T0 + 1);
    assert.equal(ana.screen, null);
    ok(a(bo, { type: "screen", streamId: "s2" }));
  });

  test("whoever is recording can always stop it, even after handing over host", () => {
    const { room, host, ana, bo, act: a } = setup();
    ok(a(host, { type: "record", on: true }));
    ok(a(host, { type: "transferHost", id: ana.id }));
    ok(a(host, { type: "record", on: false }));
    assert.equal(room.recording, null);
    assert.deepEqual(a(bo, { type: "record", on: false }), { error: "forbidden" });
    assert.deepEqual(a(host, { type: "record", on: true }), { error: "forbidden" });
  });

  test("reactions report no state change; other actions do", () => {
    const { ana, act: a } = setup();
    assert.equal(ok(a(ana, { type: "react", emoji: "👍" })).changed, false);
    assert.notEqual(ok(a(ana, { type: "hand", up: true })).changed, false);
  });

  test("chat and questions are limited to 5 per second per person", () => {
    const { ana, act: a } = setup();
    for (let i = 0; i < 3; i++) ok(a(ana, { type: "chat", text: `m${i}` }, T0 + i));
    for (let i = 0; i < 2; i++) ok(a(ana, { type: "qa.ask", text: `q${i}` }, T0 + 10 + i));
    assert.deepEqual(a(ana, { type: "chat", text: "too fast" }, T0 + 20), { error: "rate_limited" });
    ok(a(ana, { type: "chat", text: "later" }, T0 + 1500));
  });

  test("the question list keeps the newest 200", () => {
    const { room, ana } = setup();
    for (let i = 0; i < 205; i++) ok(act(room, ana.id, { type: "qa.ask", text: `q${i}` }, T0 + i * 1000));
    assert.equal(room.questions.length, 200);
    assert.equal(room.questions[0].text, "q5");
  });

  test("expire says whether anything changed", () => {
    const { room, ana } = setup();
    assert.equal(expire(room, T0 + 1).changed, false);
    disconnect(room, ana.id, T0 + 1);
    assert.equal(expire(room, T0 + 1 + GRACE_MS).changed, true);
  });

  test("a room can start with a list of removed people", () => {
    const room = mkRoom({ banned: ["bad"] });
    assert.deepEqual(join(room, { clientId: "bad", name: "B" }, T0), { error: "removed" });
    enter(room, "Fine");
  });
});
