import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium, expect } from "@playwright/test";

const require = createRequire(import.meta.url);
const origin = process.env.SITE_REDESIGN_BASE_URL || "http://127.0.0.1:3100";
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(origin).hostname),
  "Use a local preview only",
);
const output = "output/stonegate-homepage-implementation";
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const report = { checks: [], accessibility: [], screenshots: [], errors: [] };
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
});
await context.addCookies([
  {
    name: "sg_cookie_consent",
    value: encodeURIComponent(
      JSON.stringify({
        version: 1,
        analytics: false,
        advertising: false,
        updatedAt: Date.now(),
      }),
    ),
    url: origin,
  },
]);
let quotePayload;
let uploaded = false;
// All business endpoints are mocked; the test cannot create leads or send messages.
async function mockRequests(route) {
  const request = route.request();
  const url = new URL(request.url());
  if (url.pathname === "/api/public/junk-quote/uploads") {
    uploaded = true;
    return route.fulfill({
      json: {
        ok: true,
        uploads: [{ url: "https://example.test/qa-photo.png" }],
      },
    });
  }
  if (url.pathname === "/api/junk-quote") {
    quotePayload = request.postDataJSON();
    return route.fulfill({
      json: {
        ok: true,
        quoteId: "homepage-test-only",
        quote: {
          loadFractionEstimate: 0.25,
          priceLow: 195,
          priceHigh: 310,
          displayTierLabel: "Small pickup",
          reasonSummary: "Local browser test estimate",
          discountPercent: 0,
          weightRisk: "normal",
        },
      },
    });
  }
  if (url.pathname.startsWith("/api/"))
    return route.fulfill({
      status: 503,
      json: { error: "Local test: endpoint not connected" },
    });
  if (url.origin !== origin) return route.abort();
  return route.continue();
}
await context.route("**/*", mockRequests);
const page = await context.newPage();
page.on("pageerror", (error) => report.errors.push(error.message));
async function visit(path) {
  const response = await page.goto(origin + path, { waitUntil: "networkidle" });
  assert.equal(response.status(), 200, path);
}
async function noOverflow(label) {
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
    label,
  );
}
async function checkAxe(label) {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const result = await page.evaluate(async () =>
    window.axe.run(document.querySelector("main"), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    }),
  );
  const violations = result.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.map((n) => n.target),
  }));
  report.accessibility.push({ label, violations });
  assert.deepEqual(violations, [], label + " accessibility");
}
try {
  for (const [width, height, label] of [
    [1440, 1000, "desktop"],
    [390, 844, "mobile"],
    [320, 720, "small-mobile"],
    [768, 1024, "tablet"],
  ]) {
    await page.setViewportSize({ width, height });
    await visit("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Junk removal.",
    );
    await expect(
      page.getByRole("link", { name: /Google reviews/ }).first(),
    ).toBeVisible();
    await expect(page.locator('input[name="pickup"]:checked')).toHaveCount(0);
    await noOverflow(label);
    if (width === 1440 || width === 390) {
      await checkAxe(label);
      await page.screenshot({ path: `${output}/${label}.png` });
      await page.screenshot({
        path: `${output}/${label}-full.png`,
        fullPage: true,
      });
      report.screenshots.push(`${label}.png`, `${label}-full.png`);
    }
    report.checks.push(`${label}: homepage, no overflow, no default service`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const [label, query, formLabel] of [
    ["Furniture", "furniture", "Furniture"],
    ["Appliances", "appliances", "Appliances"],
    ["Cleanout", "general_junk", "Mixed household items"],
    ["Something else", "other", "Other (describe below)"],
  ]) {
    await visit("/");
    await page.getByRole("radio", { name: label, exact: true }).check();
    await page.getByRole("button", { name: "Continue to estimate" }).click();
    await page.waitForURL(`**/book?pickup=${query}`);
    await expect(
      page.getByRole("button", { name: formLabel, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: formLabel, exact: true }).click();
    await expect(
      page.getByRole("button", { name: formLabel, exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    report.checks.push(`${label}: selection carried through and editable`);
  }
  for (const path of [
    "/book",
    "/book?pickup=unexpected",
    "/book?pickup=furniture&pickup=appliances",
  ]) {
    await visit(path);
    for (const name of ["Furniture", "Appliances", "Mixed household items"]) {
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toHaveAttribute("aria-pressed", "false");
    }
    report.checks.push(`${path}: no unintended selection`);
  }
  await visit("/");
  await page.getByRole("button", { name: "Continue to estimate" }).click();
  await page.waitForURL("**/book?");
  report.checks.push("Starter remains optional: direct form entry works");

  await visit("/book?pickup=furniture");
  await page.getByRole("button", { name: "Add photos", exact: true }).click();
  await page.locator("input[type=file]").setInputFiles({
    name: "qa-photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRl8AAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await expect.poll(() => uploaded).toBe(true);
  await page.getByRole("radio", { name: /Small pickup/ }).click();
  await page.locator("input[name=zip]").fill("30189");
  await page
    .getByRole("button", { name: "Continue to estimate", exact: true })
    .click();
  await page.locator("input[name=name]").fill("Local QA");
  await page.locator("input[name=phone]").fill("(404) 555-0100");
  await page
    .getByRole("button", { name: "Get my instant estimate", exact: true })
    .click();
  await expect(
    page.getByText("Here's your estimate", { exact: true }),
  ).toBeVisible();
  assert.deepEqual(quotePayload.job.types, ["furniture"]);
  assert.deepEqual(quotePayload.job.photoUrls, [
    "https://example.test/qa-photo.png",
  ]);
  assert.equal(quotePayload.job.perceivedSize, "min_pickup");
  assert.equal(quotePayload.job.zip, "30189");
  assert.deepEqual(quotePayload.utm, {});
  report.checks.push(
    "Existing form: photo upload, size, ZIP, contact details, quote request and estimate display (mock API)",
  );

  for (const advertising of [false, true]) {
    await context.clearCookies({ name: "myst_utm" });
    await context.addCookies([
      {
        name: "sg_cookie_consent",
        value: encodeURIComponent(
          JSON.stringify({
            version: 1,
            analytics: false,
            advertising,
            updatedAt: Date.now(),
          }),
        ),
        url: origin,
      },
    ]);
    await visit(
      "/?utm_source=homepage_regression&utm_medium=paid_search&utm_campaign=palette_review",
    );
    await page.getByRole("radio", { name: "Furniture", exact: true }).check();
    await page.getByRole("button", { name: "Continue to estimate" }).click();
    await page.waitForURL("**/book?pickup=furniture");
    const campaignCookie = (await context.cookies()).find(
      (cookie) => cookie.name === "myst_utm",
    );
    assert.equal(Boolean(campaignCookie), advertising);
    if (advertising) {
      await page.getByRole("radio", { name: /Small pickup/ }).click();
      await page.locator("input[name=zip]").fill("30189");
      await page
        .getByRole("button", { name: "Continue to estimate", exact: true })
        .click();
      await page.locator("input[name=name]").fill("Local QA");
      await page.locator("input[name=phone]").fill("(404) 555-0100");
      await page
        .getByRole("button", { name: "Get my instant estimate", exact: true })
        .click();
      await expect(
        page.getByText("Here's your estimate", { exact: true }),
      ).toBeVisible();
      assert.deepEqual(quotePayload.utm, {
        source: "homepage_regression",
        medium: "paid_search",
        campaign: "palette_review",
      });
    }
    report.checks.push(
      `Advertising consent ${advertising}: campaign ${advertising ? "reaches existing quote payload" : "is not stored"}`,
    );
  }

  const nativeContext = await browser.newContext({ javaScriptEnabled: false });
  await nativeContext.addCookies(await context.cookies());
  await nativeContext.route("**/*", mockRequests);
  const nativePage = await nativeContext.newPage();
  await nativePage.goto(origin);
  await nativePage
    .getByRole("radio", { name: "Appliances", exact: true })
    .check();
  await nativePage
    .getByRole("button", { name: "Continue to estimate" })
    .click();
  await nativePage.waitForURL("**/book?pickup=appliances");
  await expect(
    nativePage.getByRole("button", { name: "Appliances", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await nativeContext.close();
  report.checks.push(
    "Native homepage selector and quote preselection work without JavaScript",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await visit("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(
    page.getByRole("dialog", { name: "Site navigation" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Site navigation" }),
  ).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open navigation" }),
  ).toBeFocused();
  report.checks.push("Mobile menu opens, Escape closes, focus restored");
  for (const path of [
    "/services",
    "/services/furniture",
    "/pricing",
    "/areas",
    "/about",
    "/reviews",
    "/gallery",
    "/contact",
    "/estimate",
    "/bookdemo",
    "/privacy",
    "/terms",
    "/service-agreement",
    "/contractors",
    "/partners",
    "/partners/login",
    "/partners/request-access",
    "/schedule",
    "/quote/payment-return",
  ]) {
    await visit(path);
    await noOverflow(path);
    assert.equal(
      await page
        .locator(".customer-theme")
        .evaluate((el) =>
          getComputedStyle(el).getPropertyValue("--color-primary-800").trim(),
        ),
      "#143c3a",
      path,
    );
    report.checks.push(`${path}: loads, palette applied, no mobile overflow`);
  }
  assert.deepEqual(report.errors, [], "No browser runtime errors");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await writeFile(
    `${output}/browser-checks.json`,
    JSON.stringify(report, null, 2),
  );
  await browser.close();
}
