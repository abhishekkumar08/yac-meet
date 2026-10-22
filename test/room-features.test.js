import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { expire, view, BREAKOUT_CLOSE_MS } from "../shared/room.js";
import { enter, ok, setup, T0 } from "./room-helpers.js";

describe("hands and reactions", () => {
  test("raised hands keep the time they went up, so the queue has an order", () => {
    const { host, ana, bo, act } = setup();
    ok(act(bo, { type: "hand", up: true }, T0 + 1));
    ok(act(ana, { type: "hand", up: true }, T0 + 2));
    assert.ok(bo.hand < ana.hand);
    ok(act(host, { type: "hand", up: false, id: bo.id }));
    assert.equal(bo.hand, null);
    assert.deepEqual(act(ana, { type: "hand", up: false, id: bo.id }), { error: "forbidden" });
  });

  test("reactions go to everyone, only from the allowed set, at most 5 per second", () => {
    const { ana, act } = setup();
    const res = ok(act(ana, { type: "react", emoji: "👍" }, T0));
    assert.deepEqual(res.effects, [{ type: "event", to: "all", event: { kind: "reaction", from: ana.id, emoji: "👍" } }]);
    assert.deepEqual(act(ana, { type: "react", emoji: "<script>" }, T0), { error: "invalid" });
    for (let i = 0; i < 4; i++) ok(act(ana, { type: "react", emoji: "🎉" }, T0 + 10 + i));
    assert.deepEqual(act(ana, { type: "react", emoji: "🎉" }, T0 + 20), { error: "rate_limited" });
    ok(act(ana, { type: "react", emoji: "🎉" }, T0 + 1200));
  });
});

describe("screen share", () => {
  test("one sharer at a time per room", () => {
    const { ana, bo, act } = setup();
    ok(act(ana, { type: "screen", streamId: "s1" }));
    assert.deepEqual(act(bo, { type: "screen", streamId: "s2" }), { error: "busy" });
    ok(act(ana, { type: "screen", streamId: null }));
    ok(act(bo, { type: "screen", streamId: "s2" }));
  });

  test("hosts-only setting blocks guests", () => {
    const { host, ana, act } = setup();
    ok(act(host, { type: "settings", screenShare: "hosts" }));
    assert.deepEqual(act(ana, { type: "screen", streamId: "s1" }), { error: "forbidden" });
    ok(act(host, { type: "screen", streamId: "s1" }));
  });
});

describe("chat", () => {
  test("everyone messages are visible to all; private ones only to the two people", () => {
    const { room, host, ana, bo, act } = setup();
    ok(act(ana, { type: "chat", text: " hello all " }));
    ok(act(ana, { type: "chat", text: "psst", to: bo.id }));
    const texts = (p) => view(room, p.id).chat.map((m) => m.text);
    assert.deepEqual(texts(bo), ["hello all", "psst"]);
    assert.deepEqual(texts(ana), ["hello all", "psst"]);
    assert.deepEqual(texts(host), ["hello all"]);
    assert.equal(view(room, bo.id).chat[1].toName, "Bo");
  });

  test("chat validates text length and recipient", () => {
    const { ana, act } = setup();
    assert.deepEqual(act(ana, { type: "chat", text: "   " }), { error: "invalid" });
    assert.deepEqual(act(ana, { type: "chat", text: "x".repeat(2001) }), { error: "invalid" });
    assert.deepEqual(act(ana, { type: "chat", text: "hi", to: "nobody" }), { error: "invalid" });
  });

  test("chat off silences guests; hosts-only lets guests message only hosts", () => {
    const { host, ana, bo, act } = setup();
    ok(act(host, { type: "settings", chat: "off" }));
    assert.deepEqual(act(ana, { type: "chat", text: "hi" }), { error: "forbidden" });
    ok(act(host, { type: "chat", text: "announcement" }));
    ok(act(host, { type: "settings", chat: "hosts" }));
    assert.deepEqual(act(ana, { type: "chat", text: "hi" }), { error: "forbidden" });
    assert.deepEqual(act(ana, { type: "chat", text: "hi", to: bo.id }), { error: "forbidden" });
    ok(act(ana, { type: "chat", text: "question", to: host.id }));
  });
});

describe("polls", () => {
  test("votes replace earlier votes, show as counts, and stop when closed", () => {
    const { room, host, ana, bo, act } = setup();
    const res = ok(act(host, { type: "poll.create", question: "Lunch?", options: ["Pizza", "Salad"] }));
    const pollId = room.polls[0].id;
    assert.deepEqual(res.effects, [{ type: "event", to: "all", event: { kind: "poll", id: pollId } }]);
    ok(act(ana, { type: "poll.vote", pollId, option: 0 }));
    ok(act(ana, { type: "poll.vote", pollId, option: 1 }));
    ok(act(bo, { type: "poll.vote", pollId, option: 1 }));
    const v = view(room, ana.id).polls[0];
    assert.deepEqual(v.options.map((o) => o.votes), [0, 2]);
    assert.equal(v.myVote, 1);
    assert.equal(v.total, 2);
    ok(act(host, { type: "poll.close", pollId }));
    assert.deepEqual(act(bo, { type: "poll.vote", pollId, option: 0 }), { error: "invalid" });
  });

  test("poll needs a question and 2 to 10 options", () => {
    const { host, act } = setup();
    assert.deepEqual(act(host, { type: "poll.create", question: "Q", options: ["only"] }), { error: "invalid" });
    assert.deepEqual(act(host, { type: "poll.create", question: "", options: ["a", "b"] }), { error: "invalid" });
    assert.deepEqual(act(host, { type: "poll.create", question: "Q", options: Array(11).fill("o") }), { error: "invalid" });
  });
});

describe("Q&A", () => {
  test("anyone asks, upvotes toggle, moderators mark answered", () => {
    const { room, host, ana, bo, act } = setup();
    ok(act(ana, { type: "qa.ask", text: "When is the release?" }));
    const qid = room.questions[0].id;
    ok(act(bo, { type: "qa.upvote", qid }));
    assert.equal(view(room, bo.id).questions[0].upvoted, true);
    assert.equal(view(room, ana.id).questions[0].upvotes, 1);
    ok(act(bo, { type: "qa.upvote", qid }));
    assert.equal(view(room, ana.id).questions[0].upvotes, 0);
    assert.deepEqual(act(ana, { type: "qa.answer", qid }), { error: "forbidden" });
    ok(act(host, { type: "qa.answer", qid }));
    assert.equal(view(room, ana.id).questions[0].answered, true);
  });
});

describe("breakout rooms", () => {
  test("auto assignment spreads guests evenly and leaves moderators in the main room", () => {
    const { room, host, act } = setup();
    for (const n of ["Cy", "Di", "Ed"]) enter(room, n);
    ok(act(host, { type: "breakout.create", count: 2 }));
    ok(act(host, { type: "breakout.auto" }));
    const counts = {};
    for (const p of room.participants.values()) if (p.assigned) counts[p.assigned] = (counts[p.assigned] ?? 0) + 1;
    assert.deepEqual(Object.values(counts).sort(), [2, 3]);
    assert.equal(host.assigned, null);
  });

  test("open moves people, close counts down, expire brings everyone back", () => {
    const { room, host, ana, bo, act } = setup();
    ok(act(host, { type: "breakout.create", count: 2 }));
    ok(act(host, { type: "breakout.assign", id: ana.id, roomId: "b1" }));
    ok(act(host, { type: "breakout.assign", id: bo.id, roomId: "b2" }));
    ok(act(ana, { type: "screen", streamId: "s1" }));
    ok(act(host, { type: "breakout.open" }));
    assert.deepEqual([ana.breakout, bo.breakout, host.breakout], ["b1", "b2", null]);
    assert.equal(ana.screen, null);
    const res = ok(act(host, { type: "breakout.close" }, T0 + 500));
    assert.equal(room.breakouts.closesAt, T0 + 500 + BREAKOUT_CLOSE_MS);
    assert.deepEqual(res.effects, [{ type: "event", to: "all", event: { kind: "breakoutClosing", at: T0 + 500 + BREAKOUT_CLOSE_MS } }]);
    expire(room, T0 + 500 + BREAKOUT_CLOSE_MS - 1);
    assert.equal(ana.breakout, "b1");
    expire(room, T0 + 500 + BREAKOUT_CLOSE_MS);
    assert.deepEqual([ana.breakout, bo.breakout, room.breakouts.open], [null, null, false]);
  });

  test("assign rejects unknown rooms; guests may pick a room only when self-select is on", () => {
    const { host, ana, act } = setup();
    ok(act(host, { type: "breakout.create", count: 2 }));
    assert.deepEqual(act(host, { type: "breakout.assign", id: ana.id, roomId: "b9" }), { error: "invalid" });
    ok(act(host, { type: "breakout.open" }));
    assert.deepEqual(act(ana, { type: "breakout.join", roomId: "b2" }), { error: "forbidden" });
    ok(act(host, { type: "settings", selfSelectBreakout: true }));
    ok(act(ana, { type: "breakout.join", roomId: "b2" }));
    assert.equal(ana.breakout, "b2");
    ok(act(host, { type: "breakout.join", roomId: "b1" }));
    assert.equal(host.breakout, "b1");
  });

  test("broadcast reaches every room", () => {
    const { host, act } = setup();
    ok(act(host, { type: "breakout.create", count: 2 }));
    const res = ok(act(host, { type: "breakout.broadcast", text: "5 minutes left" }));
    assert.deepEqual(res.effects, [{ type: "event", to: "all", event: { kind: "broadcast", text: "5 minutes left", from: "Hana" } }]);
  });

  test("chat in a breakout stays in that breakout; the screen-share limit is per room", () => {
    const { room, host, ana, bo, act } = setup();
    ok(act(host, { type: "breakout.create", count: 2 }));
    ok(act(host, { type: "breakout.assign", id: ana.id, roomId: "b1" }));
    ok(act(host, { type: "breakout.assign", id: bo.id, roomId: "b2" }));
    ok(act(host, { type: "breakout.open" }));
    ok(act(ana, { type: "chat", text: "room one only" }));
    assert.deepEqual(view(room, bo.id).chat, []);
    ok(act(ana, { type: "screen", streamId: "s1" }));
    ok(act(bo, { type: "screen", streamId: "s2" }));
  });
});

describe("view", () => {
  test("never leaks the host key hash; waiting list only for moderators", async () => {
    const { room, host, ana } = setup();
    room.settings.waitingRoom = true;
    const { join } = await import("../shared/room.js");
    join(room, { clientId: "w", name: "Waiting Wu" }, T0);
    assert.equal(JSON.stringify(view(room, host.id)).includes(room.hostKeyHash + '"'), false);
    assert.equal("hostKeyHash" in view(room, host.id), false);
    assert.deepEqual(view(room, host.id).waiting.map((w) => w.name), ["Waiting Wu"]);
    assert.deepEqual(view(room, ana.id).waiting, []);
    assert.equal(view(room, ana.id).participants.some((p) => p.name === "Waiting Wu"), false);
  });

  test("planned breakout assignments are visible to moderators and to the person themselves", () => {
    const { room, host, ana, bo, act } = setup();
    ok(act(host, { type: "breakout.create", count: 2 }));
    ok(act(host, { type: "breakout.assign", id: ana.id, roomId: "b1" }));
    const asSeenBy = (viewer, p) => view(room, viewer.id).participants.find((x) => x.id === p.id).assigned;
    assert.equal(asSeenBy(host, ana), "b1");
    assert.equal(asSeenBy(ana, ana), "b1");
    assert.equal(asSeenBy(bo, ana), null);
  });
});
