/*
 * WebSocket hub: binds sockets to seats, applies room rules, delivers
 * effects and per-viewer snapshots, and carries media-server signalling
 * for admitted people, scoped to their own room or breakout.
 *
 *   socket ─join─► seat (session token) ─close─► disconnected ─tick > grace─► gone
 *                       ▲                                │
 *                       └──────── join {session} ────────┘
 */
import { randomUUID } from "node:crypto";
import { act, checkTime, createRoom, disconnect, expire, GRACE_MS, join, leave, reconnect, view } from "../shared/room.js";
import { qualityCap } from "../shared/quality.js";
import { SfuError } from "./sfu.js";
import { reportError } from "./log.js";

/*
 * joinPolicy(meeting, user) → { error } | { limits, waitingRoom, isOwner }: the organization's
 * guest policy, plan limits and read-only state, decided by the app.
 * iceFor() → ICE servers for one person (TURN credentials expire, so each join gets fresh ones).
 */
export function createHub({ store, sfu, iceFor = () => [], joinPolicy = async () => ({}), egressMbps, metrics }) {
  const rooms = new Map();
  const sockets = new Map();
  const sessions = new Map();
  const emptySince = new Map();
  const ended = new Set();

  const send = (ws, msg) => ws?.readyState === 1 && ws.send(JSON.stringify(msg));
  const inside = (room) => [...room.participants.values()].filter((p) => p.state === "in");

  function bind(ws, code, pid) {
    ws.seat = { code, pid };
    sockets.set(pid, ws);
  }

  const mediaKey = (room, p) => `${room.code}:${p.breakout ?? "main"}`;

  /* Capacity guard: one video layer cap per media room, from its size and the egress budget. */
  function caps(room) {
    const counts = new Map();
    for (const p of inside(room)) counts.set(mediaKey(room, p), (counts.get(mediaKey(room, p)) ?? 0) + 1);
    const out = new Map();
    for (const [key, n] of counts) {
      const cap = qualityCap(n, egressMbps);
      out.set(key, cap);
      sfu.setCap?.(key, cap.layer);
    }
    return out;
  }

  function broadcast(room) {
    const quality = caps(room);
    for (const p of inside(room)) send(sockets.get(p.id), { t: "state", room: { ...view(room, p.id), quality: quality.get(mediaKey(room, p)) ?? null } });
  }

  /* Anyone whose room changed (breakouts) loses their old media session; a screen stops with presenting. */
  function syncMedia(room) {
    for (const p of room.participants.values()) {
      if (!p.screen) sfu.closeSource(p.id, "screen");
      const key = sfu.keyOf(p.id);
      if (key && key !== mediaKey(room, p)) {
        sfu.closePeer(p.id);
        send(sockets.get(p.id), { t: "sfu-event", event: "reset" });
      }
    }
  }

  function drop(pid, reason) {
    sfu.closePeer(pid);
    const ws = sockets.get(pid);
    sockets.delete(pid);
    for (const [token, s] of sessions) if (s.pid === pid) sessions.delete(token);
    if (!ws) return;
    ws.seat = null;
    if (reason) send(ws, { t: "kicked", reason });
    ws.close();
  }

  function apply(room, effects) {
    for (const e of effects) {
      if (e.type === "event") {
        const to = e.to === "all" ? inside(room).map((p) => p.id) : e.to;
        for (const id of to) send(sockets.get(id), { t: "event", ...e.event });
      } else if (e.type === "kick") {
        if (e.reason === "removed") for (const clientId of room.banned) store.ban(room.code, clientId).catch((err) => reportError(err, { where: "ban" }));
        drop(e.id, e.reason);
      } else if (e.type === "end") {
        for (const id of [...room.participants.keys()]) drop(id, e.reason ?? "ended");
        rooms.delete(room.code);
        ended.add(room.code);
      }
    }
  }

  async function onJoin(ws, msg) {
    if (ws.seat || ws.joining) return;
    ws.joining = true;
    try {
      await joinNow(ws, msg);
    } finally {
      ws.joining = false;
    }
  }

  async function joinNow(ws, msg) {
    const resumed = typeof msg.session === "string" && sessions.get(msg.session);
    if (resumed && resumed.code === msg.code) {
      const room = rooms.get(resumed.code);
      const p = room?.participants.get(resumed.pid);
      if (p) {
        sockets.get(p.id)?.terminate();
        reconnect(room, p.id);
        bind(ws, room.code, p.id);
        send(ws, { t: p.state === "in" ? "joined" : "waiting", you: p.id, session: msg.session, resumed: true, ice: { iceServers: iceFor() } });
        broadcast(room);
        return;
      }
    }
    const meeting = typeof msg.code === "string" ? await store.get(msg.code) : null;
    if (!meeting) return send(ws, { t: "error", code: "not_found" });
    const policy = await joinPolicy(meeting, ws.user);
    if (ws.readyState !== 1 || ws.seat) return;
    if (policy.error) return send(ws, { t: "error", code: policy.error });
    const isOwner = !!policy.isOwner;
    if (ended.has(meeting.code) && !isOwner) return send(ws, { t: "error", code: "ended" });
    ended.delete(meeting.code);
    const room = rooms.get(meeting.code) ?? createRoom({ code: meeting.code, title: meeting.title, banned: meeting.banned, limits: policy.limits, waitingRoom: policy.waitingRoom });
    room.orgId = meeting.orgId;
    rooms.set(room.code, room);
    const res = join(room, { clientId: msg.clientId, name: msg.name, isOwner, userId: ws.user?.id ?? null, audio: msg.audio, video: msg.video }, Date.now());
    if (res.error) return send(ws, { t: "error", code: res.error });
    const session = randomUUID();
    sessions.set(session, { code: room.code, pid: res.participant.id });
    bind(ws, room.code, res.participant.id);
    emptySince.delete(room.code);
    send(ws, { t: res.status === "in" ? "joined" : "waiting", you: res.participant.id, session, ice: { iceServers: iceFor() } });
    apply(room, res.effects);
    broadcast(room);
  }

  function onAct(ws, msg) {
    const room = rooms.get(ws.seat.code);
    const res = act(room, ws.seat.pid, msg.action, Date.now());
    if (res.error) return send(ws, { t: "error", code: res.error, action: msg.action?.type });
    apply(room, res.effects);
    if (res.changed && rooms.has(room.code)) {
      syncMedia(room);
      broadcast(room);
    }
  }

  async function onSfu(ws, msg) {
    const room = rooms.get(ws.seat.code);
    const p = room.participants.get(ws.seat.pid);
    const reply = (body) => send(ws, { t: "sfu", id: msg.id, ...body });
    if (p?.state !== "in") return reply({ ok: false, error: "forbidden" });
    try {
      const data = await sfu.handle({
        pid: p.id,
        key: mediaKey(room, p),
        op: msg.op,
        data: msg.data,
        canScreen: !!p.screen,
        notify: (pids, event) => pids.forEach((id) => send(sockets.get(id), { t: "sfu-event", ...event })),
      });
      reply({ ok: true, data });
    } catch (err) {
      reply({ ok: false, error: err instanceof SfuError ? err.message : "failed" });
    }
  }

  function onLeave(ws) {
    const { code, pid } = ws.seat;
    const room = rooms.get(code);
    drop(pid);
    leave(room, pid);
    broadcast(room);
  }

  const handlers = { join: onJoin, act: onAct, sfu: onSfu, leave: onLeave };

  function handleConnection(ws) {
    ws.seat = null;
    ws.alive = true;
    ws.on("pong", () => (ws.alive = true));
    ws.on("error", () => ws.terminate());
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      const handler = handlers[msg?.t];
      if (!handler || (msg.t !== "join" && (!ws.seat || !rooms.has(ws.seat.code)))) return;
      Promise.resolve(handler(ws, msg)).catch((err) => reportError(err, { where: "hub", t: msg.t }));
    });
    ws.on("close", () => {
      const seat = ws.seat;
      if (!seat || sockets.get(seat.pid) !== ws) return;
      sockets.delete(seat.pid);
      sfu.closePeer(seat.pid);
      const room = rooms.get(seat.code);
      if (!room) return;
      disconnect(room, seat.pid, Date.now());
      broadcast(room);
    });
  }

  function tick(now = Date.now()) {
    let live = 0;
    let people = 0;
    for (const room of [...rooms.values()]) {
      const timeEffects = checkTime(room, now);
      if (timeEffects.length) {
        apply(room, timeEffects);
        if (!rooms.has(room.code)) continue;
      }
      const { changed } = expire(room, now);
      const n = inside(room).length;
      if (n) live += 1;
      people += n;
      for (const [token, s] of sessions) if (s.code === room.code && !room.participants.has(s.pid)) sessions.delete(token);
      if (room.participants.size === 0) {
        if (!emptySince.has(room.code)) emptySince.set(room.code, now);
        else if (now - emptySince.get(room.code) >= GRACE_MS) rooms.delete(room.code);
      } else if (changed || timeEffects.length) {
        syncMedia(room);
        broadcast(room);
      }
    }
    metrics?.set("meetings_live", live);
    metrics?.set("participants_live", people);
    metrics?.set("ws_connections", sockets.size);
  }

  function heartbeat() {
    for (const ws of sockets.values()) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }

  const tickTimer = setInterval(tick, 1000);
  const beatTimer = setInterval(heartbeat, 15_000);

  return {
    handleConnection,
    tick,
    /* The account of whoever is recording in this live room, if they are signed in. */
    recorderUserId(code) {
      const room = rooms.get(code);
      return room?.participants.get(room.recording?.by)?.userId ?? null;
    },
    liveInfo(code) {
      const room = rooms.get(code);
      const count = room ? inside(room).length : 0;
      return { count, waitingRoom: !!room?.settings.waitingRoom };
    },
    /* Tells everyone the server is stopping, so their app can reconnect when it is back. */
    shutdown() {
      for (const ws of sockets.values()) send(ws, { t: "event", kind: "server-restart" });
    },
    endMeetingsOf(orgId, reason = "ended") {
      for (const room of [...rooms.values()]) {
        if (room.orgId !== orgId) continue;
        room.ended = true;
        apply(room, [{ type: "end", reason }]);
      }
    },
    close() {
      clearInterval(tickTimer);
      clearInterval(beatTimer);
    },
  };
}
