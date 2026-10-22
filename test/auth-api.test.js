import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { totpCode } from "../server/accounts.js";
import { boot, TEST_PASSWORD } from "./server-helpers.js";

let s;
before(async () => (s = await boot()));
after(() => s.stop());

const me = (cookie) => s.api("/api/me", { headers: cookie ? { cookie } : {} });

describe("session cookie", () => {
  test("sign-up sets an HttpOnly, Secure, SameSite cookie that expires, and never returns the token in the body", async () => {
    const res = await s.post("/api/auth/signup", { email: "cookie@example.test", name: "Cee", password: TEST_PASSWORD });
    assert.equal(res.status, 201);
    const set = res.headers.get("set-cookie");
    for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Expires="]) assert.ok(set.includes(attr), attr);
    const body = await res.json();
    assert.equal(JSON.stringify(body).includes(set.split(";")[0].split("=")[1]), false);
    assert.equal(body.user.email, "cookie@example.test");
  });

  test("me works with the cookie, and sign-out ends the session on the server", async () => {
    assert.equal((await me(s.hostCookie)).status, 200);
    const cookie = await (await s.post("/api/auth/signin", { email: "hana@example.test", password: TEST_PASSWORD })).headers.get("set-cookie").split(";")[0];
    assert.equal((await s.post("/api/auth/signout", {}, cookie)).status, 204);
    assert.equal((await me(cookie)).status, 401);
    assert.equal((await me()).status, 401);
  });

  test("wrong password and unknown email look the same", async () => {
    const a = await s.post("/api/auth/signin", { email: "hana@example.test", password: "Wrong-Password-1" });
    const b = await s.post("/api/auth/signin", { email: "nobody@example.test", password: "Wrong-Password-1" });
    assert.deepEqual([a.status, await a.json()], [401, { error: "invalid" }]);
    assert.deepEqual([b.status, await b.json()], [401, { error: "invalid" }]);
  });
});

describe("cross-site protection", () => {
  test("writes from another site are refused", async () => {
    const res = await s.api("/api/meetings", { method: "POST", headers: { "content-type": "application/json", origin: "http://evil.example", cookie: s.hostCookie }, body: "{}" });
    assert.equal(res.status, 403);
    const fetchSite = await s.api("/api/meetings", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "cross-site", cookie: s.hostCookie }, body: "{}" });
    assert.equal(fetchSite.status, 403);
  });

  test("writes must be JSON (a plain form post can't sneak in)", async () => {
    const res = await s.api("/api/meetings", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: s.base, cookie: s.hostCookie }, body: "title=x" });
    assert.equal(res.status, 415);
  });
});

describe("account settings", () => {
  test("rename and password change (which signs out every session)", async () => {
    const cookie = await s.signUp("pat@example.test", "Pat");
    const renamed = await (await s.api("/api/me", { method: "PATCH", headers: { "content-type": "application/json", origin: s.base, cookie }, body: JSON.stringify({ name: "Patty" }) })).json();
    assert.equal(renamed.user.name, "Patty");
    assert.equal((await s.post("/api/me/password", { current: "Wrong-Password-1", next: "Another-Room-77" }, cookie)).status, 400);
    assert.equal((await s.post("/api/me/password", { current: TEST_PASSWORD, next: "Another-Room-77" }, cookie)).status, 204);
    assert.equal((await me(cookie)).status, 401);
  });

  test("two-step sign-in: set up with a code, then sign-in asks for one", async () => {
    const cookie = await s.signUp("two@example.test", "Two");
    const { secret } = await (await s.post("/api/me/totp/begin", {}, cookie)).json();
    assert.equal((await s.post("/api/me/totp/confirm", { code: totpCode(secret, Date.now()) }, cookie)).status, 200);
    const res = await s.post("/api/auth/signin", { email: "two@example.test", password: TEST_PASSWORD });
    assert.deepEqual([res.status, await res.json()], [401, { error: "totp_required" }]);
  });
});

describe("calendar feed", () => {
  test("a private feed lists my scheduled meetings; a reset link kills the old one", async () => {
    await s.create({ title: "Planning", startsAt: "2026-11-02T09:30:00.000Z" });
    const { url } = await (await s.post("/api/me/feed", {}, s.hostCookie)).json();
    const path = new URL(url).pathname;
    const res = await s.api(path);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/calendar/);
    const ics = await res.text();
    assert.match(ics, /SUMMARY:Planning/);
    assert.match(ics, /DTSTART:20261102T093000Z/);
    await s.post("/api/me/feed", {}, s.hostCookie);
    assert.equal((await s.api(path)).status, 404);
  });
});
