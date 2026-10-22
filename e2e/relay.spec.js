import { expect, test } from "@playwright/test";
import { signUp, startInstantMeeting } from "./helpers.js";

/*
 * Relay-only: both people open the link with ?relay=1, so the browsers may
 * only use the server's own TURN relay. Passing proves media flows through
 * the relay on this Mac, with no outside services.
 */

const capturePeers = () => {
  window.__pcs = [];
  const Orig = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...args) {
    const pc = new Orig(...args);
    window.__pcs.push(pc);
    return pc;
  };
  window.RTCPeerConnection.prototype = Orig.prototype;
};

const liveVideos = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid="tile"] video')].filter((v) => v.videoWidth > 0 && !v.paused).length);

const selectedCandidateTypes = (page) =>
  page.evaluate(async () => {
    const types = [];
    for (const pc of window.__pcs) {
      const stats = [...(await pc.getStats()).values()];
      const byId = Object.fromEntries(stats.map((r) => [r.id, r]));
      const pair = stats.find((r) => r.type === "candidate-pair" && r.state === "succeeded" && r.nominated);
      if (pair) types.push(byId[pair.localCandidateId].candidateType, byId[pair.remoteCandidateId].candidateType);
    }
    return types;
  });

test("media flows through the built-in relay when direct paths are not allowed", async ({ browser }) => {
  const grant = { permissions: ["camera", "microphone"] };
  const hostCtx = await browser.newContext(grant);
  const guestCtx = await browser.newContext(grant);
  await hostCtx.addInitScript(capturePeers);
  await guestCtx.addInitScript(capturePeers);
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();

  await signUp(host, "Hana");
  const url = await startInstantMeeting(host);
  for (const [page, name] of [[host, "Hana"], [guest, "Gus"]]) {
    await page.goto(`${url}?relay=1`);
    await page.getByLabel("Your name").fill(name);
    await page.getByRole("button", { name: "Join now" }).click();
    await expect(page.getByTestId("meeting")).toBeVisible();
  }

  await expect.poll(() => liveVideos(host), { timeout: 20_000 }).toBe(2);
  await expect.poll(() => liveVideos(guest), { timeout: 20_000 }).toBe(2);
  const types = await selectedCandidateTypes(host);
  expect(types.length).toBeGreaterThan(0);
  expect(types.every((t) => t === "relay")).toBe(true);

  await hostCtx.close();
  await guestCtx.close();
});
