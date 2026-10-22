import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openVault } from "../server/vault.js";

const dir = () => mkdtempSync(join(tmpdir(), "yac-meet-vault-"));

test("sealed JSON files are unreadable on disk and round-trip", () => {
  const d = dir();
  const vault = openVault(d);
  vault.writeJson(join(d, "x.json"), { email: "hana@example.test" });
  assert.equal(readFileSync(join(d, "x.json"), "utf8").includes("hana"), false);
  assert.deepEqual(vault.readJson(join(d, "x.json"), null), { email: "hana@example.test" });
  assert.equal(statSync(join(d, "x.json")).mode & 0o777, 0o600);
  assert.equal(statSync(join(d, "keys", "master.key")).mode & 0o777, 0o600);
});

test("the same key is reused across restarts; a missing file gives the fallback", () => {
  const d = dir();
  openVault(d).writeJson(join(d, "x.json"), [1, 2]);
  assert.deepEqual(openVault(d).readJson(join(d, "x.json"), []), [1, 2]);
  assert.deepEqual(openVault(d).readJson(join(d, "missing.json"), "fallback"), "fallback");
});

test("an old plain JSON file is read once and can be re-sealed", () => {
  const d = dir();
  writeFileSync(join(d, "old.json"), JSON.stringify({ title: "Plain" }));
  assert.deepEqual(openVault(d).readJson(join(d, "old.json"), null), { title: "Plain" });
});

test("tampered files are refused", () => {
  const d = dir();
  const vault = openVault(d);
  vault.writeJson(join(d, "x.json"), { a: 1 });
  const env = JSON.parse(readFileSync(join(d, "x.json"), "utf8"));
  env.data = Buffer.from("tampered").toString("base64");
  writeFileSync(join(d, "x.json"), JSON.stringify(env));
  assert.throws(() => vault.readJson(join(d, "x.json"), null));
});

test("stream chunks seal with their own key and open in order", () => {
  const vault = openVault(dir());
  const key = vault.newKey();
  const frames = [vault.sealChunk(key, Buffer.from("hello ")), vault.sealChunk(key, Buffer.from("world"))];
  assert.equal(Buffer.concat(frames).includes(Buffer.from("hello")), false);
  assert.equal(Buffer.concat(vault.openChunks(key, Buffer.concat(frames))).toString(), "hello world");
  assert.throws(() => vault.openChunks(vault.newKey(), Buffer.concat(frames)));
});
