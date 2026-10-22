/*
 * Local accounts: email + password (scrypt), optional authenticator-app
 * codes (RFC 6238), server-side sessions keyed by a hash of a random token.
 * Stores are sealed by the vault. Nothing leaves this machine.
 */
import { createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { COMMON_WORDS } from "./common-passwords.js";
import { openVault } from "./vault.js";

const scrypt = promisify(scryptCb);
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const SESSION_IDLE_MS = 60 * 60 * 1000;
export const PASSWORD_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const TOTP_STEP = 30_000;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const cleanEmail = (e) => (typeof e === "string" ? e.trim().toLowerCase() : "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 32, SCRYPT);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

async function verifyPassword(password, stored) {
  const [, salt, key] = stored.split("$");
  const got = await scrypt(String(password ?? ""), Buffer.from(salt, "base64"), 32, SCRYPT);
  return timingSafeEqual(got, Buffer.from(key, "base64"));
}

/* Used for unknown emails so a miss costs the same time as a wrong password. */
const DUMMY_HASH = await hashPassword(randomBytes(12).toString("hex"));

export function strongEnough(password, { email = "", name = "" } = {}) {
  if (typeof password !== "string" || password.length < 10 || password.length > 200) return false;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((r) => r.test(password)).length;
  if (classes < 3) return false;
  const lower = password.toLowerCase();
  const personal = [email.split("@")[0], ...name.toLowerCase().split(/\s+/)].filter((w) => w.length >= 3);
  return ![...COMMON_WORDS, ...personal].some((w) => lower.includes(w));
}

function base32(buf) {
  let bits = "";
  for (const b of buf) bits += b.toString(2).padStart(8, "0");
  return bits.match(/.{1,5}/g).map((c) => B32[parseInt(c.padEnd(5, "0"), 2)]).join("");
}

function unbase32(s) {
  const bits = [...s.replace(/=+$/, "")].map((c) => B32.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
}

export function totpCode(secret, now, offset = 0) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / TOTP_STEP) + offset));
  const mac = createHmac("sha1", unbase32(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/* Accepts the current step or one either side; refuses a step already used. */
function checkTotp(user, code, now) {
  if (!/^\d{6}$/.test(String(code ?? ""))) return false;
  for (const offset of [0, -1, 1]) {
    const step = Math.floor(now / TOTP_STEP) + offset;
    if (step > (user.totpLastStep ?? -1) && totpCode(user.totpSecret, now, offset) === code) {
      user.totpLastStep = step;
      return true;
    }
  }
  return false;
}

export function openAccounts(dataDir, clock = { now: () => Date.now() }) {
  const vault = openVault(dataDir);
  const usersFile = join(dataDir, "users.json");
  const sessionsFile = join(dataDir, "sessions.json");
  const users = new Map(vault.readJson(usersFile, []).map((u) => [u.id, u]));
  const sessions = new Map(Object.entries(vault.readJson(sessionsFile, {})));
  const failures = new Map();

  const saveUsers = () => vault.writeJson(usersFile, [...users.values()]);
  const saveSessions = () => vault.writeJson(sessionsFile, Object.fromEntries(sessions));
  const byEmail = (email) => [...users.values()].find((u) => u.email === email);
  const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, totp: !!u.totpEnabled, passwordExpired: clock.now() - u.passwordChangedAt > PASSWORD_MAX_AGE_MS });

  function startSession(user) {
    const token = randomBytes(32).toString("base64url");
    sessions.set(sha256(token), { userId: user.id, lastSeen: clock.now() });
    saveSessions();
    return token;
  }

  function dropSessionsOf(userId) {
    for (const [k, s] of sessions) if (s.userId === userId) sessions.delete(k);
    saveSessions();
  }

  return {
    async signUp({ email, name, password } = {}) {
      const e = cleanEmail(email);
      const n = typeof name === "string" ? name.trim().slice(0, 40) : "";
      if (!EMAIL.test(e) || e.length > 200 || !n) return { error: "invalid" };
      if (!strongEnough(password, { email: e, name: n })) return { error: "weak_password" };
      const passHash = await hashPassword(password);
      if (byEmail(e)) return { error: "email_taken" };
      const now = clock.now();
      const user = { id: randomUUID(), email: e, name: n, passHash, passwordChangedAt: now, createdAt: now };
      users.set(user.id, user);
      saveUsers();
      return { user: publicUser(user) };
    },

    async signIn({ email, password, totp } = {}) {
      const e = cleanEmail(email);
      const now = clock.now();
      const prior = failures.get(e);
      if (prior?.lockedUntil > now) return { error: "locked" };
      /* Count the attempt before the slow hash, so a burst of parallel guesses all lands on one counter. */
      const attempt = prior && now - prior.firstAt < LOCK_MS ? prior : { count: 0, firstAt: now };
      attempt.count += 1;
      failures.set(e, attempt);
      const fail = () => {
        if (attempt.count >= MAX_FAILURES) attempt.lockedUntil = now + LOCK_MS;
        return { error: "invalid" };
      };
      const user = byEmail(e);
      const ok = await verifyPassword(password, user?.passHash ?? DUMMY_HASH);
      if (!user || !ok) return fail();
      if (user.totpEnabled) {
        if (!totp) {
          attempt.count -= 1;
          return { error: "totp_required" };
        }
        if (!checkTotp(user, totp, now)) return fail();
        saveUsers();
      }
      failures.delete(e);
      return { user: publicUser(user), token: startSession(user) };
    },

    session(token) {
      if (typeof token !== "string" || !token) return null;
      const key = sha256(token);
      const s = sessions.get(key);
      const now = clock.now();
      if (!s || now - s.lastSeen > SESSION_IDLE_MS) {
        if (s) {
          sessions.delete(key);
          saveSessions();
        }
        return null;
      }
      const user = users.get(s.userId);
      if (!user) return null;
      if (now - s.lastSeen > 60_000) {
        s.lastSeen = now;
        saveSessions();
      } else s.lastSeen = now;
      return publicUser(user);
    },

    signOut(token) {
      if (sessions.delete(sha256(String(token ?? "")))) saveSessions();
    },

    get: (id) => (users.has(id) ? publicUser(users.get(id)) : null),

    rename(userId, name) {
      const user = users.get(userId);
      const n = typeof name === "string" ? name.trim().slice(0, 40) : "";
      if (!user || !n) return { error: "invalid" };
      user.name = n;
      saveUsers();
      return { user: publicUser(user) };
    },

    async changePassword(userId, current, next) {
      const user = users.get(userId);
      if (!user || !(await verifyPassword(current, user.passHash))) return { error: "invalid" };
      if (!strongEnough(next, { email: user.email, name: user.name }) || next === current) return { error: "weak_password" };
      user.passHash = await hashPassword(next);
      user.passwordChangedAt = clock.now();
      saveUsers();
      dropSessionsOf(userId);
      return { user: publicUser(user) };
    },

    /* For the owner of this machine (npm run reset-password); there is no email to send a link to. */
    async resetPassword(email) {
      const user = byEmail(cleanEmail(email));
      if (!user) return null;
      const temp = `${randomBytes(12).toString("base64url")}-A1`;
      user.passHash = await hashPassword(temp);
      user.passwordChangedAt = 0;
      saveUsers();
      dropSessionsOf(user.id);
      failures.delete(user.email);
      return temp;
    },

    beginTotp(userId) {
      const user = users.get(userId);
      if (user.totpEnabled) return { error: "already_on" };
      user.totpPending = base32(randomBytes(20));
      saveUsers();
      const label = `${encodeURIComponent("yac meet")}:${encodeURIComponent(user.email)}`;
      return { secret: user.totpPending, uri: `otpauth://totp/${label}?secret=${user.totpPending}&issuer=${encodeURIComponent("yac meet")}` };
    },

    confirmTotp(userId, code) {
      const user = users.get(userId);
      if (!user?.totpPending) return { error: "invalid" };
      const probe = { totpSecret: user.totpPending, totpLastStep: user.totpLastStep };
      if (!checkTotp(probe, code, clock.now())) return { error: "invalid" };
      Object.assign(user, { totpSecret: user.totpPending, totpEnabled: true, totpLastStep: probe.totpLastStep });
      delete user.totpPending;
      saveUsers();
      return { user: publicUser(user) };
    },

    disableTotp(userId, code) {
      const user = users.get(userId);
      if (!user?.totpEnabled || !checkTotp(user, code, clock.now())) return { error: "invalid" };
      Object.assign(user, { totpEnabled: false, totpSecret: null });
      saveUsers();
      return { user: publicUser(user) };
    },

    newFeedToken(userId) {
      const user = users.get(userId);
      const token = randomBytes(24).toString("base64url");
      user.feedHash = sha256(token);
      saveUsers();
      return token;
    },

    userByFeedToken(token) {
      if (typeof token !== "string" || !token) return null;
      const h = sha256(token);
      const user = [...users.values()].find((u) => u.feedHash && u.feedHash === h);
      return user ? publicUser(user) : null;
    },
  };
}
