import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newCode } from "../shared/codes.js";

const hash = (key) => createHash("sha256").update(key).digest("hex");

/* ponytail: whole-file JSON rewrite per create; move to node:sqlite if meetings reach the thousands */
export function openStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "meetings.json");
  const meetings = new Map(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).map((m) => [m.code, m]) : []);

  const save = () => {
    writeFileSync(`${file}.tmp`, JSON.stringify([...meetings.values()], null, 1));
    renameSync(`${file}.tmp`, file);
  };

  return {
    create({ title, startsAt }, now = Date.now()) {
      let code = newCode();
      while (meetings.has(code)) code = newCode();
      const hostKey = randomBytes(24).toString("base64url");
      const meeting = { code, title, startsAt, hostKeyHash: hash(hostKey), createdAt: new Date(now).toISOString() };
      meetings.set(code, meeting);
      save();
      return { meeting, hostKey };
    },
    get: (code) => meetings.get(code) ?? null,
    ban(code, clientId) {
      const m = meetings.get(code);
      if (!m || m.banned?.includes(clientId)) return;
      m.banned = [...(m.banned ?? []), clientId];
      save();
    },
    checkHostKey(code, key) {
      const m = meetings.get(code);
      if (!m || typeof key !== "string" || !key) return false;
      return timingSafeEqual(Buffer.from(m.hostKeyHash), Buffer.from(hash(key)));
    },
  };
}
