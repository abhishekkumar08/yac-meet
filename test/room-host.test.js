import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "../shared/room.js";
import { ok, setup, T0 } from "./room-helpers.js";

const MODERATOR_ACTIONS = (t) => [
  { type: "admit", id: "all" },
  { type: "muteAll" },
  { type: "mute", id: t.id },
  { type: "askUnmute", id: t.id },
  { type: "stopVideo", id: t.id },
  { type: "remove", id: t.id },
  { type: "rename", id: t.id, name: "New" },
  { type: "settings", chat: "off" },
  { type: "lock", on: true },
  { type: "spotlight", id: t.id },
  { type: "hand", up: false, id: t.id },
  { type: "poll.create", question: "Q?", options: ["a", "b"] },
  { type: "breakout.create", count: 2 },
];
const HOST_ONLY = (t) => [{ type: "transferHost", id: t.id }, { type: "role", id: t.id, role: "cohost" }, { type: "end" }, { type: "record", on: true }];

describe("permissions", () => {
  test("guests get forbidden for every moderator and host action", () => {
    const { ana, bo, act } = setup();
    for (const action of [...MODERATOR_ACTIONS(bo), ...HOST_ONLY(bo)]) {
      assert.deepEqual(act(ana, action), { error: "forbidden" }, action.type);
    }
  });

  test("co-hosts can moderate but not do host-only actions", () => {
    const fresh = () => {
      const s = setup();
      ok(s.act(s.host, { type: "role", id: s.ana.id, role: "cohost" }));
      return s;
    };
    for (const action of MODERATOR_ACTIONS({ id: "x" })) {
      const s = fresh();
      const target = { ...action, ...(action.id === "x" ? { id: s.bo.id } : {}) };
      assert.equal(s.act(s.ana, target).error, undefined, action.type);
    }
    for (const action of HOST_ONLY({ id: "x" })) {
      const s = fresh();
      assert.deepEqual(s.act(s.ana, { ...action, id: s.bo.id }), { error: "forbidden" }, action.type);
    }
  });

  test("actions from an unknown participant are not_found", () => {
    const { act } = setup();
    assert.deepEqual(act({ id: "ghost" }, { type: "hand", up: true }), { error: "not_found" });
  });

  test("unknown action types are invalid", () => {
    const { host, act } = setup();
    assert.deepEqual(act(host, { type: "explode" }), { error: "invalid" });
  });
});

describe("audio and video controls", () => {
  test("mute all mutes everyone except hosts and co-hosts", () => {
    const { host, ana, bo, act } = setup();
    for (const p of [host, ana, bo]) p.audio = true;
    ok(act(host, { type: "role", id: bo.id, role: "cohost" }));
    const res = ok(act(host, { type: "muteAll" }));
    assert.deepEqual([host.audio, ana.audio, bo.audio], [true, false, true]);
    assert.deepEqual(res.effects, [{ type: "event", to: [ana.id], event: { kind: "muted", by: "Hana" } }]);
  });

  test("ask to unmute only asks: no state change, event to that person", () => {
    const { host, ana, act } = setup();
    const res = ok(act(host, { type: "askUnmute", id: ana.id }));
    assert.equal(ana.audio, false);
    assert.deepEqual(res.effects, [{ type: "event", to: [ana.id], event: { kind: "askUnmute", by: "Hana" } }]);
  });

  test("when unmuting is turned off, guests cannot unmute until asked", () => {
    const { host, ana, act } = setup();
    ok(act(host, { type: "settings", allowUnmute: false }));
    assert.deepEqual(act(ana, { type: "media", audio: true }), { error: "forbidden" });
    ok(act(host, { type: "askUnmute", id: ana.id }));
    ok(act(ana, { type: "media", audio: true }));
    assert.equal(ana.audio, true);
  });

  test("anyone can mute themselves or turn their camera on and off", () => {
    const { ana, act } = setup();
    ok(act(ana, { type: "media", audio: true, video: true }));
    ok(act(ana, { type: "media", video: false }));
    assert.deepEqual([ana.audio, ana.video], [true, false]);
  });

  test("stop video turns someone's camera off and tells them", () => {
    const { host, ana, act } = setup();
    ana.video = true;
    const res = ok(act(host, { type: "stopVideo", id: ana.id }));
    assert.equal(ana.video, false);
    assert.deepEqual(res.effects, [{ type: "event", to: [ana.id], event: { kind: "videoStopped", by: "Hana" } }]);
  });
});

describe("remove", () => {
  test("removed people are kicked and refused when they come back", () => {
    const { room, host, ana, act } = setup();
    const res = ok(act(host, { type: "remove", id: ana.id }));
    assert.deepEqual(res.effects, [{ type: "kick", id: ana.id, reason: "removed" }]);
    assert.deepEqual(join(room, { clientId: ana.clientId, name: "Ana" }, T0 + 99), { error: "removed" });
  });

  test("nobody can remove the host or themselves", () => {
    const { host, ana, act } = setup();
    ok(act(host, { type: "role", id: ana.id, role: "cohost" }));
    assert.deepEqual(act(ana, { type: "remove", id: host.id }), { error: "forbidden" });
    assert.deepEqual(act(host, { type: "remove", id: host.id }), { error: "invalid" });
  });
});

describe("roles", () => {
  test("transfer host swaps host and co-host", () => {
    const { host, ana, act } = setup();
    ok(act(host, { type: "transferHost", id: ana.id }));
    assert.deepEqual([host.role, ana.role], ["cohost", "host"]);
  });

  test("transfer to a waiting, unknown or own id is invalid", () => {
    const { room, host, act } = setup();
    room.settings.waitingRoom = true;
    const w = join(room, { clientId: "w", name: "W" }, T0).participant;
    for (const id of [w.id, "nobody", host.id]) assert.deepEqual(act(host, { type: "transferHost", id }), { error: "invalid" }, id);
  });

  test("role only accepts cohost or guest and never targets the host", () => {
    const { host, ana, act } = setup();
    assert.deepEqual(act(host, { type: "role", id: ana.id, role: "host" }), { error: "invalid" });
    assert.deepEqual(act(host, { type: "role", id: host.id, role: "guest" }), { error: "invalid" });
    ok(act(host, { type: "role", id: ana.id, role: "cohost" }));
    ok(act(host, { type: "role", id: ana.id, role: "guest" }));
    assert.equal(ana.role, "guest");
  });
});

describe("meeting settings", () => {
  test("settings validates values and ignores unknown keys", () => {
    const { room, host, act } = setup();
    assert.deepEqual(act(host, { type: "settings", chat: "loud" }), { error: "invalid" });
    ok(act(host, { type: "settings", chat: "hosts", screenShare: "hosts", allowRename: false, bogus: 1 }));
    assert.equal(room.settings.chat, "hosts");
    assert.equal(room.settings.screenShare, "hosts");
    assert.equal(room.settings.allowRename, false);
    assert.equal("bogus" in room.settings, false);
  });

  test("lock and spotlight", () => {
    const { room, host, ana, act } = setup();
    ok(act(host, { type: "lock", on: true }));
    assert.equal(room.locked, true);
    ok(act(host, { type: "spotlight", id: ana.id }));
    assert.equal(room.spotlight, ana.id);
    ok(act(host, { type: "spotlight", id: null }));
    assert.equal(room.spotlight, null);
    assert.deepEqual(act(host, { type: "spotlight", id: "nobody" }), { error: "invalid" });
  });

  test("rename: self when allowed, anyone by a moderator", () => {
    const { host, ana, bo, act } = setup();
    ok(act(ana, { type: "rename", id: ana.id, name: "Ana B" }));
    assert.equal(ana.name, "Ana B");
    assert.deepEqual(act(ana, { type: "rename", id: bo.id, name: "x" }), { error: "forbidden" });
    ok(act(host, { type: "settings", allowRename: false }));
    assert.deepEqual(act(ana, { type: "rename", id: ana.id, name: "Nope" }), { error: "forbidden" });
    ok(act(host, { type: "rename", id: ana.id, name: "Ana C" }));
    assert.equal(ana.name, "Ana C");
  });

  test("end marks the meeting ended and emits end", () => {
    const { room, host, act } = setup();
    assert.deepEqual(ok(act(host, { type: "end" })).effects, [{ type: "end" }]);
    assert.equal(room.ended, true);
  });

  test("recording is host-only and announced to everyone", () => {
    const { room, host, act } = setup();
    const res = ok(act(host, { type: "record", on: true }, T0 + 50));
    assert.deepEqual(room.recording, { by: host.id, since: T0 + 50 });
    assert.deepEqual(res.effects, [{ type: "event", to: "all", event: { kind: "recording", on: true } }]);
    ok(act(host, { type: "record", on: false }));
    assert.equal(room.recording, null);
  });
});
