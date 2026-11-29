import { test, expect } from "../test";
import { createE2EPhoneOnlyContact, countOutboundMessagesForContact } from "../support/db";

test.describe("Mobile contact messaging", () => {
  test.use({ storageState: "tests/e2e/storage/mobile-sales.json" });

  test("starts an SMS thread from a phone-only contact and sends the first message", async ({ page }) => {
    const contact = await createE2EPhoneOnlyContact();
    const contactName = `${contact.firstName} ${contact.lastName}`;

    await page.goto(`/mobile?screen=contacts&contactId=${encodeURIComponent(contact.contactId)}`);

    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();
    await expect(page.getByRole("button", { name: "Message" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Call" })).toBeVisible();

    await Promise.all([
      page.waitForURL((url) => url.pathname === "/mobile" && Boolean(url.searchParams.get("threadId"))),
      page.getByRole("button", { name: "Message" }).click()
    ]);

    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();
    await expect(page.getByText("No messages yet.")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();

    const body = `E2E first mobile message ${Date.now()}`;
    await page.getByRole("textbox", { name: "Message", exact: true }).fill(body);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect.poll(() => countOutboundMessagesForContact(contact.contactId, body)).toBe(1);
    await expect(page.getByLabel("Messages", { exact: true }).getByText(body, { exact: true })).toBeVisible();
  });
});
