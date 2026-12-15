import { expect, test } from "@playwright/test";

test.describe("ShifaCare E2E smoke", () => {
  test("login page renders seeded accounts and form", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /ShifaCare Family Clinic/i })).toBeVisible();
    await expect(page.getByLabel(/Email address/i)).toBeVisible();
    await expect(page.getByLabel(/Password/i)).toBeVisible();
  });
});
