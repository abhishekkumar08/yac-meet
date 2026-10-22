import { expect, test } from "@playwright/test";
import { signUp, startInstantMeeting } from "./helpers.js";

/* A signed-in host records a few seconds; the recording lands in their Recordings and plays back. */
test("a signed-in host's recording is saved to their recordings and plays back", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["camera", "microphone"] });
  const page = await ctx.newPage();
  await signUp(page, "Rina");
  await startInstantMeeting(page);
  await page.getByRole("button", { name: "Join now" }).click();
  await expect(page.getByTestId("meeting")).toBeVisible();

  await page.getByRole("button", { name: "More options" }).last().click();
  await page.getByRole("menuitem", { name: "Start recording" }).click();
  await expect(page.getByTestId("recording-banner")).toBeVisible();
  await page.waitForTimeout(4500);
  await page.getByRole("button", { name: "More options" }).last().click();
  await page.getByRole("menuitem", { name: "Stop recording" }).click();
  await expect(page.getByText("Recording saved. Find it under Recordings on the home screen.")).toBeVisible({ timeout: 15_000 });

  await page.goto("/");
  const row = page.getByTestId("recording-row").first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Play" }).click();
  const player = page.getByTestId("recording-player");
  await expect(player).toBeVisible();
  await expect.poll(() => player.evaluate((v) => v.readyState), { timeout: 10_000 }).toBeGreaterThan(0);
  await ctx.close();
});
