/*
 * Room rules. Pure: the server owns one room object per live meeting and
 * calls these functions; they mutate the room and return effects for the
 * server to deliver. Nothing here touches sockets, timers or the clock.
 *
 *   join ──► waiting ──admit──► in ──leave/remove/expire──► gone
 *              └──deny──► gone       └─disconnect─► (seat kept GRACE_MS)
 *
 * Results: { effects: Effect[] } on success, { error } on refusal.
 * Effect = { type: "event", to: "all" | id[], event }
 *        | { type: "kick", id, reason } | { type: "end" }
 */

export const GRACE_MS = 30_000;
export const BREAKOUT_CLOSE_MS = 30_000;
export const MAX_PARTICIPANTS = 50;
export const REACTIONS = ["👍", "👏", "😂", "😮", "❤️", "🎉", "🤔", "👎"];

const CHAT_MAX = 2000;
const CHAT_KEEP = 500;
const QA_KEEP = 200;
const BOARD_KEEP = 1000;
const MAX_POINTS = 300;
const NAME_MAX = 40;
const SETTINGS = {
  waitingRoom: "bool",
  chat: ["all", "hosts", "off"],
  screenShare: ["all", "hosts"],
  allowUnmute: "bool",
  allowRename: "bool",
  selfSelectBreakout: "bool",
};

const uid = () => crypto.randomUUID().slice(0, 12);
const done = (effects = [], changed = true) => ({ effects, changed });
const FORBIDDEN = { error: "forbidden" };
const INVALID = { error: "invalid" };

/* limits come from the organization's plan and settings; null fields mean "no limit". */
export const NO_LIMITS = { participants: MAX_PARTICIPANTS, meetingMinutes: null, recording: true, breakouts: true };
const END_WARNING_MS = 5 * 60 * 1000;

export function createRoom({ code, title, banned = [], limits = NO_LIMITS, waitingRoom = false }) {
  return {
    code,
    title: title || "Meeting",
    limits: { ...NO_LIMITS, ...limits },
    warnedEnd: false,
    startedAt: null,
    ended: false,
    locked: false,
    settings: { waitingRoom: !!waitingRoom, chat: "all", screenShare: "all", allowUnmute: true, allowRename: true, selfSelectBreakout: false },
    participants: new Map(),
    banned: new Set(banned),
    chat: [],
    polls: [],
    questions: [],
    breakouts: { rooms: [], open: false, closesAt: null },
    recording: null,
    spotlight: null,
    whiteboard: { open: false, by: null, breakout: null, strokes: [] },
  };
}

function cleanText(s, max) {
  if (typeof s !== "string") return null;
  const t = s.trim();
  return t && t.length <= max ? t : null;
}

const cleanName = (s) => (typeof s === "string" && s.trim() ? s.trim().slice(0, NAME_MAX) : null);
export const isMod = (p) => p.role === "host" || p.role === "cohost";
const inside = (room) => [...room.participants.values()].filter((p) => p.state === "in");
const mods = (room) => inside(room).filter(isMod).map((p) => p.id);
const byJoin = (a, b) => a.joinedAt - b.joinedAt;
const eventTo = (to, event) => ({ type: "event", to, event });

export function join(room, { clientId, name, isOwner = false, userId = null, audio = false, video = false }, now) {
  const clean = cleanName(name);
  if (!clean || typeof clientId !== "string") return INVALID;
  if (room.ended) return { error: "ended" };
  if (room.banned.has(clientId)) return { error: "removed" };
  if (room.locked && !isOwner) return { error: "locked" };

  const effects = [];
  const old = [...room.participants.values()].find((p) => p.clientId === clientId);
  if (old) {
    removeSeat(room, old.id);
    effects.push({ type: "kick", id: old.id, reason: "replaced" });
  }
  if (room.participants.size >= Math.min(MAX_PARTICIPANTS, room.limits.participants ?? MAX_PARTICIPANTS)) return { error: "full" };

  const waiting = room.settings.waitingRoom && !isOwner;
  const p = {
    id: uid(),
    clientId,
    userId,
    name: clean,
    role: "guest",
    state: waiting ? "waiting" : "in",
    audio: !!audio && (isOwner || room.settings.allowUnmute),
    video: !!video,
    hand: null,
    screen: null,
    breakout: null,
    assigned: null,
    connected: true,
    disconnectedAt: null,
    joinedAt: now,
    mayUnmute: false,
    reactions: [],
    sends: [],
    captionTimes: [],
    strokeTimes: [],
    syncTimes: [],
    captions: false,
  };
  if (isOwner) {
    for (const other of room.participants.values()) if (other.role === "host") other.role = "cohost";
    p.role = "host";
  }
  room.participants.set(p.id, p);
  room.startedAt ??= now;
  promoteIfHostless(room);
  if (waiting) effects.push(eventTo(mods(room), { kind: "knock", id: p.id, name: p.name }));
  return { status: p.state, participant: p, effects };
}

function removeSeat(room, id) {
  const p = room.participants.get(id);
  if (!p) return;
  room.participants.delete(id);
  if (room.spotlight === id) room.spotlight = null;
  if (room.recording?.by === id) room.recording = null;
  if (room.whiteboard.by === id) room.whiteboard = { open: false, by: null, breakout: null, strokes: [] };
}

function promoteIfHostless(room) {
  const people = inside(room);
  if (people.length === 0 || people.some((p) => p.role === "host")) return;
  const next = people.filter((p) => p.role === "cohost").sort(byJoin)[0] ?? people.sort(byJoin)[0];
  next.role = "host";
}

export function leave(room, id) {
  if (!room.participants.has(id)) return { error: "not_found" };
  removeSeat(room, id);
  promoteIfHostless(room);
  return done();
}

export function disconnect(room, id, now) {
  const p = room.participants.get(id);
  if (p) Object.assign(p, { connected: false, disconnectedAt: now, screen: null });
}

export function reconnect(room, id) {
  const p = room.participants.get(id);
  if (p) Object.assign(p, { connected: true, disconnectedAt: null });
}

export function expire(room, now) {
  let changed = false;
  for (const p of [...room.participants.values()]) {
    if (!p.connected && now - p.disconnectedAt >= GRACE_MS) {
      leave(room, p.id);
      changed = true;
    }
  }
  const b = room.breakouts;
  if (b.closesAt !== null && now >= b.closesAt) {
    for (const p of room.participants.values()) Object.assign(p, { breakout: null, screen: null });
    Object.assign(b, { open: false, closesAt: null });
    changed = true;
  }
  return done([], changed);
}

function limit(list, now, max = 5) {
  const recent = list.filter((t) => now - t < 1000);
  if (recent.length >= max) return { list: recent, ok: false };
  return { list: [...recent, now], ok: true };
}

const boardOpenFor = (room, p) => room.whiteboard.open && room.whiteboard.breakout === p.breakout;
const boardPeople = (room) => inside(room).filter((o) => o.breakout === room.whiteboard.breakout).map((o) => o.id);

function cleanPoints(points) {
  if (!Array.isArray(points) || points.length < 2 || points.length > MAX_POINTS) return null;
  const out = [];
  for (const pt of points) {
    if (!Array.isArray(pt) || pt.length !== 2) return null;
    const [x, y] = pt;
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
    out.push([Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);
  }
  return out;
}

function spend(p, now) {
  const { list, ok } = limit(p.sends, now);
  p.sends = list;
  return ok;
}

/* ---------- actions ---------- */

const SELF = "self";
const MOD = "mod";
const HOST = "host";

const ACTIONS = {
  media: [SELF, (room, p, a) => {
    if (a.audio === true && !p.audio && !isMod(p) && !room.settings.allowUnmute && !p.mayUnmute) return FORBIDDEN;
    if (typeof a.audio === "boolean") p.audio = a.audio;
    if (typeof a.video === "boolean") p.video = a.video;
    if (a.audio === true) p.mayUnmute = false;
    return done();
  }],

  hand: [SELF, (room, p, a, now) => {
    const target = a.id && a.id !== p.id ? room.participants.get(a.id) : p;
    if (target !== p && (!isMod(p) || a.up)) return FORBIDDEN;
    if (!target || target.state !== "in") return INVALID;
    target.hand = a.up ? (target.hand ?? now) : null;
    return done();
  }],

  react: [SELF, (room, p, a, now) => {
    if (!REACTIONS.includes(a.emoji)) return INVALID;
    const { list, ok } = limit(p.reactions, now);
    p.reactions = list;
    if (!ok) return { error: "rate_limited" };
    return done([eventTo("all", { kind: "reaction", from: p.id, emoji: a.emoji })], false);
  }],

  screen: [SELF, (room, p, a) => {
    if (a.streamId === null) {
      p.screen = null;
      return done();
    }
    if (typeof a.streamId !== "string" || a.streamId.length > 100) return INVALID;
    if (room.settings.screenShare === "hosts" && !isMod(p)) return FORBIDDEN;
    if (inside(room).some((o) => o !== p && o.screen && o.breakout === p.breakout)) return { error: "busy" };
    if (boardOpenFor(room, p)) return { error: "busy" };
    p.screen = a.streamId;
    return done();
  }],

  chat: [SELF, (room, p, a, now) => {
    const text = cleanText(a.text, CHAT_MAX);
    if (!text) return INVALID;
    const to = a.to ? room.participants.get(a.to) : null;
    if (a.to && (!to || to.state !== "in")) return INVALID;
    if (!isMod(p)) {
      if (room.settings.chat === "off") return FORBIDDEN;
      if (room.settings.chat === "hosts" && !(to && isMod(to))) return FORBIDDEN;
    }
    if (!spend(p, now)) return { error: "rate_limited" };
    room.chat.push({ id: uid(), from: p.id, fromName: p.name, to: to?.id ?? null, toName: to?.name ?? null, text, ts: now, breakout: p.breakout });
    if (room.chat.length > CHAT_KEEP) room.chat.shift();
    return done();
  }],

  captions: [SELF, (room, p, a) => {
    p.captions = !!a.on;
    return done();
  }],

  caption: [SELF, (room, p, a, now) => {
    const text = cleanText(a.text, 300);
    if (!text) return INVALID;
    const { list, ok } = limit(p.captionTimes, now, 10);
    p.captionTimes = list;
    if (!ok) return { error: "rate_limited" };
    const to = inside(room).filter((o) => o.breakout === p.breakout).map((o) => o.id);
    return done([eventTo(to, { kind: "caption", from: p.id, name: p.name, text, final: !!a.final })], false);
  }],

  "wb.open": [SELF, (room, p) => {
    if (room.settings.screenShare === "hosts" && !isMod(p)) return FORBIDDEN;
    if (room.whiteboard.open || inside(room).some((o) => o.screen && o.breakout === p.breakout)) return { error: "busy" };
    room.whiteboard = { open: true, by: p.id, breakout: p.breakout, strokes: [] };
    return done();
  }],

  "wb.close": [SELF, (room, p) => {
    if (!room.whiteboard.open) return INVALID;
    if (room.whiteboard.by !== p.id && !isMod(p)) return FORBIDDEN;
    room.whiteboard = { open: false, by: null, breakout: null, strokes: [] };
    return done();
  }],

  "wb.stroke": [SELF, (room, p, a, now) => {
    if (!boardOpenFor(room, p)) return INVALID;
    const points = cleanPoints(a.points);
    if (!/^#[0-9a-f]{6}$/i.test(a.color ?? "") || !Number.isInteger(a.width) || a.width < 1 || a.width > 40 || !points) return INVALID;
    const { list, ok } = limit(p.strokeTimes, now, 10);
    p.strokeTimes = list;
    if (!ok) return { error: "rate_limited" };
    const stroke = { id: uid(), by: p.id, color: a.color.toLowerCase(), width: a.width, points };
    room.whiteboard.strokes.push(stroke);
    if (room.whiteboard.strokes.length > BOARD_KEEP) room.whiteboard.strokes.shift();
    return done([eventTo(boardPeople(room), { kind: "wb.stroke", stroke })], false);
  }],

  "wb.undo": [SELF, (room, p) => {
    if (!boardOpenFor(room, p)) return INVALID;
    const strokes = room.whiteboard.strokes;
    const at = strokes.findLastIndex((st) => st.by === p.id);
    if (at < 0) return INVALID;
    const [gone] = strokes.splice(at, 1);
    return done([eventTo(boardPeople(room), { kind: "wb.remove", id: gone.id })], false);
  }],

  "wb.clear": [SELF, (room, p) => {
    if (!boardOpenFor(room, p)) return INVALID;
    if (room.whiteboard.by !== p.id && !isMod(p)) return FORBIDDEN;
    room.whiteboard.strokes = [];
    return done([eventTo(boardPeople(room), { kind: "wb.clear" })], false);
  }],

  "wb.sync": [SELF, (room, p, a, now) => {
    if (!boardOpenFor(room, p)) return INVALID;
    const { list, ok } = limit(p.syncTimes, now, 1);
    p.syncTimes = list;
    if (!ok) return { error: "rate_limited" };
    return done([eventTo([p.id], { kind: "wb.board", strokes: room.whiteboard.strokes })], false);
  }],

  rename: [SELF, (room, p, a) => {
    const target = room.participants.get(a.id);
    const name = cleanName(a.name);
    if (!target || !name) return INVALID;
    if (!isMod(p) && (target !== p || !room.settings.allowRename)) return FORBIDDEN;
    target.name = name;
    return done();
  }],

  "poll.vote": [SELF, (room, p, a) => {
    const poll = room.polls.find((x) => x.id === a.pollId);
    if (!poll || !poll.open || !Number.isInteger(a.option) || a.option < 0 || a.option >= poll.options.length) return INVALID;
    poll.votes[p.id] = a.option;
    return done();
  }],

  "qa.ask": [SELF, (room, p, a, now) => {
    const text = cleanText(a.text, 500);
    if (!text) return INVALID;
    if (!spend(p, now)) return { error: "rate_limited" };
    room.questions.push({ id: uid(), from: p.id, fromName: p.name, text, upvotes: [], answered: false, ts: now });
    if (room.questions.length > QA_KEEP) room.questions.shift();
    return done();
  }],

  "qa.upvote": [SELF, (room, p, a) => {
    const q = room.questions.find((x) => x.id === a.qid);
    if (!q) return INVALID;
    q.upvotes = q.upvotes.includes(p.id) ? q.upvotes.filter((id) => id !== p.id) : [...q.upvotes, p.id];
    return done();
  }],

  "breakout.join": [SELF, (room, p, a) => {
    const b = room.breakouts;
    if (!isMod(p) && !room.settings.selfSelectBreakout) return FORBIDDEN;
    if (!b.open || (a.roomId !== null && !b.rooms.some((r) => r.id === a.roomId))) return INVALID;
    Object.assign(p, { breakout: a.roomId, screen: null });
    return done();
  }],

  admit: [MOD, (room, p, a) => {
    const targets = a.id === "all" ? [...room.participants.values()].filter((x) => x.state === "waiting") : [room.participants.get(a.id)];
    if (targets.some((t) => !t || t.state !== "waiting")) return INVALID;
    for (const t of targets) t.state = "in";
    return done(targets.length ? [eventTo(targets.map((t) => t.id), { kind: "admitted" })] : []);
  }],

  deny: [MOD, (room, p, a) => {
    const t = room.participants.get(a.id);
    if (!t || t.state !== "waiting") return INVALID;
    removeSeat(room, t.id);
    return done([{ type: "kick", id: t.id, reason: "denied" }]);
  }],

  muteAll: [MOD, (room, p) => {
    const muted = inside(room).filter((t) => !isMod(t) && t.audio);
    for (const t of muted) t.audio = false;
    return done(muted.length ? [eventTo(muted.map((t) => t.id), { kind: "muted", by: p.name })] : []);
  }],

  mute: [MOD, (room, p, a) => target(room, a.id, (t) => {
    t.audio = false;
    return done([eventTo([t.id], { kind: "muted", by: p.name })]);
  })],

  askUnmute: [MOD, (room, p, a) => target(room, a.id, (t) => {
    t.mayUnmute = true;
    return done([eventTo([t.id], { kind: "askUnmute", by: p.name })]);
  })],

  stopVideo: [MOD, (room, p, a) => target(room, a.id, (t) => {
    t.video = false;
    return done([eventTo([t.id], { kind: "videoStopped", by: p.name })]);
  })],

  remove: [MOD, (room, p, a) => {
    const t = room.participants.get(a.id);
    if (!t || t === p) return INVALID;
    if (t.role === "host") return FORBIDDEN;
    removeSeat(room, t.id);
    room.banned.add(t.clientId);
    return done([{ type: "kick", id: t.id, reason: "removed" }]);
  }],

  settings: [MOD, (room, p, a) => {
    const next = {};
    for (const [key, rule] of Object.entries(SETTINGS)) {
      if (!(key in a)) continue;
      const ok = rule === "bool" ? typeof a[key] === "boolean" : rule.includes(a[key]);
      if (!ok) return INVALID;
      next[key] = a[key];
    }
    Object.assign(room.settings, next);
    if (next.waitingRoom === false) return ACTIONS.admit[1](room, p, { id: "all" });
    return done();
  }],

  lock: [MOD, (room, p, a) => {
    room.locked = !!a.on;
    return done();
  }],

  spotlight: [MOD, (room, p, a) => {
    if (a.id === null) {
      room.spotlight = null;
      return done();
    }
    return target(room, a.id, (t) => {
      room.spotlight = t.id;
      return done();
    });
  }],

  "poll.create": [MOD, (room, p, a) => {
    const question = cleanText(a.question, 300);
    const options = Array.isArray(a.options) ? a.options.map((o) => cleanText(o, 120)) : [];
    if (!question || options.length < 2 || options.length > 10 || options.some((o) => !o)) return INVALID;
    const poll = { id: uid(), question, options, votes: {}, open: true, by: p.id };
    room.polls.push(poll);
    return done([eventTo("all", { kind: "poll", id: poll.id })]);
  }],

  "poll.close": [MOD, (room, p, a) => {
    const poll = room.polls.find((x) => x.id === a.pollId);
    if (!poll) return INVALID;
    poll.open = false;
    return done();
  }],

  "qa.answer": [MOD, (room, p, a) => {
    const q = room.questions.find((x) => x.id === a.qid);
    if (!q) return INVALID;
    q.answered = !q.answered;
    return done();
  }],

  "breakout.create": [MOD, (room, p, a) => {
    if (!Number.isInteger(a.count) || a.count < 1 || a.count > 20 || room.breakouts.open) return INVALID;
    room.breakouts = { rooms: Array.from({ length: a.count }, (_, i) => ({ id: `b${i + 1}`, name: `Room ${i + 1}` })), open: false, closesAt: null };
    for (const t of room.participants.values()) t.assigned = null;
    return done();
  }],

  "breakout.assign": [MOD, (room, p, a) => {
    if (a.roomId !== null && !room.breakouts.rooms.some((r) => r.id === a.roomId)) return INVALID;
    return target(room, a.id, (t) => {
      t.assigned = a.roomId;
      return done();
    });
  }],

  "breakout.auto": [MOD, (room) => {
    const rooms = room.breakouts.rooms;
    if (!rooms.length) return INVALID;
    inside(room).filter((t) => !isMod(t)).sort(byJoin).forEach((t, i) => (t.assigned = rooms[i % rooms.length].id));
    return done();
  }],

  "breakout.open": [MOD, (room) => {
    const b = room.breakouts;
    if (!b.rooms.length || b.open) return INVALID;
    b.open = true;
    for (const t of inside(room)) Object.assign(t, { breakout: t.assigned, screen: null });
    return done([eventTo("all", { kind: "breakoutOpened" })]);
  }],

  "breakout.broadcast": [MOD, (room, p, a) => {
    const text = cleanText(a.text, 300);
    if (!text) return INVALID;
    return done([eventTo("all", { kind: "broadcast", text, from: p.name })]);
  }],

  "breakout.close": [MOD, (room, p, a, now) => {
    const b = room.breakouts;
    if (!b.open || b.closesAt !== null) return INVALID;
    b.closesAt = now + BREAKOUT_CLOSE_MS;
    return done([eventTo("all", { kind: "breakoutClosing", at: b.closesAt })]);
  }],

  transferHost: [HOST, (room, p, a) => {
    const t = room.participants.get(a.id);
    if (!t || t === p || t.state !== "in") return INVALID;
    p.role = "cohost";
    t.role = "host";
    return done();
  }],

  role: [HOST, (room, p, a) => {
    if (!["cohost", "guest"].includes(a.role)) return INVALID;
    return target(room, a.id, (t) => {
      if (t.role === "host") return INVALID;
      t.role = a.role;
      return done();
    });
  }],

  end: [HOST, (room) => {
    room.ended = true;
    return done([{ type: "end" }]);
  }],

  record: [SELF, (room, p, a, now) => {
    if (a.on && !room.limits.recording) return { error: "plan" };
    const mayStop = p.role === "host" || room.recording?.by === p.id;
    if (a.on ? p.role !== "host" : !mayStop) return FORBIDDEN;
    room.recording = a.on ? { by: p.id, since: now } : null;
    return done([eventTo("all", { kind: "recording", on: !!a.on })]);
  }],
};

function target(room, id, fn) {
  const t = room.participants.get(id);
  if (!t || t.state !== "in") return INVALID;
  return fn(t);
}

export function act(room, actorId, action, now) {
  const p = room.participants.get(actorId);
  if (!p) return { error: "not_found" };
  const entry = ACTIONS[action?.type];
  if (!entry) return INVALID;
  const [level, run] = entry;
  if (p.state !== "in" || room.ended) return FORBIDDEN;
  if (level === MOD && !isMod(p)) return FORBIDDEN;
  if (level === HOST && p.role !== "host") return FORBIDDEN;
  if (action.type.startsWith("breakout.") && action.type !== "breakout.join" && !room.limits.breakouts) return { error: "plan" };
  return run(room, p, action, now);
}

export const endsAt = (room) => (room.limits.meetingMinutes && room.startedAt ? room.startedAt + room.limits.meetingMinutes * 60_000 : null);

/* The plan's meeting length: a warning five minutes before, then the meeting ends for everyone. */
export function checkTime(room, now) {
  const end = endsAt(room);
  if (!end || room.ended) return [];
  if (now >= end) {
    room.ended = true;
    return [{ type: "end", reason: "time_limit" }];
  }
  if (!room.warnedEnd && now >= end - END_WARNING_MS) {
    room.warnedEnd = true;
    return [eventTo("all", { kind: "ending", at: end })];
  }
  return [];
}

/* ---------- per-viewer snapshot ---------- */

export function view(room, viewerId) {
  const me = room.participants.get(viewerId);
  const mod = !!me && isMod(me);
  return {
    code: room.code,
    title: room.title,
    you: viewerId,
    startedAt: room.startedAt,
    endsAt: endsAt(room),
    limits: { participants: room.limits.participants, recording: room.limits.recording, breakouts: room.limits.breakouts },
    ended: room.ended,
    locked: room.locked,
    settings: { ...room.settings },
    recording: room.recording,
    spotlight: room.spotlight,
    breakouts: { ...room.breakouts, rooms: room.breakouts.rooms.map((r) => ({ ...r })) },
    whiteboard: { open: room.whiteboard.open, by: room.whiteboard.by, breakout: room.whiteboard.breakout, count: room.whiteboard.strokes.length },
    participants: inside(room).sort(byJoin).map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      audio: p.audio,
      video: p.video,
      hand: p.hand,
      captions: p.captions,
      screen: p.screen,
      breakout: p.breakout,
      assigned: mod || p.id === viewerId ? p.assigned : null,
      connected: p.connected,
      joinedAt: p.joinedAt,
    })),
    waiting: mod ? [...room.participants.values()].filter((p) => p.state === "waiting").map((p) => ({ id: p.id, name: p.name })) : [],
    chat: room.chat
      .filter((m) => (m.to === null ? m.breakout === (me?.breakout ?? null) : m.from === viewerId || m.to === viewerId))
      .map((m) => ({ id: m.id, from: m.from, fromName: m.fromName, to: m.to, toName: m.toName, text: m.text, ts: m.ts })),
    polls: room.polls.map((poll) => {
      const votes = Object.values(poll.votes);
      return {
        id: poll.id,
        question: poll.question,
        open: poll.open,
        options: poll.options.map((text, i) => ({ text, votes: votes.filter((v) => v === i).length })),
        total: votes.length,
        myVote: poll.votes[viewerId] ?? null,
      };
    }),
    questions: room.questions.map((q) => ({
      id: q.id,
      fromName: q.fromName,
      text: q.text,
      ts: q.ts,
      answered: q.answered,
      upvotes: q.upvotes.length,
      upvoted: q.upvotes.includes(viewerId),
    })),
  };
}
