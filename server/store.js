import { join } from "node:path";
import { newCode } from "../shared/codes.js";
import { openVault } from "./vault.js";

/* ponytail: whole-file sealed JSON rewrite per change; move to node:sqlite if meetings reach the thousands */
export function openStore(dataDir, vault = openVault(dataDir)) {
  const file = join(dataDir, "meetings.json");
  const meetings = new Map(vault.readJson(file, []).map((m) => [m.code, m]));
  const save = () => vault.writeJson(file, [...meetings.values()]);
  save();

  return {
    create({ title, startsAt, ownerId, personal = false }, now = Date.now()) {
      if (personal) {
        const existing = [...meetings.values()].find((m) => m.ownerId === ownerId && m.personal);
        if (existing) return existing;
      }
      let code = newCode();
      while (meetings.has(code)) code = newCode();
      const meeting = { code, title, startsAt, ownerId, personal, banned: [], createdAt: new Date(now).toISOString() };
      meetings.set(code, meeting);
      save();
      return meeting;
    },
    get: (code) => meetings.get(code) ?? null,
    ownedBy: (ownerId) => [...meetings.values()].filter((m) => m.ownerId === ownerId),
    remove(code, ownerId) {
      const m = meetings.get(code);
      if (!m || m.ownerId !== ownerId) return false;
      meetings.delete(code);
      save();
      return true;
    },
    ban(code, clientId) {
      const m = meetings.get(code);
      if (!m || m.banned?.includes(clientId)) return;
      m.banned = [...(m.banned ?? []), clientId];
      save();
    },
  };
}
