import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium, webkit, expect } from "@playwright/test";

const require = createRequire(import.meta.url);
const origin = process.env.SITE_REDESIGN_BASE_URL || "http://127.0.0.1:3100";
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(origin).hostname),
  "Use a local preview only",
);
const output = `artifacts/customer-homepage/${process.env.CUSTOMER_BROWSER || "chromium"}`;
await mkdir(output, { recursive: true });
const engine = process.env.CUSTOMER_BROWSER || "chromium";
const browser = await { chromium, webkit }[engine].launch();
const report = {
  checks: [],
  accessibility: [],
  screenshots: [],
  errors: [],
  devDiagnostics: [],
};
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
let quoteRequests = 0;
let failQuote = false;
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
    quoteRequests += 1;
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (failQuote)
      return route.fulfill({
        status: 503,
        json: { error: "Please try again shortly." },
      });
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
page.setDefaultTimeout(15000);
page.setDefaultNavigationTimeout(90000);
page.on("pageerror", (error) => {
  const entry = {
    path: new URL(page.url()).pathname,
    error: error.message,
  };
  // WebKit sometimes cancels Next's development-only source-map request when
  // navigating. Record it separately; application and chunk errors still fail.
  if (
    error.message.includes("/__nextjs_original-stack-frames") &&
    error.message.includes("access control checks")
  ) {
    report.devDiagnostics.push(entry);
  } else {
    report.errors.push(entry);
  }
});
async function visit(path) {
  const response = await page.goto(origin + path, { waitUntil: "load" });
  assert.equal(response.status(), 200, path);
  // Wait for the lazy public help widget before leaving the page. WebKit can
  // report a cancelled chunk load as an error during rapid dev-server navigation.
  if (!/^\/(book|quote|partners|schedule|contractors)/.test(path)) {
    await page
      .getByRole("button", { name: "Ask Stonegate", exact: true })
      .waitFor();
  }
  console.log(`${engine}: ${path}`);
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
    window.axe.run(document, {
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
    [1366, 768, "laptop"],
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
    const logo = page.locator(".public-brand-logo");
    assert.equal(
      await logo.evaluate((el) => getComputedStyle(el).objectFit),
      "contain",
    );
    assert.ok(await logo.evaluate((el) => el.complete && el.naturalWidth > 0));
    if (label === "laptop") {
      const button = await page
        .getByRole("button", { name: "Continue", exact: true })
        .boundingBox();
      assert.ok(
        button && button.y + button.height <= height,
        "Continue fits first laptop viewport",
      );
    }
    assert.equal(
      await page.locator("main details[open]").count(),
      0,
      "FAQs start collapsed",
    );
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
  // Every estimate entry point shares the selection, including new-tab and Back.
  for (const [selector, mobile] of [
    ["header", false],
    ["footer", false],
    ['[aria-label="Contact and estimate"]', true],
    ['[aria-label="Site navigation"]', true],
  ]) {
    await page.setViewportSize({
      width: mobile ? 390 : 1440,
      height: mobile ? 844 : 1000,
    });
    await visit("/?source=kept#home-heading");
    await page.getByRole("radio", { name: "Appliances", exact: true }).check();
    await expect(page).toHaveURL(/source=kept&pickup=appliances#home-heading$/);
    if (selector.includes("Site navigation"))
      await page.getByRole("button", { name: "Open navigation" }).click();
    const link = page
      .locator(selector)
      .getByRole("link", { name: "Get an estimate", exact: true });
    await expect(link).toHaveAttribute("href", "/book?pickup=appliances");
    const newTab = await context.newPage();
    await newTab.goto(origin + (await link.getAttribute("href")));
    await expect(
      newTab.getByRole("button", { name: "Appliances", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await newTab.close();
    await link.click();
    await expect(page).toHaveURL(/\/book\?pickup=appliances$/);
    await page.goBack();
    await page
      .getByRole("button", { name: "Ask Stonegate", exact: true })
      .waitFor();
    await expect(
      page.getByRole("radio", { name: "Appliances", exact: true }),
    ).toBeChecked();
    report.checks.push(`${selector}: pickup survives link, new tab and Back`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await context.clearCookies();
  await visit("/");
  const notice = page.getByRole("region", { name: "Your cookie choices" });
  await expect(notice).toBeVisible();
  const noticeBox = await notice.boundingBox();
  const heroBox = await page.locator("#home-heading").boundingBox();
  assert.ok(
    noticeBox.y + noticeBox.height <= heroBox.y,
    "Cookie notice stays above hero, not over controls",
  );
  await checkAxe("first visit with cookies");
  await page
    .getByRole("button", { name: "Reject optional cookies", exact: true })
    .click();
  const settings = page.getByRole("button", {
    name: "Cookie settings",
    exact: true,
  });
  await settings.click();
  const cookieDialog = page.getByRole("dialog", { name: "Cookie settings" });
  await expect(cookieDialog).toBeVisible();
  await expect(
    cookieDialog.getByRole("heading", { name: "Cookie settings" }),
  ).toBeFocused();
  await checkAxe("cookie settings dialog");
  await page.keyboard.press("Escape");
  await expect(cookieDialog).not.toBeVisible();
  await expect(settings).toBeFocused();
  await page.evaluate(() => scrollTo(0, 0));
  const launcher = page.getByRole("button", {
    name: "Ask Stonegate",
    exact: true,
  });
  await launcher.click();
  const chat = page.getByRole("dialog", { name: "Stonegate Assist" });
  const question = page.getByRole("textbox", { name: "Your question" });
  await expect(question).toBeFocused();
  await question.fill("Unsent local test draft");
  await checkAxe("chat dialog");
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    assert.ok(
      await page.evaluate(
        () =>
          document.activeElement === document.body ||
          !!document.activeElement.closest("dialog"),
      ),
      "Tab cannot enter background controls",
    );
  }
  await page.keyboard.press("Escape");
  await expect(chat).not.toBeVisible();
  await expect(launcher).toBeFocused();
  await launcher.click();
  await expect(question).toHaveValue("Unsent local test draft");
  await page.getByRole("button", { name: "Close chat" }).click();
  report.checks.push(
    "Cookie notice avoids hero; cookie/chat dialogs are named, focus-contained, Escape-dismissible; chat draft retained",
  );

  await page.setViewportSize({ width: 683, height: 384 }); // Effective viewport at 200% laptop zoom.
  await visit("/");
  await noOverflow("200% effective zoom");
  await launcher.click();
  await expect(question).toBeVisible();
  const box = await chat.boundingBox();
  assert.ok(
    box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= 683 &&
      box.y + box.height <= 384,
  );
  await page.getByRole("button", { name: "Close chat" }).click();
  report.checks.push(
    "200% effective zoom: no horizontal overflow, chat fits viewport and remains operable",
  );

  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const [label, query, formLabel] of [
    ["Furniture", "furniture", "Furniture"],
    ["Appliances", "appliances", "Appliances"],
    ["Cleanout", "general_junk", "Mixed household items"],
    ["Something else", "other", "Other (describe below)"],
  ]) {
    await visit("/");
    await page.getByRole("radio", { name: label, exact: true }).check();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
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
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.waitForURL(/\/book\??$/);
  report.checks.push("Starter remains optional: direct form entry works");

  await visit("/book?pickup=furniture");
  const zip = page.getByRole("textbox", { name: "Job ZIP code", exact: true });
  await page
    .locator("label")
    .filter({ hasText: /^Job ZIP code$/ })
    .click();
  await expect(zip).toBeFocused();
  await zip.fill("30189");
  const sizes = page.getByRole("radiogroup", {
    name: "How much junk are we hauling away?",
  });
  const sizeChoices = sizes.getByRole("radio");
  await sizeChoices.first().focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await expect(sizeChoices.nth(1)).toBeChecked();
  await page
    .getByRole("button", { name: "Continue to contact details", exact: true })
    .click();
  await expect(
    page.locator("footer").getByRole("link", { name: "Get an estimate" }),
  ).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "First name", exact: true })
    .fill("Local QA");
  await page
    .getByRole("textbox", { name: "Mobile number", exact: true })
    .fill("(404) 555-0100");
  await checkAxe("quote contact step");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(zip).toHaveValue("30189");
  await expect(sizeChoices.nth(1)).toBeChecked();
  await expect(
    page.getByRole("button", { name: "Furniture", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await checkAxe("quote job step");
  report.checks.push(
    "Quote labels focus fields, arrow keys select size, Back preserves job/contact state, footer has no restart link",
  );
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
  await page.getByRole("radio", { name: /Small pickup/ }).focus();
  await page.keyboard.press("Space");
  await page.locator("input[name=zip]").fill("30189");
  await page
    .getByRole("button", { name: "Continue to contact details", exact: true })
    .click();
  await page.locator("input[name=name]").fill("Local QA");
  await page.locator("input[name=phone]").fill("(404) 555-0100");
  await expect(
    page.getByRole("textbox", { name: "First name", exact: true }),
  ).toHaveValue("Local QA");
  failQuote = true;
  await page
    .getByRole("button", { name: "Get my estimate", exact: true })
    .click();
  await expect(
    page.getByText("Please try again shortly.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Mobile number", exact: true }),
  ).toHaveValue("(404) 555-0100");
  failQuote = false;
  const before = quoteRequests;
  await page
    .getByRole("button", { name: "Get my estimate", exact: true })
    .dblclick();
  await expect.poll(() => quoteRequests).toBe(before + 1);
  report.checks.push(
    "Failed estimate retains entries; retry succeeds; rapid double-click sends one mock request",
  );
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
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.waitForURL("**/book?pickup=furniture");
    const campaignCookie = (await context.cookies()).find(
      (cookie) => cookie.name === "myst_utm",
    );
    assert.equal(Boolean(campaignCookie), advertising);
    if (advertising) {
      await page.getByRole("radio", { name: /Small pickup/ }).focus();
      await page.keyboard.press("Space");
      await page.locator("input[name=zip]").fill("30189");
      await page
        .getByRole("button", {
          name: "Continue to contact details",
          exact: true,
        })
        .click();
      await page.locator("input[name=name]").fill("Local QA");
      await page.locator("input[name=phone]").fill("(404) 555-0100");
      await page
        .getByRole("button", { name: "Get my estimate", exact: true })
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
    .getByRole("button", { name: "Continue", exact: true })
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
  await visit("/pricing?pe_load=half&pe_mattress=1&pe_paint=2&pe_tire=1");
  const pricingCta = page
    .locator('[aria-label="Contact and estimate"]')
    .getByRole("link", { name: "Get an estimate" });
  await expect(pricingCta).toHaveAttribute("href", /pe_load=half/);
  const pricingHref = await pricingCta.getAttribute("href");
  assert.ok(
    pricingHref.includes("pe_load=half") &&
      pricingHref.includes("pe_mattress=1") &&
      pricingHref.includes("intent=pricing-estimator"),
  );
  await pricingCta.click();
  await expect(
    page.getByPlaceholder("Gate codes, stairs, heavy items, etc."),
  ).toHaveValue(/Pricing estimator selection:/);
  await expect(
    page.getByPlaceholder("Gate codes, stairs, heavy items, etc."),
  ).toHaveValue(/1 mattress \(\+\$40\)/);
  report.checks.push(
    "Calculator selections still reach quote notes through shared estimate links",
  );
  for (const path of ["/privacy", "/terms", "/service-agreement"]) {
    await visit(path);
    assert.equal(
      (await page.title()).split("Stonegate Junk Removal").length - 1,
      1,
      `${path} title has one brand`,
    );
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
