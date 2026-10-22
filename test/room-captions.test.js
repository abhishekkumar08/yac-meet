import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { view } from "../shared/room.js";
import { enter, ok, setup, T0 } from "./room-helpers.js";

describe("captions", () => {
  test("turning captions on is shown on the person and changes state", () => {
    const { room, ana, act } = setup();
    const res = ok(act(ana, { type: "captions", on: true }));
    assert.notEqual(res.changed, false);
    assert.equal(view(room, ana.id).participants.find((p) => p.id === ana.id).captions, true);
  });

  test("a caption line goes to everyone in the speaker's room, without a state change", () => {
    const { room, host, ana, bo, act } = setup();
    const res = ok(act(ana, { type: "caption", text: "  hello everyone ", final: true }, T0));
    assert.equal(res.changed, false);
    assert.deepEqual(res.effects, [{ type: "event", to: [host.id, ana.id, bo.id], event: { kind: "caption", from: ana.id, name: "Ana", text: "hello everyone", final: true } }]);
    const cy = enter(room, "Cy");
    ok(act(host, { type: "breakout.create", count: 1 }));
    ok(act(host, { type: "breakout.assign", id: cy.id, roomId: "b1" }));
    ok(act(host, { type: "breakout.open" }));
    assert.equal(ok(act(ana, { type: "caption", text: "main only", final: false }, T0 + 5)).effects[0].to.includes(cy.id), false);
  });

  test("caption text is checked and limited to 10 lines a second", () => {
    const { ana, act } = setup();
    assert.deepEqual(act(ana, { type: "caption", text: "   ", final: true }), { error: "invalid" });
    assert.deepEqual(act(ana, { type: "caption", text: "x".repeat(301), final: true }), { error: "invalid" });
    for (let i = 0; i < 10; i++) ok(act(ana, { type: "caption", text: `w${i}`, final: false }, T0 + i));
    assert.deepEqual(act(ana, { type: "caption", text: "too many", final: false }, T0 + 20), { error: "rate_limited" });
  });
});
