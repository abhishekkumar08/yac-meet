import { test } from "node:test";
import assert from "node:assert/strict";
import { backoff, bitrateFor, gridFor, toIcs, louder, formatElapsed, wantedPeers } from "../web/src/lib/helpers.js";

test("gridFor picks columns that make the biggest 16:9 tiles", () => {
  assert.deepEqual(gridFor(1, 1600, 900), { cols: 1, rows: 1 });
  assert.deepEqual(gridFor(2, 1600, 900), { cols: 2, rows: 1 });
  assert.deepEqual(gridFor(4, 1600, 900), { cols: 2, rows: 2 });
  assert.deepEqual(gridFor(2, 400, 800), { cols: 1, rows: 2 });
  assert.deepEqual(gridFor(9, 1600, 900), { cols: 3, rows: 3 });
  assert.deepEqual(gridFor(0, 1600, 900), { cols: 1, rows: 1 });
});

test("backoff grows and caps at 5 s", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 10].map(backoff), [250, 500, 1000, 2000, 4000, 5000]);
});

test("bitrateFor lowers each sender's cap as the room grows", () => {
  assert.deepEqual([1, 2, 3, 5, 6, 11].map(bitrateFor), [1_500_000, 1_500_000, 1_000_000, 700_000, 400_000, 400_000]);
});

test("toIcs makes a calendar event with escaped text and a link", () => {
  const ics = toIcs({ title: "Plan; review, Q4", startsAt: "2026-11-01T10:00:00.000Z", url: "http://127.0.0.1:3140/abc-defg-hij", code: "abc-defg-hij" });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /SUMMARY:Plan\\; review\\, Q4\r\n/);
  assert.match(ics, /DTSTART:20261101T100000Z\r\n/);
  assert.match(ics, /DTEND:20261101T110000Z\r\n/);
  assert.match(ics, /URL:http:\/\/127.0.0.1:3140\/abc-defg-hij\r\n/);
  assert.match(ics, /UID:abc-defg-hij@yac-meet\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
});

test("louder picks the loudest speaker above the threshold, else keeps the last one", () => {
  assert.equal(louder({ a: 0.02, b: 0.3, c: 0.1 }, "a"), "b");
  assert.equal(louder({ a: 0.01, b: 0.02 }, "a"), "a");
  assert.equal(louder({}, null), null);
});

test("formatElapsed shows m:ss under an hour and h:mm:ss after", () => {
  assert.equal(formatElapsed(0), "0:00");
  assert.equal(formatElapsed(65_000), "1:05");
  assert.equal(formatElapsed(3_725_000), "1:02:05");
});

test("wantedPeers keeps admitted, connected people in my breakout, minus me", () => {
  const room = {
    you: "me",
    participants: [
      { id: "me", breakout: null, connected: true },
      { id: "a", breakout: null, connected: true },
      { id: "b", breakout: "b1", connected: true },
      { id: "c", breakout: null, connected: false },
    ],
  };
  assert.deepEqual(wantedPeers(room), ["a"]);
  assert.deepEqual(wantedPeers(null), []);
});

test("arrangeGallery: recent speakers first, then join order, paged by max tiles", async () => {
  const { arrangeGallery } = await import("../web/src/lib/helpers.js");
  const people = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, joinedAt: i, video: true }));
  const page0 = arrangeGallery(people, { lastSpoke: { p5: 200, p3: 100 }, maxTiles: 4, page: 0 });
  assert.deepEqual(page0, { ids: ["p5", "p3", "p0", "p1"], others: 0, pages: 2, page: 0 });
  assert.deepEqual(arrangeGallery(people, { lastSpoke: {}, maxTiles: 4, page: 1 }).ids, ["p4", "p5", "p6"]);
  assert.equal(arrangeGallery(people, { lastSpoke: {}, maxTiles: 4, page: 9 }).page, 1);
});

test("arrangeGallery: hiding tiles without video keeps me and counts the rest", async () => {
  const { arrangeGallery } = await import("../web/src/lib/helpers.js");
  const people = [
    { id: "me", joinedAt: 0, video: false },
    { id: "a", joinedAt: 1, video: true },
    { id: "b", joinedAt: 2, video: false },
    { id: "c", joinedAt: 3, video: false },
  ];
  assert.deepEqual(arrangeGallery(people, { meId: "me", lastSpoke: {}, maxTiles: 9, hideNoVideo: true, page: 0 }), { ids: ["me", "a"], others: 2, pages: 1, page: 0 });
});
