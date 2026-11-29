import assert from "node:assert/strict";
import { chromium, webkit, expect, type Page } from "@playwright/test";
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
const dir =
  process.env.TEAM_UI_ARTIFACT_DIR ??
  process.cwd() + "/output/team-ui-interactions";
await mkdir(dir, { recursive: true });
const attached = process.env.TEAM_UI_ATTACH === "1";
let preview: ReturnType<typeof spawn> | undefined;
if (!attached) {
  await copyFile(
    "scripts/fixtures/team-ui-interactions.json",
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
      p.on("pageerror", (e) => errors.push(e.message));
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
      await p.goto(siteBase + path, {
        waitUntil: "networkidle",
        timeout: 90000,
      });
      await p.addStyleTag({ content: "nextjs-portal{display:none!important}" });
    }
    const warning = (p: Page) =>
      p.getByRole("alertdialog", { name: "Unsaved changes" });
    async function fillBeforeHydration(
      p: Page,
      path: string,
      selector: string,
      value: string,
    ) {
      let release!: () => void;
      const scriptsReady = new Promise<void>((resolve) => {
        release = resolve;
      });
      await p.route("**/_next/**/*.js", async (route) => {
        await scriptsReady;
        await route.continue();
      });
      const navigation = p.goto(siteBase + path, {
        waitUntil: "domcontentloaded",
        timeout: 90000,
      });
      const field = p.locator(selector).first();
      try {
        await field.waitFor({ state: "visible", timeout: 60000 });
        await field.fill(value);
      } finally {
        release();
      }
      await navigation;
      await expect(field).toHaveValue(value);
      return field;
    }
    for (const title of ["Edit contact", "Edit name"])
      await check(title.replaceAll(" ", "-"), async (p) => {
        await go(
          p,
          "/team/contacts?contactId=00000000-0000-4000-8000-000000000002",
        );
        for (const width of [1440, 1024, 768, 390, 375, 320]) {
          await p.setViewportSize({ width, height: 568 });
          const opener = p.getByRole("button", { name: title, exact: true });
          await opener.click();
          const d = p.getByRole("dialog", { name: title, exact: true });
          await expect(d).toBeVisible();
          await expect(d.getByRole("heading")).toBeFocused();
          for (let i = 0; i < 12; i++) {
            await p.keyboard.press(i % 3 === 0 ? "Shift+Tab" : "Tab");
            assert(await d.evaluate((e) => e.contains(document.activeElement)));
          }
          assert(
            await p.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          await d
            .getByRole("button", { name: "Save", exact: true })
            .scrollIntoViewIfNeeded();
          const box = await d
            .getByRole("button", { name: "Save", exact: true })
            .boundingBox();
          assert(box && box.x >= 0 && box.x + box.width <= width);
          await p.screenshot({
            path:
              dir +
              "/" +
              engine.name() +
              "-" +
              title.replaceAll(" ", "-") +
              "-" +
              width +
              ".png",
            fullPage: true,
          });
          await p.keyboard.press("Escape");
          await expect(d).toHaveCount(0);
          await expect(opener).toBeFocused();
        }
      });
    await check("new-contact-validation", async (p) => {
      await go(p, "/team/contacts");
      await p.getByRole("button", { name: "Add contact", exact: true }).click();
      const d = p.getByRole("dialog");
      await d.getByLabel("First name", { exact: true }).fill("Morgan");
      await d.getByLabel("Last name", { exact: true }).fill("Test");
      await d.locator('select[name="sourceType"]').selectOption({ index: 1 });
      await d.getByRole("button", { name: /Add address/ }).click();
      await d.locator('[name="addressLine1"]').fill("123 Test Lane");
      await d.getByRole("button", { name: "Hide address" }).click();
      await d.getByRole("button", { name: /Add address/ }).click();
      await expect(d.locator('[name="addressLine1"]')).toHaveValue(
        "123 Test Lane",
      );
      await d.getByRole("button", { name: "Save contact" }).click();
      await expect(d.getByRole("alert")).toContainText("include street");
      await expect(d.locator('[name="city"]')).toBeFocused();
      await expect(d.getByLabel("First name", { exact: true })).toHaveValue(
        "Morgan",
      );
      await d.locator('[name="city"]').fill("Atlanta");
      await d.locator('[name="state"]').fill("GA");
      await d.locator('[name="postalCode"]').fill("30301");
      await p.route("**/api/team/contacts", (r) =>
        r.request().method() === "POST"
          ? r.fulfill({
              status: 409,
              json: {
                ok: false,
                message: "Contact already exists (Morgan Test).",
                existingContactId: "00000000-0000-4000-8000-000000000002",
              },
            })
          : r.continue(),
      );
      await d.getByRole("button", { name: "Save contact" }).click();
      await expect(d.getByRole("alert")).toContainText("already exists");
      await expect(
        d.getByRole("link", { name: "Open existing contact" }),
      ).toHaveAttribute("href", /contactId=/);
      await expect(d.getByLabel("First name", { exact: true })).toHaveValue(
        "Morgan",
      );
      await p.screenshot({
        path: dir + "/" + engine.name() + "-contact-retained.png",
        fullPage: true,
      });
    });
    await check("contact-server-contract", async (p) => {
      await go(p, "/team/contacts");
      const response = await p.evaluate(async () => {
        const f = new FormData();
        f.set("firstName", "Morgan");
        f.set("lastName", "Test");
        f.set("sourceType", "website");
        f.set("addressLine1", "123 Test");
        const r = await fetch("/api/team/contacts", {
          method: "POST",
          headers: { Accept: "application/json" },
          body: f,
        });
        return { status: r.status, body: await r.json() };
      });
      assert.equal(response.status, 400);
      assert.equal(response.body.ok, false);
      assert(response.body.fieldErrors.city);
    });
    await check("access-keeps-edits-before-hydration", async (p) => {
      const field = await fillBeforeHydration(
        p,
        "/team/admin/access",
        '#members input[name="name"]',
        "Edited before hydration",
      );
      await expect(p.getByRole("tab", { name: /Members/ })).toContainText(
        "unsaved",
      );
      await p
        .locator("aside")
        .getByRole("button", { name: "Contacts", exact: true })
        .click();
      await expect(warning(p)).toBeVisible();
      await warning(p)
        .getByRole("button", { name: "Keep editing", exact: true })
        .click();
      await expect(field).toHaveValue("Edited before hydration");
    });
    await check("access-sidebar-and-undo", async (p) => {
      await go(p, "/team/admin/access");
      const f = p.locator('#members input[name="name"]').first();
      const original = await f.inputValue();
      await f.fill("Changed member");
      await expect(p.getByRole("tab", { name: /Members/ })).toContainText(
        "unsaved",
      );
      await p
        .locator("aside")
        .getByRole("button", { name: "Contacts", exact: true })
        .click();
      await expect(warning(p)).toBeVisible();
      for (let step = 0; step < 10; step++) {
        await p.keyboard.press(step % 3 === 0 ? "Shift+Tab" : "Tab");
        assert(
          await warning(p).evaluate((dialog) =>
            dialog.contains(document.activeElement),
          ),
        );
      }
      await warning(p)
        .getByRole("button", { name: "Keep editing", exact: true })
        .focus();
      await expect(
        warning(p).getByRole("button", { name: "Keep editing", exact: true }),
      ).toBeFocused();
      await warning(p)
        .getByRole("button", { name: "Keep editing", exact: true })
        .click();
      await expect(f).toHaveValue("Changed member");
      await f.fill(original);
      await expect(p.getByRole("tab", { name: /Members/ })).not.toContainText(
        "unsaved",
      );
      await f.fill("Changed again");
      await p
        .locator("aside")
        .getByRole("button", { name: "Contacts", exact: true })
        .click();
      await warning(p)
        .getByRole("button", { name: "Discard changes", exact: true })
        .click();
      await expect(
        p.getByRole("heading", { name: "Contacts", exact: true }).first(),
      ).toBeVisible();
    });
    for (const pageType of ["access", "policy"])
      await check(pageType + "-history", async (p) => {
        await go(p, "/team/contacts");
        await p
          .locator("aside")
          .getByRole("button", {
            name: pageType === "access" ? "Access" : /Policy/,
            exact: pageType === "access",
          })
          .click();
        await p.waitForURL("**/team/admin/" + pageType);
        if (pageType === "policy")
          await p.locator("#company_profile button[aria-expanded]").click();
        const f = p
          .locator(
            pageType === "access"
              ? '#members input[name="name"]'
              : '#company_profile input[name="businessName"]',
          )
          .first();
        await f.fill("History draft");
        await p.evaluate(() => history.back());
        await expect(warning(p)).toBeVisible();
        await warning(p)
          .getByRole("button", { name: "Keep editing", exact: true })
          .click();
        await expect(f).toHaveValue("History draft");
        assert(p.url().includes("/admin/" + pageType));
        await p.evaluate(() => history.back());
        await expect(warning(p)).toBeVisible();
        await warning(p)
          .getByRole("button", { name: "Discard changes", exact: true })
          .click();
        await expect(
          p.getByRole("heading", { name: "Contacts", exact: true }).first(),
        ).toBeVisible();
        await p.evaluate(() => history.forward());
        await p.waitForURL("**/team/admin/" + pageType);
        if (pageType === "policy")
          await p.locator("#company_profile button[aria-expanded]").click();
        await expect(f).not.toHaveValue("History draft");
      });
    await check("policy-keeps-search-before-hydration", async (p) => {
      await fillBeforeHydration(
        p,
        "/team/admin/policy",
        "#policy-center-search",
        "quiet",
      );
      await expect(
        p.getByRole("button", { name: "Clear", exact: true }),
      ).toBeVisible();
      await p.getByRole("button", { name: "Business", exact: true }).click();
      await expect(
        p.getByRole("button", { name: "Search all categories" }),
      ).toBeVisible();
    });
    await check("policy-search-and-undo", async (p) => {
      await go(p, "/team/admin/policy");
      await expect(
        p.getByRole("button", { name: "All", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await p.getByLabel(/Search policies/).fill("quiet");
      await expect(
        p.getByRole("button", { name: "Clear", exact: true }),
      ).toBeVisible();
      await expect(p.locator("#quiet_hours")).toBeVisible();
      await p.getByRole("button", { name: "Business", exact: true }).click();
      await expect(
        p.getByRole("button", { name: "Search all categories" }),
      ).toBeVisible();
      await p.getByRole("button", { name: "Search all categories" }).click();
      await expect(p.getByLabel(/Search policies/)).toHaveValue("quiet");
      await expect(p.locator("#quiet_hours")).toBeVisible();
      await p.locator("#quiet_hours button[aria-expanded]").click();
      const f = p.locator('#quiet_hours input[name="sms_start"]');
      const original = await f.inputValue();
      await f.fill("21:15");
      await expect(p.locator("#quiet_hours")).toContainText("Unsaved changes");
      await f.fill(original);
      await expect(
        p.locator("#quiet_hours button[aria-expanded]"),
      ).not.toContainText("Unsaved changes");
    });
    await check("nav-labels", async (p) => {
      await go(p, "/team/contacts");
      for (const width of [320, 375, 390]) {
        await p.setViewportSize({ width, height: 700 });
        const labels = await p
          .locator("[data-team-bottom-nav] button > span:last-child")
          .evaluateAll((es) =>
            es.map((e) => ({
              text: e.textContent,
              width: e.clientWidth,
              scroll: e.scrollWidth,
            })),
          );
        assert(
          labels.every((x) => x.width >= x.scroll),
          JSON.stringify(labels),
        );
        await p.screenshot({
          path: dir + "/" + engine.name() + "-nav-" + width + ".png",
          fullPage: true,
        });
      }
    });

    await check("new-contact-restores-keyboard-focus", async (p) => {
      await go(p, "/team/contacts");
      const trigger = p.getByRole("button", {
        name: "Add contact",
        exact: true,
      });
      for (let attempt = 0; attempt < 3; attempt++) {
        await trigger.click();
        const drawer = p.getByRole("dialog", {
          name: "New contact",
          exact: true,
        });
        await expect(drawer).toBeVisible();
        await p.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        await expect(trigger).toBeFocused();
      }
    });
    await check("contact-errors-pending-and-success", async (p) => {
      await go(p, "/team/contacts");
      await p.getByRole("button", { name: "Add contact", exact: true }).click();
      const d = p.getByRole("dialog");
      await d.getByLabel("First name", { exact: true }).fill("Morgan");
      await d.getByLabel("Last name", { exact: true }).fill("Test");
      await d.locator('select[name="sourceType"]').selectOption({ index: 1 });
      for (const status of [401, 403, 503]) {
        await p.route("**/api/team/contacts", (r) =>
          r.request().method() === "POST"
            ? r.fulfill({ status, json: { error: "failure" } })
            : r.continue(),
        );
        await d.getByRole("button", { name: "Save contact" }).click();
        await expect(d.getByRole("alert")).toBeVisible();
        await expect(d.getByLabel("First name", { exact: true })).toHaveValue(
          "Morgan",
        );
        await p.unroute("**/api/team/contacts");
      }
      await p.route("**/api/team/contacts", (r) =>
        r.request().method() === "POST" ? r.abort() : r.continue(),
      );
      await d.getByRole("button", { name: "Save contact" }).click();
      await expect(d.getByRole("alert")).toContainText(
        "could not be confirmed",
      );
      await p.unroute("**/api/team/contacts");
      let count = 0;
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => (release = r));
      await p.route("**/api/team/contacts", async (r) => {
        if (r.request().method() !== "POST") return r.continue();
        count++;
        await gate;
        await r.fulfill({
          status: 201,
          json: {
            ok: true,
            contactId: "00000000-0000-4000-8000-000000000002",
            redirectTo:
              "/team/contacts?created=00000000-0000-4000-8000-000000000002",
          },
        });
      });
      await d.getByRole("button", { name: "Save contact" }).click();
      await expect(d.getByRole("button", { name: "Saving..." })).toBeDisabled();
      await p.keyboard.press("Escape");
      await expect(d).toBeVisible();
      await expect(
        d.getByRole("button", { name: "Close New contact" }),
      ).toBeDisabled();
      release();
      await expect(d).toHaveCount(0);
      assert.equal(count, 1);
      await p.waitForURL("**/team/contacts?created=*");
    });
    await check("edit-save-errors-and-success", async (p) => {
      await go(
        p,
        "/team/contacts?contactId=00000000-0000-4000-8000-000000000002",
      );
      for (const [title, endpoint, label] of [
        ["Edit contact", "contact", "Email"],
        ["Edit name", "name", "First"],
      ]) {
        await p.getByRole("button", { name: title, exact: true }).click();
        const d = p.getByRole("dialog", { name: title, exact: true });
        const field = d.getByLabel(label, { exact: true });
        const draft = label === "Email" ? "draft@example.invalid" : "Retained";
        await field.fill(draft);
        await p.route("**/api/team/contacts/" + endpoint, (r) =>
          r.fulfill({
            status: 503,
            json: { ok: false, message: "Temporary save failure" },
          }),
        );
        await d.getByRole("button", { name: "Save", exact: true }).click();
        await expect(d.getByRole("alert")).toContainText("Temporary");
        await expect(field).toHaveValue(draft);
        await p.unroute("**/api/team/contacts/" + endpoint);
        let release: () => void = () => {};
        const gate = new Promise<void>((r) => (release = r));
        let calls = 0;
        await p.route("**/api/team/contacts/" + endpoint, async (r) => {
          calls++;
          await gate;
          await r.fulfill({ json: { ok: true } });
        });
        await d.getByRole("button", { name: "Save", exact: true }).click();
        await p.keyboard.press("Escape");
        await expect(d).toBeVisible();
        await expect(
          d.getByRole("button", { name: "Saving..." }),
        ).toBeDisabled();
        release();
        await expect(d).toHaveCount(0);
        assert.equal(calls, 1);
        await p.unroute("**/api/team/contacts/" + endpoint);
      }
    });
    await check("failed-access-save-retains-input", async (p) => {
      await go(p, "/team/admin/access");
      const field = p.locator('#members input[name="name"]').first();
      await field.fill("Retain failed member");
      await field
        .locator("xpath=ancestor::form")
        .getByRole("button", { name: "Update", exact: true })
        .click();
      await expect(
        p
          .getByRole("alert")
          .filter({
            hasText:
              /could not confirm|unreadable|could not be confirmed|Unable/,
          })
          .first(),
      ).toBeVisible({ timeout: 30000 });
      await expect(field).toHaveValue("Retain failed member");
      await expect(p.getByRole("tab", { name: /Members/ })).toContainText(
        "unsaved",
      );
      await p.screenshot({
        path: dir + "/" + engine.name() + "-failed-access-retained.png",
        fullPage: true,
      });
    });
    await check("failed-policy-save-retains-input", async (p) => {
      await go(p, "/team/admin/policy#company_profile");
      const field = p.locator('#company_profile input[name="businessName"]');
      await field.fill("Retain failed policy");
      await field
        .locator("xpath=ancestor::form")
        .getByRole("button", { name: "Save company profile", exact: true })
        .click();
      await expect(p.locator("#company_profile")).toContainText(
        "Your unsaved changes have been kept",
        { timeout: 30000 },
      );
      await expect(field).toHaveValue("Retain failed policy");
      await expect(
        p.locator("#company_profile button[aria-expanded]"),
      ).toContainText("Unsaved changes");
      await p.screenshot({
        path: dir + "/" + engine.name() + "-failed-policy-retained.png",
        fullPage: true,
      });
      await p
        .locator("#company_profile")
        .getByRole("button", { name: "Revert unsaved changes" })
        .click();
      await expect(field).not.toHaveValue("Retain failed policy");
    });
    await check("multiple-access-forms", async (p) => {
      await go(p, "/team/admin/access");
      const field = p.locator('#members input[name="name"]').first();
      await field.fill("Two drafts");
      await p.getByRole("tab", { name: "Routing", exact: true }).click();
      const select = p.getByRole("combobox", { name: "Default lead assignee" });
      await select.selectOption({ index: 1 });
      await p.getByRole("tab", { name: /Members/ }).click();
      const save = field
        .locator("xpath=ancestor::form")
        .getByRole("button", { name: "Update", exact: true });
      await save.click();
      await expect(warning(p)).toContainText("other forms");
      await warning(p)
        .getByRole("button", { name: "Keep editing", exact: true })
        .click();
      await expect(field).toHaveValue("Two drafts");
      await save.click();
      await warning(p)
        .getByRole("button", { name: "Save and discard other changes" })
        .click();
      await expect(p.getByRole("alert").first()).toBeVisible({
        timeout: 30000,
      });
      await expect(field).toHaveValue("Two drafts");
      await p.getByRole("tab", { name: /Routing/ }).click();
      await expect(select).not.toHaveValue("");
    });
    await check("role-template-dirty-state", async (p) => {
      await go(p, "/team/admin/access");
      await p.getByRole("tab", { name: "Roles", exact: true }).click();
      await p.locator("summary").filter({ hasText: "Create role" }).click();
      const select = p.getByLabel("Permission starting point");
      await select.selectOption({ index: 1 });
      await expect(
        p.getByRole("tab", { name: "Roles", exact: true }),
      ).not.toContainText("unsaved");
      await p.getByRole("button", { name: /Apply selected template/ }).click();
      await expect(p.getByRole("tab", { name: /Roles/ })).toContainText(
        "unsaved",
      );
      await p.getByRole("button", { name: /Clear permissions/ }).click();
      await expect(p.getByRole("tab", { name: /Roles/ })).not.toContainText(
        "unsaved",
      );
    });
    await check("forward-and-reload-warning", async (p) => {
      await go(p, "/team/admin/access");
      await p
        .locator("aside")
        .getByRole("button", { name: "Policy Center", exact: true })
        .click();
      await p.waitForURL("**/team/admin/policy");
      await p.goBack({ waitUntil: "networkidle" });
      const f = p.locator('#members input[name="name"]').first();
      await f.fill("Forward draft");
      await p.evaluate(() => history.forward());
      await expect(warning(p)).toBeVisible();
      await warning(p)
        .getByRole("button", { name: "Keep editing", exact: true })
        .click();
      await expect(f).toHaveValue("Forward draft");
      let warned = false;
      p.once("dialog", async (d) => {
        assert.equal(d.type(), "beforeunload");
        warned = true;
        await d.dismiss();
      });
      await p.evaluate(() => location.reload());
      await p.waitForTimeout(350);
      assert(warned);
      await expect(f).toHaveValue("Forward draft");
      await p.evaluate(() => history.forward());
      await warning(p)
        .getByRole("button", { name: "Discard changes", exact: true })
        .click();
      await p.waitForURL("**/team/admin/policy");
    });

    await b.close();
  }
  if (results.some((r) => !r.passed)) process.exitCode = 1;
} finally {
  preview?.kill("SIGTERM");
}
