import assert from "node:assert/strict";
import { expect, type Page } from "@playwright/test";
import { navigatePartnerBrowserPage } from "./partner-browser-navigation";

/** Exercise the current company-to-portal flow using disposable local data. */
export async function createLocalCompanyForPortal(
  page: Page,
  input: {
    baseURL: string;
    name: string;
    administratorName: string;
    administratorEmail: string;
    note: string;
  },
): Promise<void> {
  assert(["localhost", "127.0.0.1"].includes(new URL(input.baseURL).hostname));
  assert(input.administratorEmail.endsWith("@example.test"));
  await navigatePartnerBrowserPage(
    page,
    `${input.baseURL}/team/partners?p_admin=accounts`,
  );
  await page.getByRole("button", { name: "Add company", exact: true }).click();
  const company = page.getByRole("dialog", {
    name: "Add company",
    exact: true,
  });
  await company.getByLabel("Company name", { exact: true }).fill(input.name);
  await company
    .getByLabel("Contact name (optional)", { exact: true })
    .fill(input.administratorName);
  await company
    .getByLabel("Email (optional)", { exact: true })
    .fill(input.administratorEmail);
  await company.getByLabel("Note (optional)", { exact: true }).fill(input.note);
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/team/companies" &&
        response.request().method() === "POST",
    ),
    company.getByRole("button", { name: "Save company", exact: true }).click(),
  ]);
  assert(saved.ok(), `Company save failed (${saved.status()}): ${await saved.text()}`);
  await expect(company).toBeHidden();
  await page.waitForURL((url) => Boolean(url.searchParams.get("p_company")));
  await page
    .getByRole("button", { name: "Activate partner", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Set up portal access", exact: true })
    .click();
  const portal = page.getByRole("dialog", {
    name: "Portal administrator",
    exact: true,
  });
  await portal
    .getByLabel("Administrator name", { exact: true })
    .fill(input.administratorName);
  await portal
    .getByLabel("Administrator email", { exact: true })
    .fill(input.administratorEmail);
  await portal
    .getByRole("button", { name: "Continue to portal setup", exact: true })
    .click();
  await expect(portal).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Service rates", exact: true }),
  ).toBeVisible({ timeout: 30_000 });
}
