import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { view } from "../shared/room.js";
import { enter, ok, setup, T0 } from "./room-helpers.js";

const LINE = { color: "#1f2937", width: 4, points: [[0.1, 0.1], [0.2, 0.25], [0.3, 0.3]] };

describe("whiteboard", () => {
  test("opening shows in the room for everyone and blocks screen share in that room", () => {
    const { room, ana, bo, act } = setup();
    ok(act(ana, { type: "wb.open" }));
    assert.deepEqual(view(room, bo.id).whiteboard, { open: true, by: ana.id, breakout: null, count: 0 });
    assert.deepEqual(act(bo, { type: "screen", streamId: "s1" }), { error: "busy" });
  });

  test("can't open while someone presents, or when screen sharing is hosts-only for guests", () => {
    const { host, ana, bo, act } = setup();
    ok(act(ana, { type: "screen", streamId: "s1" }));
    assert.deepEqual(act(bo, { type: "wb.open" }), { error: "busy" });
    ok(act(ana, { type: "screen", streamId: null }));
    ok(act(host, { type: "settings", screenShare: "hosts" }));
    assert.deepEqual(act(bo, { type: "wb.open" }), { error: "forbidden" });
  });

  test("strokes go to the room as events, never into snapshots", () => {
    const { room, host, ana, bo, act } = setup();
    ok(act(ana, { type: "wb.open" }));
    const res = ok(act(bo, { type: "wb.stroke", ...LINE }, T0));
    assert.equal(res.changed, false);
    const [{ to, event }] = res.effects;
    assert.deepEqual(to.sort(), [host.id, ana.id, bo.id].sort());
    assert.equal(event.kind, "wb.stroke");
    assert.deepEqual([event.stroke.by, event.stroke.color, event.stroke.points.length], [bo.id, "#1f2937", 3]);
    assert.equal(JSON.stringify(view(room, ana.id)).includes("0.25"), false);
  });

  test("strokes are validated: open board, colour, width, points in range and not too many", () => {
    const { ana, act } = setup();
    assert.deepEqual(act(ana, { type: "wb.stroke", ...LINE }), { error: "invalid" });
    ok(act(ana, { type: "wb.open" }));
    for (const bad of [{ color: "red;}" }, { width: 99 }, { points: [[2, 0.1], [0.2, 0.2]] }, { points: [[0.1, 0.1]] }, { points: Array(301).fill([0.1, 0.1]) }]) {
      assert.deepEqual(act(ana, { type: "wb.stroke", ...LINE, ...bad }, T0), { error: "invalid" }, JSON.stringify(bad).slice(0, 40));
    }
  });

  test("sync sends the whole board to the person who asked", () => {
    const { room, ana, bo, act } = setup();
    ok(act(ana, { type: "wb.open" }));
    ok(act(ana, { type: "wb.stroke", ...LINE }, T0));
    const late = enter(room, "Late");
    const res = ok(act(late, { type: "wb.sync" }));
    assert.deepEqual(res.effects[0].to, [late.id]);
    assert.equal(res.effects[0].event.strokes.length, 1);
    assert.equal(view(room, bo.id).whiteboard.count, 1);
  });

  test("undo removes your own last stroke; clear and close are for the opener or hosts", () => {
    const { room, host, ana, bo, act } = setup();
    ok(act(ana, { type: "wb.open" }));
    ok(act(bo, { type: "wb.stroke", ...LINE }, T0));
    ok(act(ana, { type: "wb.stroke", ...LINE }, T0 + 1));
    const undo = ok(act(bo, { type: "wb.undo" }));
    assert.equal(undo.effects[0].event.kind, "wb.remove");
    assert.equal(room.whiteboard.strokes.length, 1);
    assert.deepEqual(act(bo, { type: "wb.clear" }), { error: "forbidden" });
    ok(act(ana, { type: "wb.clear" }));
    assert.equal(room.whiteboard.strokes.length, 0);
    assert.deepEqual(act(bo, { type: "wb.close" }), { error: "forbidden" });
    ok(act(host, { type: "wb.close" }));
    assert.equal(view(room, bo.id).whiteboard.open, false);
  });

  test("the board keeps at most 1000 strokes, dropping the oldest", () => {
    const { room, ana, act } = setup();
    ok(act(ana, { type: "wb.open" }));
    for (let i = 0; i < 1005; i++) ok(act(ana, { type: "wb.stroke", ...LINE }, T0 + i * 200));
    assert.equal(room.whiteboard.strokes.length, 1000);
  });
});
