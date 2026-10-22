import { expect, test } from "@playwright/test";
import { signUp, startInstantMeeting } from "./helpers.js";

const centrePixel = (page) =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid="whiteboard"] canvas');
    const [r, g, b] = c.getContext("2d").getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data;
    return r + g + b;
  });

test("whiteboard: one person opens it, another draws, everyone sees the line", async ({ browser }) => {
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

  await host.getByRole("button", { name: "More options" }).last().click();
  await host.getByRole("menuitem", { name: "Open whiteboard" }).click();
  await expect(guest.getByTestId("whiteboard")).toBeVisible();
  await expect.poll(() => centrePixel(host)).toBe(765);

  const box = await guest.locator('[data-testid="whiteboard"] canvas').boundingBox();
  await guest.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await guest.mouse.down();
  for (let i = 1; i <= 20; i++) await guest.mouse.move(box.x + box.width * (0.3 + 0.02 * i), box.y + box.height * (0.3 + 0.02 * i));
  await guest.mouse.up();

  await expect.poll(() => centrePixel(host)).toBeLessThan(300);
  await hostCtx.close();
  await guestCtx.close();
});
