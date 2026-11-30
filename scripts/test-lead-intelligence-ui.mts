import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium, webkit, expect } from "@playwright/test";
const repo = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("tsx"))("esbuild");
const fixture = {
  settings: {
    enabled: true,
    alerts_enabled: true,
    monthly_limit_micros: 50000000,
    minimum_score: 70,
    interval_minutes: 30,
    recipient_user_id: "owner",
    recipient_phone: "+12025550111",
    focus: "Local cleanouts and removal",
    daily_alert_limit: null,
  },
  items: [],
  detail: null,
  count: 0,
  sources: [
    {
      id: "source",
      name: "Fictional Woodstock community",
      url: "https://www.facebook.com/groups/123/",
      enabled: true,
    },
  ],
  runs: [],
  dailyUsed: 0.58,
  dailyLimit: 1.5,
  used: 0.58,
  confirmed: 0.57,
  pending: 0.01,
  members: [
    { id: "owner", name: "Jeffrey (fictional)", phone: "+12025550111" },
  ],
  admin: true,
  canEdit: true,
  canConvert: true,
  configured: { worker: true, apify: true, ai: true, sms: true },
};
const opportunity = {
  id: "test-opportunity",
  source_id: "source",
  post_url: "https://www.facebook.com/groups/123/posts/456/",
  original_text:
    "Moving Friday and this couch has not sold. We live in Woodstock.",
  author_name: "Fictional Resident",
  author_id: "123",
  comments: [],
  posted_at: "2026-11-29T15:00:00Z",
  time_verified: true,
  qualification_status: "completed",
  qualification: {
    title: "Couch before moving",
    score: 82,
    category: "removal",
    reason: "Possible removal help before a move.",
    evidence: "Moving Friday and this couch has not sold.",
    budget: "Unknown",
    suggestedComment: "Do you need it removed before the move?",
    uncertainties: ["Confirm access and timing"],
    assessment: {
      signal: "moving_cleanout",
      solutionFit: 82,
      buyingIntent: 0,
      confidence: "medium",
      problem: "Unsold couch",
      possibleHelp: "Possible furniture removal",
      discoveryQuestion: "When does it need to be gone?",
      sourceCommentId: null,
      location: "Woodstock, from the post",
      urgency: "Friday, exact date unknown",
      serviceScope: "supported",
      channel: "comment",
    },
  },
  score: 82,
  error_code: null,
  status: "new",
  draft: "Do you need it removed before the move?",
  notes: "",
  revision: 1,
  lead_id: null,
  sales_opportunity_id: null,
  created_at: "2026-11-29T15:00:00Z",
  source_name: "Fictional Woodstock community",
  alert_status: "delivered",
  alert_cost_micros: 24900,
  alert_cost_error: null,
};
const data = {
  ...fixture,
  items: [opportunity],
  detail: opportunity,
  count: 1,
};
let saved: Record<string, unknown> | null = null;
const bundle = await build({
  stdin: {
    contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {IntelligenceWorkspace} from './src/app/team/sales/intelligence/Workspace';createRoot(document.getElementById('root')).render(<main className="intelligence"><IntelligenceWorkspace initial={${JSON.stringify(data)}}/></main>);`,
    resolveDir: repo + "/apps/site",
    loader: "tsx",
  },
  absWorkingDir: repo + "/apps/site",
  bundle: true,
  write: false,
  platform: "browser",
  jsx: "automatic",
  format: "iife",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "link",
      setup(b: { onResolve: Function; onLoad: Function }) {
        b.onResolve({ filter: /^next\/link$/ }, () => ({
          path: "link",
          namespace: "test",
        }));
        b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents:
            "import React from 'react';export default function Link(p){return React.createElement('a',p)}",
          loader: "jsx",
          resolveDir: repo + "/apps/site",
        }));
      },
    },
  ],
});
const css = readFileSync(
  repo + "/apps/site/src/app/team/sales/intelligence/intelligence.css",
  "utf8",
);
const server = createServer(async (req, res) => {
  if (req.url === "/bundle.js") {
    res.setHeader("Content-Type", "application/javascript");
    return res.end(bundle.outputFiles[0].text);
  }
  if (req.url?.startsWith("/api/team/lead-intelligence")) {
    if (req.method === "POST") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      saved = JSON.parse(raw);
      assert(req.headers["idempotency-key"]);
    }
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify(req.method === "POST" ? { ok: true } : data));
  }
  res.setHeader("Content-Type", "text/html");
  res.end(
    `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:Arial,sans-serif;background:#f4f6f4}button,input,select,textarea{font:inherit}${css}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`,
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert(address && typeof address !== "string");
const artifacts =
  process.env["INTELLIGENCE_UI_ARTIFACTS"] ||
  repo + "/artifacts/lead-intelligence";
mkdirSync(artifacts, { recursive: true });
try {
  for (const [name, engine] of [
    ["chromium", chromium],
    ["webkit", webkit],
  ] as const) {
    const browser = await engine.launch();
    try {
      for (const width of [1440, 375, 320]) {
        const page = await browser.newPage({
          viewport: { width, height: 950 },
        });
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await page.goto(`http://127.0.0.1:${address.port}`);
        await expect(
          page.getByRole("heading", { name: "Lead Intelligence", exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Open original post", exact: true }),
        ).toHaveAttribute("href", opportunity.post_url);
        await expect(page.getByText("Today: $0.58 / $1.50", {exact:false})).toBeVisible();
        await expect(
          page.getByText("Buying intent", { exact: true }),
        ).toBeVisible();
        await page
          .getByLabel("Suggested comment", { exact: true })
          .fill("Is it upstairs or downstairs?");
        await page
          .getByRole("button", { name: "Save review", exact: true })
          .click();
        await expect(page.getByRole("status").first()).toContainText("Saved");
        assert.equal(saved?.["draft"], "Is it upstairs or downstairs?");
        await page.screenshot({
          path: `${artifacts}/${name}-${width}-queue.png`,
          fullPage: true,
        });
        await page.getByRole("button", { name: "Settings & activity" }).click();
        await expect(
          page.getByLabel("Minimum opportunity priority"),
        ).toHaveValue("70");
        await expect(
          page.getByLabel("Optional daily alert limit", { exact: false }),
        ).toHaveValue("");
        await expect(
          page.getByText("Alerts run 24/7", { exact: false }),
        ).toBeVisible();
        await page.screenshot({
          path: `${artifacts}/${name}-${width}-settings.png`,
          fullPage: true,
        });
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          "No horizontal overflow",
        );
        assert.deepEqual(errors, []);
        await page.close();
        console.log(
          `PASS ${name} ${width}: source link, edit/save, 70 threshold, no daily alert cap, daily spending limit, layout`,
        );
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise<void>((resolve, reject) =>
    server.close((e) => (e ? reject(e) : resolve())),
  );
}
