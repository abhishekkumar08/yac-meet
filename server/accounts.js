/*
 * Accounts: email + password (scrypt) or single sign-on, optional
 * authenticator-app codes (RFC 6238), server-side sessions keyed by a hash of
 * a random token. Every user belongs to exactly one organization.
 * 2-step secrets are sealed with the vault before they reach the database.
 */
import { createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { COMMON_WORDS } from "./common-passwords.js";

const scrypt = promisify(scryptCb);
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const SESSION_IDLE_MS = 60 * 60 * 1000;
export const PASSWORD_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
export const LOCK_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;
const TOTP_STEP = 30_000;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const cleanEmail = (e) => (typeof e === "string" ? e.trim().toLowerCase() : "");
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const cleanName = (n) => (typeof n === "string" ? n.trim().slice(0, 40) : "");

export async function hashPassword(password) {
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

/* The step a code matches (current or one either side), refusing steps already used; null if none. */
function matchTotp(secret, lastStep, code, now) {
  if (!/^\d{6}$/.test(String(code ?? ""))) return null;
  for (const offset of [0, -1, 1]) {
    const step = Math.floor(now / TOTP_STEP) + offset;
    if (step > (lastStep ?? -1) && totpCode(secret, now, offset) === code) return step;
  }
  return null;
}

const USER_COLS = "u.id, u.org_id, u.email, u.name, u.role, u.pass_hash, u.password_changed_at, u.totp_enabled, u.totp_secret, u.totp_pending, u.totp_last_step, u.disabled, u.deleted_at, u.sso_subject, o.status as org_status";

export function openAccounts(db, vault, { clock = { now: () => Date.now() }, productName = "yac meet" } = {}) {
  const failures = new Map();

  const publicUser = (u) => ({
    id: u.id,
    orgId: u.org_id,
    email: u.email,
    name: u.name,
    role: u.role,
    totp: !!u.totp_enabled,
    sso: !u.pass_hash,
    passwordExpired: !!u.pass_hash && clock.now() - Number(u.password_changed_at) > PASSWORD_MAX_AGE_MS,
  });

  const userById = (id, q = db) => q.one(`select ${USER_COLS} from users u join orgs o on o.id = u.org_id where u.id = $1`, [id]);
  const userByEmail = (email, q = db) => q.one(`select ${USER_COLS} from users u join orgs o on o.id = u.org_id where u.email = $1`, [email]);
  const usable = (u) => u && !u.disabled && !u.deleted_at && (u.org_status === "active" || u.role === "owner");

  async function startSession(user) {
    const token = randomBytes(32).toString("base64url");
    await db.query("insert into sessions (token_hash, user_id, org_id, last_seen) values ($1, $2, $3, $4)", [sha256(token), user.id, user.org_id, clock.now()]);
    return token;
  }

  const dropSessionsOf = (userId, q = db) => q.query("delete from sessions where user_id = $1", [userId]);

  return {
    publicUser,
    userById,
    dropSessionsOf,

    /* Validates and inserts a user inside the caller's transaction. */
    async createUser(q, { orgId, email, name, password, role = "member", ssoSubject = null }) {
      const e = cleanEmail(email);
      const n = cleanName(name);
      if (!EMAIL.test(e) || e.length > 200 || !n) return { error: "invalid" };
      if (ssoSubject === null && !strongEnough(password, { email: e, name: n })) return { error: "weak_password" };
      const passHash = ssoSubject === null ? await hashPassword(password) : null;
      if (await q.one("select 1 from users where email = $1", [e])) return { error: "email_taken" };
      const now = clock.now();
      const row = await q.one(
        "insert into users (id, org_id, email, name, role, pass_hash, password_changed_at, sso_subject, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *",
        [randomUUID(), orgId, e, n, role, passHash, now, ssoSubject, now],
      );
      return { user: publicUser(row) };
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
      const user = await userByEmail(e);
      const fail = () => {
        if (attempt.count >= MAX_FAILURES) attempt.lockedUntil = now + LOCK_MS;
        return { error: "invalid", userId: user?.id ?? null, orgId: user?.org_id ?? null };
      };
      const ok = await verifyPassword(password, user?.pass_hash ?? DUMMY_HASH);
      if (!usable(user) || !ok) return fail();
      if (user.totp_enabled) {
        if (!totp) {
          attempt.count -= 1;
          return { error: "totp_required" };
        }
        const step = matchTotp(vault.openText(user.totp_secret), user.totp_last_step, totp, now);
        if (step === null) return fail();
        const claimed = await db.query("update users set totp_last_step = $2 where id = $1 and coalesce(totp_last_step, -1) < $2 returning id", [user.id, step]);
        if (!claimed.length) return fail();
      }
      failures.delete(e);
      return { user: publicUser(user), token: await startSession(user) };
    },

    /* For single sign-on: the identity provider already checked who this is. */
    async signInVerified(userId) {
      const user = await userById(userId);
      if (!usable(user)) return { error: "invalid" };
      return { user: publicUser(user), token: await startSession(user) };
    },

    async session(token) {
      if (typeof token !== "string" || !token) return null;
      const key = sha256(token);
      const now = clock.now();
      const s = await db.one("select user_id, last_seen from sessions where token_hash = $1", [key]);
      if (!s || now - Number(s.last_seen) > SESSION_IDLE_MS) {
        if (s) await db.query("delete from sessions where token_hash = $1", [key]);
        return null;
      }
      const user = await userById(s.user_id);
      if (!usable(user)) return null;
      if (now - Number(s.last_seen) > 60_000) await db.query("update sessions set last_seen = $2 where token_hash = $1", [key, now]);
      return publicUser(user);
    },

    signOut: (token) => db.query("delete from sessions where token_hash = $1", [sha256(String(token ?? ""))]),

    async get(id) {
      const u = await userById(id);
      return u ? publicUser(u) : null;
    },

    async rename(userId, name) {
      const n = cleanName(name);
      if (!n) return { error: "invalid" };
      const row = await db.one("update users set name = $2 where id = $1 returning *", [userId, n]);
      return row ? { user: publicUser(row) } : { error: "invalid" };
    },

    async changePassword(userId, current, next) {
      const user = await userById(userId);
      if (!user?.pass_hash || !(await verifyPassword(current, user.pass_hash))) return { error: "invalid" };
      if (!strongEnough(next, { email: user.email, name: user.name }) || next === current) return { error: "weak_password" };
      await db.query("update users set pass_hash = $2, password_changed_at = $3 where id = $1", [userId, await hashPassword(next), clock.now()]);
      await dropSessionsOf(userId);
      return { user: publicUser(await userById(userId)) };
    },

    /* For the person running a self-hosted install (npm run reset-password); there may be no email to send a link to. */
    async resetPassword(email) {
      const user = await userByEmail(cleanEmail(email));
      if (!user) return null;
      const temp = `${randomBytes(12).toString("base64url")}-A1`;
      await db.query("update users set pass_hash = $2, password_changed_at = 0 where id = $1", [user.id, await hashPassword(temp)]);
      await dropSessionsOf(user.id);
      failures.delete(user.email);
      return temp;
    },

    async beginTotp(userId) {
      const user = await userById(userId);
      if (user.totp_enabled) return { error: "already_on" };
      const secret = base32(randomBytes(20));
      await db.query("update users set totp_pending = $2 where id = $1", [userId, vault.sealText(secret)]);
      const label = `${encodeURIComponent(productName)}:${encodeURIComponent(user.email)}`;
      return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(productName)}` };
    },

    async confirmTotp(userId, code) {
      const user = await userById(userId);
      if (!user?.totp_pending) return { error: "invalid" };
      const secret = vault.openText(user.totp_pending);
      const step = matchTotp(secret, user.totp_last_step, code, clock.now());
      if (step === null) return { error: "invalid" };
      const row = await db.one("update users set totp_secret = totp_pending, totp_pending = null, totp_enabled = true, totp_last_step = $2 where id = $1 returning *", [userId, step]);
      return { user: publicUser(row) };
    },

    async disableTotp(userId, code) {
      const user = await userById(userId);
      if (!user?.totp_enabled) return { error: "invalid" };
      const step = matchTotp(vault.openText(user.totp_secret), user.totp_last_step, code, clock.now());
      if (step === null) return { error: "invalid" };
      const row = await db.one("update users set totp_enabled = false, totp_secret = null, totp_last_step = $2 where id = $1 returning *", [userId, step]);
      return { user: publicUser(row) };
    },

    async newFeedToken(userId) {
      const token = randomBytes(24).toString("base64url");
      await db.query("update users set feed_hash = $2 where id = $1", [userId, sha256(token)]);
      return token;
    },

    async userByFeedToken(token) {
      if (typeof token !== "string" || !token) return null;
      const row = await db.one("select u.*, o.status as org_status from users u join orgs o on o.id = u.org_id where u.feed_hash = $1", [sha256(token)]);
      return usable(row) ? publicUser(row) : null;
    },
  };
}
