import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { chromium, webkit, expect } from "@playwright/test";
import tailwindConfig from "../apps/site/tailwind.config";

const repo = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(`${repo}package.json`);
const siteRequire = createRequire(`${repo}apps/site/package.json`);
const { build } = createRequire(require.resolve("tsx"))("esbuild");
const css = (
  await siteRequire("postcss")([
    siteRequire("tailwindcss")({
      ...tailwindConfig,
      content: [
        `${repo}apps/site/src/**/*.{ts,tsx}`,
        `${repo}scripts/test-mobile-inbox-layout.mts`,
      ],
    }),
  ]).process(readFileSync(`${repo}apps/site/src/app/globals.css`, "utf8"), {
    from: `${repo}apps/site/src/app/globals.css`,
  })
).css;
const bundle = await build({
  stdin: {
    contents: `
import React from 'react';import {createRoot} from 'react-dom/client';
import {MobileInboxFrame} from './src/app/mobile/MobileInboxFrame';
import {InboxMediaGallery} from './src/app/team/components/InboxMediaGallery';
import {InboxAutoScroll} from './src/app/team/components/InboxAutoScroll';
function App(){const [count,setCount]=React.useState(40);window.addMessage=()=>setCount(n=>n+1);return <main className="h-dvh overflow-hidden"><div className="flex h-full min-h-0 flex-col"><header className="h-20 shrink-0">Inbox</header><section className="flex min-h-0 flex-1 flex-col p-4"><MobileInboxFrame><div className="flex min-h-0 flex-1 flex-col overflow-hidden"><header data-inbox-conversation-header className="shrink-0"><div style={{height:44}}>Customer and channel</div><div data-inbox-context-actions style={{height:44}}>Primary actions</div></header><div id="messages" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{Array.from({length:count},(_,i)=><div key={i} className="p-3"><p>Message {i+1}</p><InboxMediaGallery messageId={'fixture-'+i} count={2}/></div>)}<InboxAutoScroll containerId="messages" bottomId="bottom" scopeKey="fixture" depsKey={'fixture:'+count}/><div id="bottom"/><form data-staff-booking><input aria-label="Booking notes"/></form></div><div data-inbox-reply className="shrink-0"><div data-inbox-composer><p>View draft</p><textarea aria-label="Reply"/><div style={{height:44}}>Send and attachment controls</div></div></div></div></MobileInboxFrame></section><nav data-mobile-navigation className="h-20 shrink-0">Inbox Calls Today More</nav></div></main>};createRoot(document.getElementById('root')).render(<App/>);`,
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
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  logLevel: "error",
});
const server = createServer((req, res) => {
  if (req.url?.startsWith("/api/team/inbox/media/")) {
    res.setHeader("Content-Type", "image/svg+xml");
    res.end(
      req.method === "HEAD"
        ? ""
        : '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="blue"/></svg>',
    );
    return;
  }
  if (req.url === "/app.js") {
    res.setHeader("Content-Type", "application/javascript");
    res.end(bundle.outputFiles[0].text);
    return;
  }
  res.setHeader("Content-Type", "text/html");
  res.end(
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"/><style>${css}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>`,
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert(address && typeof address !== "string");
let checks = 0;
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const size of [
        { width: 320, height: 568 },
        { width: 390, height: 664 },
        { width: 430, height: 800 },
      ]) {
        const page = await browser.newPage({ viewport: size });
        page.on("pageerror", (error) => console.error(error.message));
        await page.goto(`http://127.0.0.1:${address.port}`);
        const history = page.locator("#messages");
        await expect(history).toBeVisible();
        await expect
          .poll(() => history.evaluate((e) => e.clientHeight))
          .toBeGreaterThan(60);
        await history.evaluate((e) => (e.scrollTop = 0));
        const image = history.locator("img").first();
        await expect(image).toBeVisible();
        await expect
          .poll(() =>
            image.evaluate(
              (e: HTMLImageElement) => e.complete && e.naturalWidth > 0,
            ),
          )
          .toBe(true);
        assert(
          (await image.boundingBox())!.height > 100,
          "Loaded image retains a visible preview",
        );
        const initial = await history.evaluate((e) => ({
          height: e.clientHeight,
          top: e.getBoundingClientRect().top,
        }));
        for (let i = 0; i < 6; i++) {
          await history.evaluate(
            (e, n) => (e.scrollTop = n % 2 ? 150 : 500),
            i,
          );
          await page.waitForTimeout(30);
          assert.equal(
            await history.evaluate((e) => e.clientHeight),
            initial.height,
          );
        }
        await history.evaluate((e) => (e.scrollTop = 150));
        await page.waitForTimeout(100);
        await page.evaluate(() => {
          (window as any).addMessage();
        });
        await page.waitForTimeout(200);
        assert(
          Math.abs((await history.evaluate((e) => e.scrollTop)) - 150) < 3,
          "New message does not pull the reader away from history",
        );
        assert(
          await page.evaluate(
            () => document.documentElement.scrollHeight <= innerHeight + 1,
          ),
          "Only the history scrolls, not the whole page",
        );
        await page.setViewportSize({ ...size, height: size.height - 80 });
        await expect
          .poll(() => history.evaluate((e) => e.clientHeight))
          .toBeGreaterThan(40);
        await page.setViewportSize(size);
        await page.getByRole("textbox", { name: "Reply" }).focus();
        await page.evaluate(() => {
          Object.defineProperty(window.visualViewport, "height", {
            configurable: true,
            value: 300,
          });
          window.visualViewport!.dispatchEvent(new Event("resize"));
        });
        await expect(page.locator("[data-mobile-inbox-frame]")).toHaveAttribute(
          "data-keyboard",
          "open",
        );
        await expect
          .poll(() => history.evaluate((e) => e.clientHeight))
          .toBeGreaterThan(40);
        await page.getByRole("textbox", { name: "Booking notes" }).focus();
        await expect(page.locator("[data-mobile-inbox-frame]")).toHaveAttribute(
          "data-booking-focus",
          "true",
        );
        await expect(page.locator("[data-inbox-reply]")).toBeHidden();
        await expect(
          page.locator("[data-inbox-conversation-header]"),
        ).toBeHidden();
        await expect
          .poll(() => history.evaluate((e) => e.clientHeight))
          .toBeGreaterThan(250);
        await page.evaluate(() => {
          (document.activeElement as HTMLElement).blur();
          delete (window.visualViewport as any).height;
          window.visualViewport!.dispatchEvent(new Event("resize"));
        });
        await expect(page.locator("[data-mobile-inbox-frame]")).toHaveAttribute(
          "data-keyboard",
          "closed",
        );
        await expect
          .poll(() => history.evaluate((e) => e.clientHeight))
          .toBe(initial.height);
        if (engine.name() === "webkit" && size.width === 390)
          await page.screenshot({
            path: "/tmp/stonegate-mobile-inbox-webkit.png",
          });
        await page.close();
        checks++;
        console.log("PASS", engine.name(), size.width, size.height);
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
console.log(JSON.stringify({ passed: true, checks }));
