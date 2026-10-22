import { expect, test } from "@playwright/test";

/*
 * Two people, two browser contexts in one Chromium (fake camera + mic, no
 * real devices): host starts a meeting and turns on the waiting room, guest
 * asks to join, host admits, both see each other's live video, chat
 * arrives, host mutes the guest, host ends the meeting for everyone.
 */

async function joinFromLobby(page, name) {
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: /Join now|Ask to join/ }).click();
}

const liveRemoteVideos = (page) =>
  page.evaluate(() => [...document.querySelectorAll('[data-testid="tile"] video')].filter((v) => v.videoWidth > 0 && !v.paused).length);

test("two people meet: waiting room, live video, chat, mute, end", async ({ browser }) => {
  // Granted camera/mic, as a real person would. Without a grant Chrome only
  // offers .local (mDNS) ICE candidates, which don't resolve in every sandbox.
  const grant = { permissions: ["camera", "microphone"] };
  const hostCtx = await browser.newContext(grant);
  const guestCtx = await browser.newContext(grant);
  const trackDevices = () => {
    window.__tracks = [];
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const stream = await gum(c);
      window.__tracks.push(...stream.getTracks());
      return stream;
    };
  };
  await hostCtx.addInitScript(trackDevices);
  await guestCtx.addInitScript(trackDevices);
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();

  await host.goto("/");
  await host.getByRole("button", { name: "New meeting" }).click();
  await host.getByRole("menuitem", { name: "Start an instant meeting" }).click();
  await expect(host).toHaveURL(/\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  const url = host.url();

  await expect(host.getByTestId("preview").locator("video")).toBeVisible();
  await joinFromLobby(host, "Hana");
  await expect(host.getByTestId("meeting")).toBeVisible();

  await host.getByTestId("panel-host").click();
  await host.getByTestId("toggle-waiting-room").click();
  await expect(host.getByTestId("toggle-waiting-room")).toHaveAttribute("aria-checked", "true");

  await guest.goto(url);
  await joinFromLobby(guest, "Gus");
  await expect(guest.getByTestId("waiting-title")).toBeVisible();

  await host.getByTestId("panel-people").click();
  const waitingRow = host.getByTestId("waiting-row").filter({ hasText: "Gus" });
  await waitingRow.getByRole("button", { name: "Admit" }).click();

  await expect(guest.getByTestId("meeting")).toBeVisible();
  await expect(host.getByTestId("tile")).toHaveCount(2);
  await expect(guest.getByTestId("tile")).toHaveCount(2);
  await expect.poll(() => liveRemoteVideos(host), { timeout: 20_000 }).toBe(2);
  await expect.poll(() => liveRemoteVideos(guest), { timeout: 20_000 }).toBe(2);
  await expect(host.getByTestId("remote-audio")).toHaveCount(1);

  await guest.getByTestId("panel-chat").click();
  await guest.getByTestId("chat-input").fill("hello from Gus");
  await guest.getByTestId("chat-input").press("Enter");
  await host.getByTestId("panel-chat").click();
  await expect(host.getByTestId("chat-list")).toContainText("hello from Gus");

  await expect(guest.getByTestId("mic-toggle")).toHaveAttribute("data-state", "on");
  await host.getByTestId("panel-people").click();
  await host.getByRole("button", { name: "More options: Gus" }).click();
  await host.getByRole("menuitem", { name: "Mute" }).click();
  await expect(guest.getByTestId("mic-toggle")).toHaveAttribute("data-state", "off");

  await host.getByTestId("leave").click();
  await host.getByTestId("end-for-all").click();
  await expect(guest.getByTestId("gone-title")).toHaveText("The meeting has ended");
  await expect(host.getByTestId("gone-title")).toHaveText("The meeting has ended");

  const liveDeviceTracks = (page) => page.evaluate(() => window.__tracks.filter((t) => t.readyState === "live").length);
  await expect.poll(() => liveDeviceTracks(guest)).toBe(0);
  await expect.poll(() => liveDeviceTracks(host)).toBe(0);

  await hostCtx.close();
  await guestCtx.close();
});
