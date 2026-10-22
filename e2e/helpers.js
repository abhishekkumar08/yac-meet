import { expect } from "@playwright/test";

/* Test-only account values for the throwaway e2e data folder. */
export const E2E_PASSWORD = "Meeting-Room-42";

export async function signUp(page, name) {
  const email = `${name.toLowerCase()}-${Date.now()}@example.test`;
  await page.goto("/signin");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(E2E_PASSWORD);
  await page.getByLabel("Confirm password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByTestId("account-menu")).toBeVisible();
  return email;
}

export async function startInstantMeeting(page) {
  await page.getByRole("button", { name: "New meeting" }).click();
  await page.getByRole("menuitem", { name: "Start an instant meeting" }).click();
  await expect(page).toHaveURL(/\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  return page.url();
}
