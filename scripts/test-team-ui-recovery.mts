import assert from "node:assert/strict";
import { chromium, webkit, expect, type Page } from "@playwright/test";
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
const { navigatePartnerBrowserPage, reloadPartnerBrowserPage } = createRequire(import.meta.url)(
  "./lib/partner-browser-navigation",
) as typeof import("./lib/partner-browser-navigation");
const dir =
  process.env.TEAM_UI_ARTIFACT_DIR ??
  process.cwd() + "/output/team-ui-recovery";
await mkdir(dir, { recursive: true });
const attached = process.env.TEAM_UI_ATTACH === "1";
let preview: ReturnType<typeof spawn> | undefined;
if (!attached) {
  await copyFile(
    "scripts/fixtures/team-ui-recovery.json",
    dir + "/fixtures.json",
  );
  preview = spawn(
    process.execPath,
    ["--import", "tsx", "scripts/lib/team-ui-preview.mts"],
    {
      env: { ...process.env, TEAM_UI_ARTIFACT_DIR: dir },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let ready = false,
    log = "";
  preview.stdout?.on("data", (chunk) => {
    log += String(chunk);
    if (String(chunk).includes("UI_AUDIT_READY")) ready = true;
  });
  preview.stderr?.on("data", (chunk) => (log += String(chunk)));
  for (let i = 0; !ready; i++) {
    if (i > 180 || preview.exitCode !== null) {
      preview.kill("SIGTERM");
      throw Error(log);
    }
    await delay(500);
  }
}
try {
  const siteBase = JSON.parse(
    await readFile(dir + "/server.json", "utf8"),
  ).siteBase.replace("127.0.0.1", "localhost");
  const fixtures = JSON.parse(await readFile(dir + "/fixtures.json", "utf8"));
  const results: any[] = [];
  for (const engine of [chromium, webkit]) {
    const b = await engine.launch();
    async function check(name: string, run: (p: Page) => Promise<void>) {
      if (process.env.UI_CASE && !name.includes(process.env.UI_CASE)) return;
      const c = await b.newContext({
        viewport: { width: 1440, height: 900 },
        serviceWorkers: "block",
      });
      await c.addCookies([
        {
          name: "myst-team-session",
          value: "fixture-session-token",
          url: siteBase,
        },
      ]);
      await c.addInitScript("window.__name=t=>t");
      await c.route("**/*", (r) =>
        ["127.0.0.1", "localhost"].includes(new URL(r.request().url()).hostname)
          ? r.continue()
          : r.abort(),
      );
      const p = await c.newPage();
      p.setDefaultTimeout(12000);
      const errors: string[] = [];
      const failedRequests: Array<{ url: string; error: string | null }> = [];
      p.on("pageerror", (e) => errors.push(e.stack ?? e.message));
      p.on("requestfailed", (request) => failedRequests.push({
        url: request.url(),
        error: request.failure()?.errorText ?? null,
      }));
      try {
        await run(p);
        assert.deepEqual(errors, []);
        results.push({ browser: engine.name(), name, passed: true });
        console.log("PASS", engine.name(), name);
      } catch (e) {
        results.push({
          browser: engine.name(),
          name,
          passed: false,
          error: String(e),
          errors,
          failedRequests,
        });
        console.log("FAIL", engine.name(), name, String(e).slice(0, 1200));
        await p.screenshot({
          path: dir + "/" + engine.name() + "-FAIL-" + name + ".png",
          fullPage: true,
        });
      } finally {
        await writeFile(
          dir + "/interactions-results.json",
          JSON.stringify(results, null, 2),
        );
        await c.close();
      }
    }
    async function go(p: Page, path: string) {
      p.setDefaultNavigationTimeout(90000);
      await navigatePartnerBrowserPage(p, siteBase + path);
      await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    }
    const warning = (p: Page) =>
      p.getByRole("alertdialog", { name: "Unsaved changes" });
    async function campaign(p: Page, failFirst = false) {
      let first = failFirst;
      await p.route("**/api/team/sms-campaigns?*", async (r) => {
        if (first) {
          first = false;
          return r.fulfill({
            status: 503,
            json: { error: "Temporary campaign service failure" },
          });
        }
        const w = structuredClone(fixtures["/api/admin/sms-campaigns"]);
        const id = new URL(r.request().url()).searchParams.get("campaignId");
        if (id)
          w.campaign =
            w.campaigns.find((c: { id: string }) => c.id === id) ?? w.campaign;
        return r.fulfill({ json: w });
      });
      await go(p, "/team/marketing/campaigns");
    }
    await check("campaign-navigation-and-switch", async (p) => {
      await campaign(p);
      const name = p.getByLabel("Campaign name", { exact: true });
      await name.fill("My unfinished offer");
      await p
        .getByRole("navigation", {
          name: "Primary team navigation",
          exact: true,
        })
        .getByRole("button", { name: "Contacts", exact: true })
        .click();
      await expect(warning(p)).toBeVisible();
      await warning(p)
        .getByRole("button", { name: "Keep editing", exact: true })
        .click();
      await expect(name).toHaveValue("My unfinished offer");
      await p
        .getByLabel("Campaign", { exact: true })
        .selectOption("00000000-0000-4000-8000-000000009002");
      await expect(warning(p)).toBeVisible();
      await warning(p)
        .getByRole("button", { name: "Keep editing", exact: true })
        .click();
      await expect(name).toHaveValue("My unfinished offer");
      await p
        .getByLabel("Campaign", { exact: true })
        .selectOption("00000000-0000-4000-8000-000000009002");
      await warning(p)
        .getByRole("button", { name: "Discard changes", exact: true })
        .click();
      await expect(name).toHaveValue("Individual winter messages");
    });
    await check("campaign-retry-hydrates-saved-offer", async (p) => {
      await campaign(p, true);
      await p.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(p.getByLabel("Campaign name", { exact: true })).toHaveValue(
        "Winter cleanout sale",
      );
      await expect(
        p.getByLabel("Sale ends (Eastern time)", { exact: true }),
      ).toHaveValue("2026-12-14");
      await expect(
        p.getByLabel("Last service date", { exact: true }),
      ).toHaveValue("2026-12-20");
      await expect(
        p.getByRole("button", { name: "Save offer", exact: true }),
      ).toBeDisabled();
    });
    await check("campaign-consent-preserves-offer", async (p) => {
      await campaign(p);
      await p
        .getByLabel("Campaign name", { exact: true })
        .fill("My unfinished offer");
      await p
        .locator("summary")
        .filter({ hasText: "Record existing consent evidence" })
        .click();
      await p
        .getByLabel("Customer", { exact: true })
        .selectOption("00000000-0000-4000-8000-000000000002");
      await p
        .getByLabel("Evidence source", { exact: true })
        .fill("Fixture form");
      await p
        .getByLabel("Consent captured (your local time)", { exact: true })
        .fill("2026-11-28T12:00");
      await p
        .getByLabel("Permission summary", { exact: true })
        .fill("Synthetic permission evidence for testing.");
      let count = 0;
      await p.route("**/api/team/sms-campaigns", async (r) => {
        count++;
        await delay(300);
        return r.fulfill({
          json: {
            ok: true,
            data: { campaignId: "00000000-0000-4000-8000-000000009001" },
          },
        });
      });
      await p
        .getByRole("button", { name: "Save consent evidence", exact: true })
        .click();
      await expect(
        p.getByRole("status").filter({ hasText: "Consent evidence recorded" }),
      ).toBeVisible();
      assert.equal(count, 1);
      await expect(p.getByLabel("Campaign name", { exact: true })).toHaveValue(
        "My unfinished offer",
      );
      await expect(
        p.getByLabel("Evidence source", { exact: true }),
      ).toHaveValue("");
      await expect(
        p.getByRole("button", { name: "Save offer", exact: true }),
      ).toBeEnabled();
    });
    await check("property-failed-save-retains-editor", async (p) => {
      await go(
        p,
        "/team/contacts?contactId=00000000-0000-4000-8000-000000000002&subview=properties",
      );
      await p
        .getByRole("button", { name: "Add property", exact: true })
        .click();
      const form = p
        .locator("form")
        .filter({ has: p.locator('input[name="addressLine1"]') });
      for (const [name, value] of Object.entries({
        addressLine1: "123 Audit Avenue",
        city: "Woodstock",
        state: "GA",
        postalCode: "30188",
      }))
        await form.locator(`[name="${name}"]`).fill(value);
      await form.getByRole("button", { name: /^(Add property|Save)$/ }).click();
      await expect(form.getByRole("alert")).toContainText("could not be saved");
      await expect(form.locator('[name="addressLine1"]')).toHaveValue(
        "123 Audit Avenue",
      );
      await expect(form.getByRole("alert")).toBeFocused();
      await expect(
        form.getByRole("button", { name: /^(Add property|Save)$/ }),
      ).toBeEnabled();
    });
    await check("expense-validation-and-receipt-retained", async (p) => {
      await go(p, "/team/expenses?expenseView=add");
      for (const [name, value] of Object.entries({
        paidDate: "2026-11-29",
        amount: "123.45",
        category: "Equipment",
        vendor: "Fixture Hardware",
        memo: "Preserve this receipt note",
        coverageStartDate: "2026-12-10",
        coverageEndDate: "2026-12-01",
      }))
        await p.locator(`[name="${name}"]`).fill(value);
      await p.locator('[name="receiptFile"]').setInputFiles({
        name: "receipt.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT7sAAAAASUVORK5CYII=",
          "base64",
        ),
      });
      await p.getByRole("button", { name: "Save draft", exact: true }).click();
      await expect(
        p.getByRole("alert").filter({ hasText: "Coverage end" }),
      ).toBeVisible();
      await expect(p.locator('[name="coverageEndDate"]')).toBeFocused();
      await expect(p.locator('[name="amount"]')).toHaveValue("123.45");
      await expect(p.locator('[name="memo"]')).toHaveValue(
        "Preserve this receipt note",
      );
      assert.equal(
        await p
          .locator('[name="receiptFile"]')
          .evaluate((e: HTMLInputElement) => e.files?.[0]?.name),
        "receipt.png",
      );
      await p.locator('[name="coverageEndDate"]').fill("2026-12-11");
      await p.route("**/api/team/expenses", (r) =>
        r.fulfill({
          status: 409,
          json: {
            ok: false,
            message: "This expense changed. Review it before retrying.",
          },
        }),
      );
      await p.getByRole("button", { name: "Save draft", exact: true }).click();
      await expect(
        p.getByRole("alert").filter({ hasText: "expense changed" }),
      ).toContainText("expense changed");
      await expect(p.locator('[name="amount"]')).toHaveValue("123.45");
      await p.route("**/api/team/expenses", (r) =>
        r.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<p>Temporary error</p>",
        }),
      );
      await p.getByRole("button", { name: "Save draft", exact: true }).click();
      await expect(
        p.getByRole("alert").filter({ hasText: "could not be confirmed" }),
      ).toContainText("could not be confirmed");
      assert.equal(
        await p
          .locator('[name="receiptFile"]')
          .evaluate((e: HTMLInputElement) => e.files?.[0]?.name),
        "receipt.png",
      );
      await p.route("**/api/team/expenses", (r) =>
        r.fulfill({
          status: 200,
          json: { ok: false, message: { unexpected: true } },
        }),
      );
      await p.getByRole("button", { name: "Save draft", exact: true }).click();
      await expect(p.locator("form").getByRole("alert")).toContainText(
        "could not be confirmed",
      );
      await expect(p.locator('[name="amount"]')).toHaveValue("123.45");
      let submissions = 0;
      let release: () => void = () => undefined;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      await p.route("**/api/team/expenses", async (r) => {
        submissions++;
        await waiting;
        await r.abort("failed");
      });
      const save = p.getByRole("button", { name: "Save draft", exact: true });
      await save.click();
      await expect(save).toBeDisabled();
      await p
        .locator('form:has(input[name="amount"])')
        .evaluate((form: HTMLFormElement) => form.requestSubmit());
      release();
      await expect(save).toBeEnabled();
      assert.equal(
        submissions,
        1,
        "A pending expense save must not submit twice",
      );
      await expect(p.locator("form").getByRole("alert")).toContainText(
        "could not be confirmed",
      );
      assert.equal(
        await p
          .locator('[name="receiptFile"]')
          .evaluate((e: HTMLInputElement) => e.files?.[0]?.name),
        "receipt.png",
      );
    });
    await check("read-only-inbox-has-no-writing-tools", async (p) => {
      const original = await readFile(dir + "/fixtures.json", "utf8");
      try {
        const fixture = JSON.parse(original);
        fixture["/api/public/team/session"] = {
          ok: true,
          sessionId: "fixture-readonly",
          authMethod: "team_session",
          teamMember: {
            id: "00000000-0000-4000-8000-000000000001",
            name: "Fixture reader",
            email: "reader@example.invalid",
            roleSlug: "read_only",
            passwordSet: true,
            permissions: ["messages.read", "contacts.read"],
          },
        };
        await writeFile(dir + "/fixtures.json", JSON.stringify(fixture));
        await go(
          p,
          "/team/inbox?threadId=00000000-0000-4000-8000-000000000100",
        );
        await expect(
          p.getByText("You have read-only access to this conversation.", {
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          p.getByRole("button", { name: "Attach", exact: true }),
        ).toHaveCount(0);
        await expect(
          p.getByRole("button", { name: "Press and hold to speak" }),
        ).toHaveCount(0);
        await expect(
          p.getByRole("textbox", { name: "Message", exact: true }),
        ).toHaveCount(0);
        await expect(
          p.getByRole("button", { name: "Send", exact: true }),
        ).toHaveCount(0);
      } finally {
        await writeFile(dir + "/fixtures.json", original);
      }
    });
    await check("automation-modes-are-readable-and-consistent", async (p) => {
      await go(p, "/team/admin/automation");
      await expect(p.locator('select[name="mode"]')).toHaveValue("automatic");
      await expect(p.getByText("Current mode:").locator("..")).toContainText(
        "Automatic",
      );
      await expect(
        p.getByRole("heading", { name: "Customer automation controls" }),
      ).toBeVisible();
      const original = await readFile(dir + "/fixtures.json", "utf8");
      try {
        const invalid = JSON.parse(original);
        invalid["/api/admin/sales/autopilot"].publicPolicy.mode =
          "unknown-mode";
        await writeFile(dir + "/fixtures.json", JSON.stringify(invalid));
        await reloadPartnerBrowserPage(p);
        await expect(
          p.getByRole("alert").filter({ hasText: "could not be read" }),
        ).toBeVisible();
        await expect(
          p.getByRole("button", { name: "Save reviewed settings" }),
        ).toHaveCount(0);
      } finally {
        await writeFile(dir + "/fixtures.json", original);
      }
    });
    await check("agent-connections-shell-and-summary", async (p) => {
      await p.addInitScript(() =>
        localStorage.setItem("team.theme.v1", "dark"),
      );
      await go(p, "/team/tools/integrations");
      await expect(
        p.getByRole("navigation", {
          name: "Primary team navigation",
          exact: true,
        }),
      ).toBeVisible();
      assert.equal(await p.locator("main").count(), 1);
      assert(
        await p
          .locator(".team-app-canvas")
          .evaluate(
            (e) => e.getBoundingClientRect().height > window.innerHeight,
          ),
        "Agent connections must scroll to every action and receipt",
      );
      await expect(
        p.getByRole("heading", {
          name: "Update customer details",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        p.getByText("Casey Customer", { exact: true }),
      ).toBeVisible();
      await expect(
        p
          .locator("details")
          .filter({ has: p.getByText("Technical details", { exact: true }) }),
      ).not.toHaveAttribute("open", "");
      assert.equal(
        await p.evaluate(() => localStorage.getItem("team.theme.v1")),
        "dark",
      );
    });
    await check("campaign-quote-and-ads-widths", async (p) => {
      for (const { path, consentOpen } of [
        { path: "/team/marketing/campaigns", consentOpen: false },
        { path: "/team/marketing/campaigns", consentOpen: true },
        { path: "/team/quotes/create", consentOpen: false },
        { path: "/team/marketing/ads", consentOpen: false },
      ]) {
        if (path.includes("campaigns")) await campaign(p);
        else await go(p, path);
        if (consentOpen)
          await p
            .getByText("Record existing consent evidence", { exact: true })
            .click();
        for (const width of [320, 375, 390, 768, 1024, 1440]) {
          await p.setViewportSize({ width, height: 900 });
          await p.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => resolve()),
                ),
              ),
          );
          const layout = await p.evaluate((allowTableScroll) => ({
            width: innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            overflow: [...document.querySelectorAll("body *")]
              .filter((e) => {
                const r = e.getBoundingClientRect();
                // Wide Ads tables have bounded horizontal scrolling; their
                // surrounding controls must still fit the page itself.
                if (allowTableScroll && e.closest("table")) {
                  for (
                    let parent = e.parentElement;
                    parent;
                    parent = parent.parentElement
                  ) {
                    const bounds = parent.getBoundingClientRect();
                    if (
                      ["auto", "scroll"].includes(
                        getComputedStyle(parent).overflowX,
                      ) &&
                      parent.scrollWidth > parent.clientWidth &&
                      bounds.left >= 0 &&
                      bounds.right <= innerWidth + 1
                    ) return false;
                  }
                }
                return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);
              })
              .map((e) => ({
                tag: e.tagName,
                text: e.textContent?.slice(0, 60),
                class: e.className,
                rect: e.getBoundingClientRect().toJSON(),
              })),
          }), path === "/team/marketing/ads");
          assert(
            layout.scrollWidth <= width,
            `${path} (consent open=${consentOpen}) overflows at ${width}: ${JSON.stringify(layout)}`,
          );
          assert.equal(
            layout.overflow.length,
            0,
            `${path} has content outside the page at ${width}: ${JSON.stringify(layout.overflow)}`,
          );
          const selects = p.locator("main select:visible");
          for (let i = 0; i < (await selects.count()); i++) {
            const rect = await selects.nth(i).boundingBox();
            assert(
              rect && rect.x >= 0 && rect.x + rect.width <= width + 1,
              `${path} select clips at ${width}`,
            );
          }
        }
      }
      await p.screenshot({
        path: dir + "/" + engine.name() + "-responsive-layout.png",
        fullPage: true,
      });
    });
    await b.close();
  }
  if (results.some((r) => !r.passed)) process.exitCode = 1;
} finally {
  preview?.kill("SIGTERM");
}
