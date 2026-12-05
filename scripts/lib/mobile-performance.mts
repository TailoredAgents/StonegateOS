import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "@playwright/test";

type ApiCall = {
  method: string;
  path: string;
  query: Record<string, string>;
  durationMs?: number;
};
type Screen = { name: string; path: string; screen: string; ready?: string };

export async function measureMobilePerformance({
  browser,
  siteBase,
  artifact,
  apiCalls,
  ids,
}: {
  browser: Browser;
  siteBase: string;
  artifact: string;
  apiCalls: ApiCall[];
  ids: {
    contactId: string;
    threadId: string;
    jobId: string;
    companyId: string;
  };
}) {
  const screens: Screen[] = [
    {
      name: "Inbox",
      path: "/mobile?screen=inbox",
      screen: "inbox",
      ready: "[data-inbox-list-scroll]",
    },
    {
      name: "Conversation",
      path: `/mobile?screen=inbox&threadId=${ids.threadId}`,
      screen: "inbox",
      ready: "#inbox-thread-scroll [data-message-id]",
    },
    {
      name: "Schedule",
      path: "/mobile?screen=calendar",
      screen: "calendar",
      ready: "[data-appointment-id]",
    },
    {
      name: "Job",
      path: `/mobile?screen=calendar&jobId=${ids.jobId}`,
      screen: "calendar",
      ready: "[data-mobile-job-panel]",
    },
    {
      name: "People",
      path: "/mobile?screen=contacts",
      screen: "contacts",
      ready: `#customer-${ids.contactId}`,
    },
    {
      name: "Person",
      path: `/mobile?screen=contacts&contactId=${ids.contactId}`,
      screen: "contacts",
      ready: "h2",
    },
    { name: "Companies", path: "/mobile?screen=partners", screen: "partners" },
    {
      name: "Company",
      path: `/mobile?screen=partners&companyId=${ids.companyId}`,
      screen: "partners",
    },
    {
      name: "Quotes",
      path: "/mobile?screen=quotes",
      screen: "quotes",
      ready: "[aria-label='Quote workspace']",
    },
    {
      name: "Create quote",
      path: "/mobile?screen=quotes&quote_mode=create",
      screen: "quotes",
    },
    { name: "Calls", path: "/mobile?screen=calls", screen: "calls" },
    { name: "Expenses", path: "/mobile?screen=expenses", screen: "expenses" },
    { name: "Owner", path: "/mobile?screen=owner", screen: "owner" },
    { name: "Access", path: "/mobile?screen=access", screen: "access" },
    { name: "Settings", path: "/mobile?screen=settings", screen: "settings" },
  ];
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  await context.addCookies([
    {
      name: "myst-team-session",
      value: "fixture-session-token",
      url: siteBase,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await context.addInitScript(() => {
    const state = {
      lcpMs: 0,
      cls: 0,
      blockingMs: 0,
      longTasks: 0,
      maxEventMs: 0,
    };
    (window as any).__mobilePerf = state;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) state.lcpMs = entry.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as any)
        if (!entry.hadRecentInput) state.cls += entry.value;
    }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.blockingMs += Math.max(0, entry.duration - 50);
        state.longTasks++;
      }
    }).observe({ type: "longtask", buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as any)
        if (entry.interactionId)
          state.maxEventMs = Math.max(state.maxEventMs, entry.duration);
    }).observe({ type: "event", buffered: true, durationThreshold: 16 } as any);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.setDefaultNavigationTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    const message = `${page.url()}: ${error.message}`;
    errors.push(message);
    console.error(message);
  });
  const failed: Array<{ url: string; status: number }> = [];
  page.on("response", (response) => {
    if (response.status() >= 400)
      failed.push({
        url: response.url().replace(siteBase, ""),
        status: response.status(),
      });
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setBlockedURLs", { urls: ["https://*"] });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 80,
    downloadThroughput: 1_600_000 / 8,
    uploadThroughput: 750_000 / 8,
  });

  async function ready(screen: Screen) {
    await page.locator(`[data-mobile-screen="${screen.screen}"]`).waitFor();
    if (screen.ready) await page.locator(screen.ready).first().waitFor();
  }
  const loads: any[] = [];
  const transitions: any[] = [];
  try {
    for (const screen of screens) {
      await cdp.send("Network.clearBrowserCache");
      const from = apiCalls.length;
      const before = performance.now();
      await page.goto(siteBase + screen.path, {
        waitUntil: "domcontentloaded",
      });
      await ready(screen);
      const visibleMs = performance.now() - before;
      await page
        .waitForLoadState("networkidle", { timeout: 4000 })
        .catch(() => undefined);
      const metric = await page.evaluate(() => {
        const navigation = performance.getEntriesByType(
          "navigation",
        )[0] as PerformanceNavigationTiming;
        const resources = performance.getEntriesByType(
          "resource",
        ) as PerformanceResourceTiming[];
        return {
          ...(window as any).__mobilePerf,
          ttfbMs: navigation.responseStart - navigation.requestStart,
          fcpMs:
            performance.getEntriesByName("first-contentful-paint")[0]
              ?.startTime ?? null,
          documentBytes: navigation.encodedBodySize,
          jsBytes: resources
            .filter((r) => r.initiatorType === "script")
            .reduce((n, r) => n + r.encodedBodySize, 0),
          requests: resources.length + 1,
          nodes: document.getElementsByTagName("*").length,
          overflow: document.documentElement.scrollWidth > innerWidth,
          resources: resources.map((r) => ({
            path: new URL(r.name).pathname,
            type: r.initiatorType,
            bytes: r.encodedBodySize,
            start: r.startTime,
            duration: r.duration,
          })),
        };
      });
      const sample = {
        screen: screen.name,
        path: screen.path,
        visibleMs,
        ...metric,
        api: apiCalls.slice(from),
      };
      loads.push(sample);
      console.log(
        JSON.stringify({
          phase: "cold",
          screen: screen.name,
          visibleMs: Math.round(visibleMs),
          ttfbMs: Math.round(metric.ttfbMs),
          lcpMs: Math.round(metric.lcpMs),
          jsKB: Math.round(metric.jsBytes / 1024),
          requests: metric.requests,
          apiRequests: sample.api.length,
        }),
      );
      await page.screenshot({
        path: join(
          artifact,
          `${screen.name.toLowerCase().replace(/ /g, "-")}.png`,
        ),
      });
    }
    const get = (name: string) => screens.find((s) => s.name === name)!;
    const cases: Array<{
      name: string;
      from: string;
      to: string;
      selector: string;
    }> = [
      {
        name: "Inbox → Schedule",
        from: "Inbox",
        to: "Schedule",
        selector: '[data-mobile-navigation] a[href="/mobile?screen=calendar"]',
      },
      {
        name: "Schedule → People",
        from: "Schedule",
        to: "People",
        selector: '[data-mobile-navigation] a[href="/mobile?screen=contacts"]',
      },
      {
        name: "People → Person",
        from: "People",
        to: "Person",
        selector: `#customer-${ids.contactId}`,
      },
      {
        name: "Inbox → Conversation",
        from: "Inbox",
        to: "Conversation",
        selector: `[data-inbox-list-scroll] a[href*="${ids.threadId}"]`,
      },
      {
        name: "Schedule → Settings",
        from: "Schedule",
        to: "Settings",
        selector: '[data-mobile-navigation] a[href="/mobile?screen=settings"]',
      },
      {
        name: "Settings → Expenses",
        from: "Settings",
        to: "Expenses",
        selector: 'a[href="/mobile?screen=expenses"]',
      },
      {
        name: "Settings → Quotes",
        from: "Settings",
        to: "Quotes",
        selector: 'a[href="/mobile?screen=quotes"]',
      },
    ];
    for (const sample of cases) {
      for (let round = 0; round < 3; round++) {
        await page.goto(siteBase + get(sample.from).path);
        await ready(get(sample.from));
        await page
          .waitForLoadState("networkidle", { timeout: 4000 })
          .catch(() => undefined);
        const from = apiCalls.length;
        const link = page.locator(sample.selector).first();
        await link.scrollIntoViewIfNeeded();
        await link.evaluate((element) => {
          element.addEventListener(
            "click",
            () => {
              (window as any).__mobileClickAt = performance.now();
            },
            { capture: true, once: true },
          );
        });
        await link.click();
        await page.waitForURL(
          (url) =>
            url.searchParams.get("screen") === get(sample.to).screen &&
            (!get(sample.to).path.includes("contactId") ||
              url.searchParams.get("contactId") === ids.contactId) &&
            (!get(sample.to).path.includes("threadId") ||
              url.searchParams.get("threadId") === ids.threadId),
        );
        await ready(get(sample.to));
        const elapsedMs = await page.evaluate(async () => {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
          return performance.now() - (window as any).__mobileClickAt;
        });
        const record = {
          name: sample.name,
          round: round + 1,
          elapsedMs,
          api: apiCalls.slice(from),
        };
        transitions.push(record);
        console.log(
          JSON.stringify({
            phase: "navigation",
            name: sample.name,
            round: round + 1,
            elapsedMs: Math.round(elapsedMs),
            apiRequests: record.api.length,
          }),
        );
      }
    }
    await page.goto(siteBase + get("Conversation").path);
    await ready(get("Conversation"));
    await page
      .waitForLoadState("networkidle", { timeout: 4000 })
      .catch(() => undefined);
    const start = performance.now();
    await page.getByRole("button", { name: "Book job", exact: true }).click();
    await page.locator("[data-staff-booking]").waitFor();
    transitions.push({
      name: "Conversation → Booking drawer",
      elapsedMs: performance.now() - start,
    });
    await page.screenshot({ path: join(artifact, "booking-drawer.png") });
    assert.deepEqual(errors, [], "No browser exceptions during the audit");
    assert.deepEqual(failed, [], "Every exercised data request succeeds");
    assert.deepEqual(
      loads.filter((sample) => sample.overflow).map((sample) => sample.screen),
      [],
      "Screens fit the mobile viewport",
    );
  } catch (error) {
    await page.screenshot({ path: join(artifact, "measurement-failure.png") });
    await writeFile(
      join(artifact, "measurement-failure.html"),
      await page.content(),
    );
    throw error;
  } finally {
    await writeFile(
      join(artifact, "results.json"),
      JSON.stringify(
        {
          environment: {
            build: "production",
            data: "synthetic local API",
            apiLatencyMs: 150,
            viewport: "390x844",
            cpuSlowdown: 4,
            networkLatencyMs: 80,
            downloadMbps: 1.6,
            serviceWorkers: "blocked",
            note: "Lab timings, not production field Core Web Vitals. maxEventMs is a sampled interaction duration, not a field INP percentile.",
          },
          loads,
          transitions,
          errors,
          failed,
        },
        null,
        2,
      ),
    );
    await context.close();
  }
}
