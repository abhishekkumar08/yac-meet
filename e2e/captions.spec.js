import { expect, test } from "@playwright/test";
import WebSocket from "ws";
import { signUp, startInstantMeeting } from "./helpers.js";

/*
 * Runs in the installed Chrome (Playwright's bundled Chromium crashes on the
 * on-device speech API). Fake camera + mic only. A socket "speaker" sends the
 * caption text, so no speech model is downloaded during the test.
 */
test.use({ channel: "chrome" });

const API = "http://127.0.0.1:3143";

function speaker(code) {
  const ws = new WebSocket(`${API.replace("http", "ws")}/ws`, { origin: API });
  return new Promise((resolve, reject) => {
    ws.on("error", reject);
    ws.on("open", () => ws.send(JSON.stringify({ t: "join", code, clientId: "caption-bot", name: "Bot" })));
    ws.on("message", (raw) => {
      if (JSON.parse(raw).t === "joined") resolve(ws);
    });
  });
}

test("captions: CC shows what people say, others are offered the on-device model, transcript saves", async ({ browser }) => {
  const grant = { permissions: ["camera", "microphone"] };
  const hostCtx = await browser.newContext(grant);
  const guestCtx = await browser.newContext(grant);
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();

  await signUp(host, "Hana");
  const url = await startInstantMeeting(host);
  await host.getByRole("button", { name: "Join now" }).click();
  await guest.goto(url);
  await guest.getByLabel("Your name").fill("Gus");
  await guest.getByRole("button", { name: /Join now|Ask to join/ }).click();
  await expect(guest.getByTestId("meeting")).toBeVisible();

  await host.getByTestId("captions-toggle").click();
  await expect(host.getByTestId("captions-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(guest.getByRole("button", { name: "Download speech model" })).toBeVisible();

  const bot = await speaker(url.split("/").pop());
  bot.send(JSON.stringify({ t: "act", action: { type: "caption", text: "welcome to the design review", final: true } }));
  await expect(host.getByTestId("captions")).toContainText("Bot: welcome to the design review");
  await expect(guest.getByTestId("captions")).not.toContainText("welcome to the design review");

  await host.getByRole("button", { name: "More options" }).last().click();
  const download = host.waitForEvent("download");
  await host.getByRole("menuitem", { name: "Save transcript" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/transcript\.txt$/);

  bot.close();
  await hostCtx.close();
  await guestCtx.close();
});
