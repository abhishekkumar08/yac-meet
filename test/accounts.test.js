import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccounts, totpCode, PASSWORD_MAX_AGE_MS, SESSION_IDLE_MS, LOCK_MS } from "../server/accounts.js";

const GOOD = "Meeting-Room-42";
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "yac-meet-acct-"));
  let t = 1_800_000_000_000;
  const clock = { now: () => t, advance: (ms) => (t += ms) };
  return { dir, clock, accounts: openAccounts(dir, clock) };
};

describe("sign up", () => {
  test("creates an account and never stores the password itself", async () => {
    const { dir, accounts } = fresh();
    const res = await accounts.signUp({ email: " Hana@Example.TEST ", name: "Hana", password: GOOD });
    assert.equal(res.user.email, "hana@example.test");
    assert.equal(res.user.name, "Hana");
    assert.equal("passHash" in res.user, false);
    const file = readFileSync(join(dir, "users.json"), "utf8");
    assert.equal(file.includes(GOOD), false);
    assert.equal(file.includes("hana@example.test"), false);
    assert.equal(statSync(join(dir, "users.json")).mode & 0o777, 0o600);
  });

  test("rejects weak, common or name-based passwords", async () => {
    const { accounts } = fresh();
    for (const password of ["short1!A", "alllowercaseletters", "Password1234", "hana-Hana-2026", "qwertyuiop12"]) {
      assert.equal((await accounts.signUp({ email: "hana@example.test", name: "Hana", password })).error, "weak_password", password);
    }
  });

  test("rejects a second account with the same email and bad emails", async () => {
    const { accounts } = fresh();
    await accounts.signUp({ email: "a@example.test", name: "A", password: GOOD });
    assert.equal((await accounts.signUp({ email: "A@example.test", name: "A2", password: GOOD })).error, "email_taken");
    assert.equal((await accounts.signUp({ email: "not-an-email", name: "B", password: GOOD })).error, "invalid");
  });
});

describe("sign in and sessions", () => {
  async function withUser() {
    const f = fresh();
    await f.accounts.signUp({ email: "hana@example.test", name: "Hana", password: GOOD });
    return f;
  }

  test("right password gives a new random session each time; the store keeps only its hash", async () => {
    const { dir, accounts } = await withUser();
    const a = await accounts.signIn({ email: "hana@example.test", password: GOOD });
    const b = await accounts.signIn({ email: "hana@example.test", password: GOOD });
    assert.ok(a.token.length >= 40);
    assert.notEqual(a.token, b.token);
    assert.equal(accounts.session(a.token).email, "hana@example.test");
    assert.equal(readFileSync(join(dir, "sessions.json"), "utf8").includes(a.token), false);
  });

  test("unknown email and wrong password fail the same way", async () => {
    const { accounts } = await withUser();
    assert.deepEqual(await accounts.signIn({ email: "nobody@example.test", password: GOOD }), { error: "invalid" });
    assert.deepEqual(await accounts.signIn({ email: "hana@example.test", password: "Wrong-Password-1" }), { error: "invalid" });
  });

  test("five failures lock the account for a while, even for the right password", async () => {
    const { accounts, clock } = await withUser();
    for (let i = 0; i < 5; i++) await accounts.signIn({ email: "hana@example.test", password: "Wrong-Password-1" });
    assert.deepEqual(await accounts.signIn({ email: "hana@example.test", password: GOOD }), { error: "locked" });
    assert.deepEqual(await accounts.signIn({ email: "ghost@example.test", password: "x" }), { error: "invalid" });
    clock.advance(LOCK_MS + 1);
    assert.ok((await accounts.signIn({ email: "hana@example.test", password: GOOD })).token);
  });

  test("sessions end after an hour without activity and slide while used", async () => {
    const { accounts, clock } = await withUser();
    const { token } = await accounts.signIn({ email: "hana@example.test", password: GOOD });
    clock.advance(SESSION_IDLE_MS - 1000);
    assert.ok(accounts.session(token));
    clock.advance(SESSION_IDLE_MS - 1000);
    assert.ok(accounts.session(token));
    clock.advance(SESSION_IDLE_MS + 1);
    assert.equal(accounts.session(token), null);
  });

  test("sign out destroys the session on the server", async () => {
    const { accounts } = await withUser();
    const { token } = await accounts.signIn({ email: "hana@example.test", password: GOOD });
    accounts.signOut(token);
    assert.equal(accounts.session(token), null);
  });

  test("sessions survive a server restart", async () => {
    const { dir, accounts, clock } = await withUser();
    const { token } = await accounts.signIn({ email: "hana@example.test", password: GOOD });
    assert.equal(openAccounts(dir, clock).session(token)?.email, "hana@example.test");
  });
});

describe("password change and age", () => {
  test("needs the current password, rotates every session, and resets the age", async () => {
    const { accounts, clock } = fresh();
    const { user } = await accounts.signUp({ email: "hana@example.test", name: "Hana", password: GOOD });
    const { token } = await accounts.signIn({ email: "hana@example.test", password: GOOD });
    assert.equal(accounts.session(token).passwordExpired, false);
    clock.advance(PASSWORD_MAX_AGE_MS + 1);
    assert.equal(accounts.get(user.id).passwordExpired, true);
    const late = await accounts.signIn({ email: "hana@example.test", password: GOOD });
    assert.equal((await accounts.changePassword(user.id, "Wrong-Password-1", "Another-Room-77")).error, "invalid");
    assert.equal((await accounts.changePassword(user.id, GOOD, "weak")).error, "weak_password");
    assert.equal((await accounts.changePassword(user.id, GOOD, "Another-Room-77")).error, undefined);
    assert.equal(accounts.session(late.token), null);
    const again = await accounts.signIn({ email: "hana@example.test", password: "Another-Room-77" });
    assert.equal(accounts.session(again.token).passwordExpired, false);
  });
});

describe("two-step sign-in (authenticator app)", () => {
  test("setup needs a valid code; afterwards sign-in needs one too", async () => {
    const { accounts, clock } = fresh();
    const { user } = await accounts.signUp({ email: "hana@example.test", name: "Hana", password: GOOD });
    const { secret, uri } = accounts.beginTotp(user.id);
    assert.match(uri, /^otpauth:\/\/totp\/yac%20meet:hana%40example\.test\?secret=[A-Z2-7]+&issuer=yac%20meet$/);
    assert.equal(accounts.confirmTotp(user.id, "000000").error, "invalid");
    assert.equal(accounts.confirmTotp(user.id, totpCode(secret, clock.now())).error, undefined);
    assert.deepEqual(await accounts.signIn({ email: "hana@example.test", password: GOOD }), { error: "totp_required" });
    assert.deepEqual(await accounts.signIn({ email: "hana@example.test", password: GOOD, totp: "123456" }), { error: "invalid" });
    const used = totpCode(secret, clock.now());
    assert.deepEqual(await accounts.signIn({ email: "hana@example.test", password: GOOD, totp: used }), { error: "invalid" });
    clock.advance(30_000);
    assert.ok((await accounts.signIn({ email: "hana@example.test", password: GOOD, totp: totpCode(secret, clock.now()) })).token);
  });

  test("totpCode matches the RFC 6238 test vector", () => {
    const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    assert.equal(totpCode(secret, 59_000), "287082");
    assert.equal(totpCode(secret, 1111111109_000), "081804");
  });
});

describe("owner-run password reset", () => {
  test("gives a random one-time password that must be changed, and ends every session", async () => {
    const { accounts } = fresh();
    await accounts.signUp({ email: "hana@example.test", name: "Hana", password: GOOD });
    const { token } = await accounts.signIn({ email: "hana@example.test", password: GOOD });
    const temp = await accounts.resetPassword("HANA@example.test");
    assert.ok(temp.length >= 16);
    assert.equal(accounts.session(token), null);
    const res = await accounts.signIn({ email: "hana@example.test", password: temp });
    assert.equal(res.user.passwordExpired, true);
    assert.equal(await accounts.resetPassword("nobody@example.test"), null);
  });
});

describe("calendar feed token", () => {
  test("a new token replaces the old one and resolves to the user", async () => {
    const { accounts } = fresh();
    const { user } = await accounts.signUp({ email: "hana@example.test", name: "Hana", password: GOOD });
    const first = accounts.newFeedToken(user.id);
    const second = accounts.newFeedToken(user.id);
    assert.equal(accounts.userByFeedToken(first), null);
    assert.equal(accounts.userByFeedToken(second).id, user.id);
  });
});
