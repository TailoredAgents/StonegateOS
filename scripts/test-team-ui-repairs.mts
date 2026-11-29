import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium, webkit, expect } from "@playwright/test";
import tailwindConfig from "../apps/site/tailwind.config";

// UI-only regression: actual components/CSS, synthetic form data, no backend.
const repo = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const siteRequire = createRequire(`${repo}/apps/site/package.json`);
const { build } = createRequire(require.resolve("tsx"))("esbuild");
const css = (
  await siteRequire("postcss")([
    siteRequire("tailwindcss")({
      ...tailwindConfig,
      content: [`${repo}/apps/site/src/**/*.{ts,tsx}`],
    }),
  ]).process(readFileSync(`${repo}/apps/site/src/app/globals.css`, "utf8"), {
    from: `${repo}/apps/site/src/app/globals.css`,
  })
).css;
const bundle = await build({
  plugins: [
    {
      name: "test-router",
      setup(build: any) {
        build.onResolve({ filter: /^next\/navigation$/ }, () => ({
          path: "router",
          namespace: "test-router",
        }));
        build.onLoad({ filter: /.*/, namespace: "test-router" }, () => ({
          contents: "export const useRouter=()=>({push:()=>{},refresh:()=>{}})",
          loader: "js",
        }));
      },
    },
  ],
  stdin: {
    contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {AccessWorkspace,AccessPanel} from './src/app/team/components/AccessWorkspaceClient';
    import {PolicyCenterWorkspace,PolicyCard} from './src/app/team/components/PolicyCenterWorkspaceClient';
    import {ContactsAddContactClient} from './src/app/team/components/ContactsAddContactClient';
    const params=new URLSearchParams(location.search),readonly=params.has('readonly');
    const view=params.get('view')||'access';
    document.body.className='team-app-canvas team-theme-'+(params.get('theme')||'light');
    const policy=id=><PolicyCard key={id} id={id} canWrite={!readonly} updatedAtLabel='Today' editorLabel='Test member' revisionKey='one'>
      <form onSubmit={e=>e.preventDefault()}><label>Test value<input name='value' defaultValue={id} /></label><button>Save</button></form>
    </PolicyCard>;
    createRoot(document.getElementById('root')).render(<main style={{padding:16}}><h1>Team UI verification</h1>{view==='access'?<AccessWorkspace>
      {['members','roles','routing','sessions'].map(id=><AccessPanel key={id} id={id}><form action={'/test/'+id}><label>{id} value<input name='value' defaultValue={id}/></label><button>Save {id}</button></form></AccessPanel>)}
    </AccessWorkspace>:view==='policy'?<PolicyCenterWorkspace canWrite={!readonly}>{policy('business_hours')}{policy('quiet_hours')}</PolicyCenterWorkspace>:<ContactsAddContactClient teamMembers={[{id:'test-member',name:'Test member'}]}/>}</main>);
  `,
    resolveDir: `${repo}/apps/site`,
    loader: "tsx",
  },
  absWorkingDir: `${repo}/apps/site`,
  tsconfig: `${repo}/apps/site/tsconfig.json`,
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "error",
});
const server = createServer((req, res) => {
  if (req.url === "/bundle.js") {
    res.setHeader("Content-Type", "application/javascript");
    res.end(bundle.outputFiles[0].text);
    return;
  }
  res.setHeader("Content-Type", "text/html");
  res.end(
    `<!doctype html><html lang="en"><head><title>Team UI verification</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`,
  );
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = `http://127.0.0.1:${address.port}`;
let checks = 0;
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      await page.addInitScript("window.__name=t=>t");
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin
          ? route.continue()
          : route.abort(),
      );
      for (const theme of ["light", "dark"]) {
        for (const width of [320, 375, 390, 768, 1024, 1440]) {
          await page.setViewportSize({ width, height: 700 });
          await page.goto(`${origin}/?view=access&theme=${theme}`);
          await expect(page.getByRole("tabpanel")).toHaveCount(1);
          await page.getByLabel("members value").fill("Unfinished member edit");
          await page.getByRole("tab", { name: /Members/ }).focus();
          await page.keyboard.press("ArrowRight");
          await expect(
            page.getByRole("tab", { name: "Roles", exact: true }),
          ).toBeFocused();
          await expect(page.getByLabel("roles value")).toBeVisible();
          await page.getByRole("tab", { name: /Members/ }).click();
          await expect(page.getByLabel("members value")).toHaveValue(
            "Unfinished member edit",
          );
          await expect(
            page.getByRole("tab", { name: /Members/ }),
          ).toContainText("unsaved");
          await page.goto(`${origin}/?view=access&theme=${theme}#sessions`);
          await expect(
            page.getByRole("tab", { name: "Sessions", exact: true }),
          ).toHaveAttribute("aria-selected", "true");
          await expect(page.getByRole("tabpanel")).toHaveCount(1);
          await page.goto(`${origin}/?view=policy&theme=${theme}#quiet_hours`);
          const quiet = page.locator('[data-policy-card="quiet_hours"]');
          await expect(quiet.getByLabel("Test value")).toBeVisible();
          await quiet.getByLabel("Test value").fill("Keep this policy edit");
          await quiet
            .getByRole("button", { name: /Quiet hours.*Close/ })
            .click();
          await expect(quiet).toContainText("Unsaved changes");
          await page
            .getByRole("button", { name: "Business", exact: true })
            .click();
          await expect(quiet).toBeHidden();
          await page
            .getByRole("button", { name: "Messaging", exact: true })
            .click();
          await quiet
            .getByRole("button", { name: /Quiet hours.*Open/ })
            .click();
          await expect(quiet.getByLabel("Test value")).toHaveValue(
            "Keep this policy edit",
          );
          await quiet
            .getByRole("button", { name: "Revert unsaved changes" })
            .click();
          await expect(quiet.getByLabel("Test value")).toHaveValue(
            "quiet_hours",
          );
          await page.getByLabel("Search policies").fill("does-not-exist");
          await expect(
            page.getByRole("heading", { name: /No policies.*match/ }),
          ).toBeVisible();
          await page.getByRole("button", { name: "Reset filters" }).click();
          await expect(quiet).toBeVisible();
          await page.goto(
            `${origin}/?view=policy&readonly&theme=${theme}#quiet_hours`,
          );
          await expect(quiet.getByLabel("Test value")).toBeDisabled();
          await page.goto(`${origin}/?view=contact&theme=${theme}`);
          const opener = page.getByRole("button", {
            name: "Add contact",
            exact: true,
          });
          await opener.click();
          const dialog = page.getByRole("dialog", { name: "New contact" });
          await expect(dialog).toBeVisible();
          await expect(
            dialog.getByRole("heading", { name: "New contact" }),
          ).toBeFocused();
          for (let n = 0; n < 20; n++) {
            await page.keyboard.press(n % 3 === 0 ? "Shift+Tab" : "Tab");
            assert.equal(
              await page.evaluate(
                () =>
                  document.activeElement === document.body ||
                  document.activeElement?.closest("dialog") !== null,
              ),
              true,
            );
          }
          assert.equal(
            await dialog
              .locator("form")
              .evaluate((form: HTMLFormElement) => form.checkValidity()),
            false,
          );
          await dialog.getByLabel("First name", { exact: true }).fill("Casey");
          await dialog
            .getByLabel("Last name", { exact: true })
            .fill("Customer");
          await page.addScriptTag({
            path: require.resolve("axe-core/axe.min.js"),
          });
          const violations = await page.evaluate(async () =>
            (
              await (window as any).axe.run(document, {
                runOnly: {
                  type: "tag",
                  values: ["wcag2a", "wcag2aa", "wcag21aa"],
                },
              })
            ).violations.filter((v: any) =>
              ["serious", "critical"].includes(v.impact),
            ),
          );
          assert.deepEqual(
            violations.map((v: any) => ({
              id: v.id,
              nodes: v.nodes.map((n: any) => n.html),
            })),
            [],
            `${engine.name()} ${theme} ${width}: accessible contact dialog`,
          );
          assert.equal(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth + 1,
            ),
            true,
          );
          await page.keyboard.press("Escape");
          await expect(dialog).toHaveCount(0);
          await expect(opener).toBeFocused();
          checks++;
        }
      }
    } finally {
      await browser.close();
    }
  }
  console.log(
    JSON.stringify({
      passed: true,
      checks,
      browsers: ["chromium", "webkit"],
      themes: ["light", "dark"],
      widths: [320, 375, 390, 768, 1024, 1440],
    }),
  );
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
