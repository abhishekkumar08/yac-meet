import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccounts, totpCode } from "../server/accounts.js";
import { ok, setup, T0 } from "./room-helpers.js";
import { boot, TEST_PASSWORD } from "./server-helpers.js";

const GOOD = "Meeting-Room-42";
const fresh = async () => {
  const accounts = openAccounts(mkdtempSync(join(tmpdir(), "yac-meet-r2-")));
  const { user } = await accounts.signUp({ email: "hana@example.test", name: "Hana", password: GOOD });
  return { accounts, user };
};

describe("review 2: accounts", () => {
  test("a burst of parallel wrong guesses still locks the account", async () => {
    const { accounts } = await fresh();
    await Promise.all(Array.from({ length: 8 }, () => accounts.signIn({ email: "hana@example.test", password: "Wrong-Password-1" })));
    assert.deepEqual(await accounts.signIn({ email: "hana@example.test", password: GOOD }), { error: "locked" });
  });

  test("wrong two-step codes count toward the lock", async () => {
    const { accounts, user } = await fresh();
    const { secret } = accounts.beginTotp(user.id);
    accounts.confirmTotp(user.id, totpCode(secret, Date.now()));
    for (let i = 0; i < 5; i++) await accounts.signIn({ email: "hana@example.test", password: GOOD, totp: "000000" });
    assert.deepEqual(await accounts.signIn({ email: "hana@example.test", password: GOOD, totp: "000000" }), { error: "locked" });
  });

  test("two-step codes can't be re-set up while on (turning off needs a code)", async () => {
    const { accounts, user } = await fresh();
    const { secret } = accounts.beginTotp(user.id);
    accounts.confirmTotp(user.id, totpCode(secret, Date.now()));
    assert.deepEqual(accounts.beginTotp(user.id), { error: "already_on" });
  });
});

describe("review 2: whiteboard sync", () => {
  test("asking for the whole board is limited to once a second", () => {
    const { ana, act } = setup();
    ok(act(ana, { type: "wb.open" }));
    ok(act(ana, { type: "wb.sync" }, T0));
    assert.deepEqual(act(ana, { type: "wb.sync" }, T0 + 10), { error: "rate_limited" });
    ok(act(ana, { type: "wb.sync" }, T0 + 1100));
  });
});

describe("review 2: API", () => {
  test("non-object JSON bodies are a 400, not a crash", async () => {
    const s = await boot();
    for (const body of ["null", "[]", "7"]) {
      const res = await s.api("/api/auth/signin", { method: "POST", headers: { "content-type": "application/json", origin: s.base }, body });
      assert.equal(res.status, 400, body);
    }
    await s.stop();
  });

  test("an expired password can only be changed: other actions are refused until then", async () => {
    const s = await boot();
    const temp = await s.server.accounts.resetPassword("hana@example.test");
    const res = await s.post("/api/auth/signin", { email: "hana@example.test", password: temp });
    const cookie = res.headers.get("set-cookie").split(";")[0];
    assert.equal((await s.post("/api/meetings", {}, cookie)).status, 403);
    assert.equal((await s.api("/api/me", { headers: { cookie } })).status, 200);
    assert.equal((await s.post("/api/me/password", { current: temp, next: "Fresh-Room-2026" }, cookie)).status, 204);
    const again = await s.post("/api/auth/signin", { email: "hana@example.test", password: "Fresh-Room-2026" });
    assert.equal((await s.post("/api/meetings", {}, again.headers.get("set-cookie").split(";")[0])).status, 201);
    await s.stop();
    void TEST_PASSWORD;
  });
});
