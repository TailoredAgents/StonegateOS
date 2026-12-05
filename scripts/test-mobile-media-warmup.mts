import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";

const repo = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("tsx"))("esbuild");

test("offline warming is bounded, retryable, employee-scoped and canceled on navigation", async () => {
  const bundle = await build({
    stdin: {
      contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
        import {MobileOfflineSnapshotCache} from './src/app/mobile/MobileOfflineRuntime';
        import {getAppointmentSnapshots} from './src/app/mobile/lib/offline-media';
        const root=createRoot(document.getElementById('root'));
        window.renderCache=props=>root.render(props ? <MobileOfflineSnapshotCache {...props}/> : null);
        window.readSnapshots=getAppointmentSnapshots;`,
      resolveDir: `${repo}apps/site`,
      loader: "tsx",
    },
    absWorkingDir: `${repo}apps/site`,
    tsconfig: `${repo}apps/site/tsconfig.json`,
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [
      {
        name: "router-boundary",
        setup(builder: any) {
          builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: "navigation",
            namespace: "stub",
          }));
          builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
            contents: "export const useRouter=()=>({refresh(){}});",
          }));
        },
      },
    ],
  });
  const calls: string[] = [];
  let active = 0,
    maxActive = 0,
    failOnce = true;
  const server = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://localhost").pathname;
    if (path === "/bundle.js") {
      res.setHeader("Content-Type", "application/javascript");
      res.end(bundle.outputFiles[0].text);
      return;
    }
    if (path.startsWith("/api/mobile/appointments/")) {
      const id = path.split("/")[4]!;
      calls.push(id);
      active++;
      maxActive = Math.max(maxActive, active);
      await delay(id.startsWith("cancel-") ? 1500 : 180);
      active--;
      const fail = id === "job-0" && failOnce;
      if (fail) failOnce = false;
      res.statusCode = fail ? 503 : 200;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(fail ? { error: "retry" } : { items: [] }));
      return;
    }
    res.setHeader("Content-Type", "text/html");
    res.end('<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const dayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const snapshots = Array.from({ length: 6 }, (_, i) => ({
    appointmentId: `job-${i}`,
    contactName: "Fixture",
    address: null,
    start: `${dayKey}T15:00:00Z`,
    end: `${dayKey}T16:00:00Z`,
    dayKey,
    status: "confirmed",
    canCaptureMedia: true,
    quotedScopeText: "Fixture scope",
    mediaSummary: {
      readyCount: 1,
      pendingCount: 0,
      coverMediaId: null,
      needsScope: false,
    },
    paymentSummary: null,
  }));
  async function render(employeeId: string, rows = snapshots) {
    await page.evaluate((props) => (window as any).renderCache(props), {
      employeeId,
      dayKey,
      authoritative: true,
      snapshots: rows,
    });
  }
  try {
    await page.goto(`http://127.0.0.1:${address.port}`);
    await render("employee-a", [
      ...snapshots,
      {
        ...snapshots[0]!,
        appointmentId: "empty",
        mediaKnownEmpty: true,
      } as any,
    ]);
    await expect.poll(() => calls.length).toBe(6);
    await expect.poll(() => active).toBe(0);
    assert.equal(maxActive, 2);
    assert(!calls.includes("empty"));
    await render("employee-a");
    await expect.poll(() => calls.length).toBe(7);
    assert.equal(
      calls[6],
      "job-0",
      "Failed reads retry; successful unchanged reads stay warm",
    );
    await expect.poll(() => active).toBe(0);
    await render(
      "employee-a",
      snapshots.map((s) =>
        s.appointmentId === "job-2"
          ? { ...s, mediaSummary: { ...s.mediaSummary, readyCount: 2 } }
          : s,
      ),
    );
    await expect.poll(() => calls.length).toBe(8);
    assert.equal(
      calls[7],
      "job-2",
      "Changed media summaries refresh immediately",
    );
    await expect.poll(() => active).toBe(0);
    await render("employee-b");
    await expect.poll(() => calls.length).toBe(14);
    await expect.poll(() => active).toBe(0);
    await expect
      .poll(async () =>
        page.evaluate(
          async (day) =>
            (await (window as any).readSnapshots("employee-a", day)).length,
          dayKey,
        ),
      )
      .toBe(6);
    await render(
      "employee-a",
      snapshots.map((s) => ({
        ...s,
        appointmentId: `cancel-${s.appointmentId}`,
      })),
    );
    await expect.poll(() => calls.length).toBe(16);
    await page.evaluate(() => (window as any).renderCache(null));
    await delay(600);
    assert.equal(
      calls.length,
      16,
      "Leaving the screen stops the remaining warmups",
    );
    await render("employee-b", []);
    await expect
      .poll(async () =>
        page.evaluate(
          async (day) =>
            (await (window as any).readSnapshots("employee-b", day)).length,
          dayKey,
        ),
      )
      .toBe(0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
