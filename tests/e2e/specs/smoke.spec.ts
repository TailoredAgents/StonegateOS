import { test, expect } from "../test";

const heroHeading = /junk removal\.\s*we do the lifting\./i;

test.describe("Stonegate smoke", () => {
  test("home hero renders call-to-action", async ({ page }) => {
    await test.step("Navigate to home page", async () => {
      await page.goto("/");
    });
    await test.step("Assert hero content", async () => {
      await expect(
        page.getByRole("heading", { name: heroHeading }),
      ).toBeVisible();
      const primaryCta = page.getByRole("button", { name: "Continue to estimate", exact: true });
      await expect(primaryCta).toBeVisible();
      const furniture = page.getByRole("radio", { name: "Furniture", exact: true });
      await page.locator("label").filter({ has: furniture }).click();
      await expect(furniture).toBeChecked();
      await primaryCta.click();
      await expect(page).toHaveURL(/\/book\?/);
      expect(new URL(page.url()).searchParams.get("pickup")).toBe("furniture");
    });
  });

  test("API health endpoint responds", async ({ request }) => {
    const apiBase = process.env["API_BASE_URL"] ?? "http://localhost:3001";
    await test.step("Fetch api healthz", async () => {
      const response = await request.get(
        new URL("/api/healthz", apiBase).toString(),
      );
      expect(response.status()).toBe(200);
      await expect(response.text()).resolves.toContain("ok");
    });
  });
});
