import { createRoom, join, act } from "../shared/room.js";

export const T0 = 1_000_000;

export function mkRoom(extra = {}) {
  return createRoom({ code: "abc-defg-hij", title: "Standup", hostKeyHash: "h", ...extra });
}

let n = 0;
export function enter(room, name, opts = {}) {
  const res = join(room, { clientId: opts.clientId ?? `c-${name}-${n++}`, name, isHostKey: !!opts.host, ...opts }, opts.now ?? T0 + n);
  if (res.error) throw new Error(`join failed: ${res.error}`);
  return res.participant;
}

export function ok(res) {
  if (res.error) throw new Error(`expected ok, got ${res.error}`);
  return res;
}

export function setup() {
  const room = mkRoom();
  const host = enter(room, "Hana", { host: true });
  const ana = enter(room, "Ana");
  const bo = enter(room, "Bo");
  return { room, host, ana, bo, act: (who, action, now = T0 + 10_000) => act(room, who.id, action, now) };
}
