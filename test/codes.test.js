import { test } from "node:test";
import assert from "node:assert/strict";
import { newCode, parseCode } from "../shared/codes.js";

test("newCode makes xxx-xxxx-xxx lowercase codes that differ", () => {
  const codes = new Set(Array.from({ length: 50 }, newCode));
  for (const c of codes) assert.match(c, /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  assert.equal(codes.size, 50);
});

test("parseCode accepts codes, links and loose typing", () => {
  assert.equal(parseCode("abc-defg-hij"), "abc-defg-hij");
  assert.equal(parseCode("  ABC-DEFG-HIJ "), "abc-defg-hij");
  assert.equal(parseCode("abcdefghij"), "abc-defg-hij");
  assert.equal(parseCode("http://127.0.0.1:3140/abc-defg-hij"), "abc-defg-hij");
  assert.equal(parseCode("https://192.168.1.4:3140/abc-defg-hij?x=1"), "abc-defg-hij");
});

test("parseCode rejects junk", () => {
  for (const bad of ["", "abc", "abc-defg-hi1", "http://x/abc", null, undefined, "abc-defg-hijk"]) {
    assert.equal(parseCode(bad), null, String(bad));
  }
});
