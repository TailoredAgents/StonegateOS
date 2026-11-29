import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium, webkit, expect } from "@playwright/test";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(`${root}package.json`);
const siteRequire = createRequire(`${root}apps/site/package.json`);
const { build } = createRequire(require.resolve("tsx"))("esbuild");
const ownerId = "11111111-1111-4111-8111-111111111111";
const originalVersion = "2026-11-26T12:00:00.000Z";
const version = "2026-11-28T12:00:00.000Z";

void test("mobile owner confirms selected payments and retries the same request after a lost response", async () => {
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
    import {MobileReceivedPayments} from './src/app/mobile/MobileReceivedPayments';
    createRoot(document.getElementById('root')).render(<main className="min-h-screen bg-slate-950 p-4 text-white"><MobileReceivedPayments ownerId="${ownerId}"/></main>);`;
  const bundle = await build({
    stdin: { contents: entry, resolveDir: `${root}apps/site`, loader: "tsx" },
    jsx: "automatic",
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "test-router",
        setup(builder: { onResolve: Function; onLoad: Function }) {
          builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: "navigation",
            namespace: "test",
          }));
          builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
            contents:
              "export const useRouter=()=>({refresh:()=>window.dispatchEvent(new Event('test-refresh'))});",
            loader: "js",
          }));
        },
      },
    ],
  });
  const source = await readFile(
    `${root}apps/site/src/app/mobile/MobileReceivedPayments.tsx`,
    "utf8",
  );
  const css = (
    await siteRequire("postcss")([
      siteRequire("tailwindcss")({
        ...siteRequire(`${root}apps/site/tailwind.config.ts`).default,
        content: [{ raw: source + entry, extension: "tsx" }],
      }),
    ]).process("@tailwind base; @tailwind components; @tailwind utilities;", {
      from: undefined,
    })
  ).css;

  for (const engine of [chromium, webkit]) {
    const alice = {
      id: randomUUID(),
      name: "Alice Test",
      startAt: originalVersion,
      version: originalVersion,
      balanceCents: 34000,
      blocked: false,
    };
    const bob = {
      ...alice,
      id: randomUUID(),
      name: "Bob Test",
      balanceCents: 410000,
    };
    const held = {
      ...alice,
      id: randomUUID(),
      name: "Review Test",
      blocked: true,
    };
    const attempts: Array<{
      id: string;
      key: string;
      body: Record<string, unknown>;
    }> = [];
    const saved = new Map<string, unknown>();
    const server = createServer(async (req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.startsWith("/api/mobile/payments/received")) {
        res.end(
          JSON.stringify(
            req.url.includes("?")
              ? { records: [bob, held], nextAfter: null }
              : { records: [alice], nextAfter: alice.id },
          ),
        );
      } else if (req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as Record<string, unknown>;
        const id = req.url!.split("/")[4]!;
        const job = id === alice.id ? alice : bob;
        const key = String(req.headers["idempotency-key"]);
        attempts.push({ id, key, body });
        const existed = saved.has(key);
        if (!existed) {
          const paymentId = randomUUID();
          saved.set(key, {
            ok: true,
            data: {
              appointmentId: id,
              paymentId,
              clientRequestId: body.clientRequestId,
              tenderType: "unspecified",
              jobAmountCents: job.balanceCents,
              tipCents: 0,
              totalAmountCents: job.balanceCents,
              status: "completed",
              version,
              paymentSummary: {
                status: "paid",
                jobTotalCents: job.balanceCents,
                paidTowardJobCents: job.balanceCents,
                tipCents: 0,
                refundedCents: 0,
                balanceCents: 0,
                activeAttemptId: null,
                latestReceiptUrl: null,
              },
            },
            receipt: {
              operationId: randomUUID(),
              correlationId: randomUUID(),
              auditEventId: randomUUID(),
              actorId: ownerId,
              committedAt: version,
              entityType: "payment",
              entityId: paymentId,
              version,
            },
          });
        }
        if (id === bob.id && !existed) {
          res.statusCode = 503;
          res.end(
            JSON.stringify({
              message: "Receipt could not be verified. Retry the same request.",
            }),
          );
        } else res.end(JSON.stringify(saved.get(key)));
      } else if (req.url === "/client.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(bundle.outputFiles[0].contents);
      } else {
        res.setHeader("Content-Type", "text/html");
        res.end(
          `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Received payments</title><style>${css}</style></head><body><div id="root"></div><script src="/client.js"></script></body></html>`,
        );
      }
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    assert(address && typeof address !== "string");
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 320, height: 850 },
      });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${address.port}`);
      await page
        .getByRole("button", { name: "Mark payments received", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Select all eligible (2)" })
        .click();
      await expect(
        page.getByRole("checkbox", { name: /Review Test/ }),
      ).toBeDisabled();
      await expect(
        page.getByRole("button", {
          name: "Mark 2 payments received",
          exact: true,
        }),
      ).toBeDisabled();
      const acknowledgement = page.getByRole("checkbox", {
        name: /I confirm payment was already received/,
      });
      await expect(acknowledgement).toHaveAccessibleName(
        /2 jobs, totaling \$4,440.00/,
      );
      await acknowledgement.check();
      await page
        .getByRole("button", { name: "Mark 2 payments received", exact: true })
        .click();
      await expect(page.getByRole("status")).toHaveText(
        "1 payment confirmed. 1 need attention below.",
      );
      await expect(
        page.getByRole("checkbox", { name: /Alice Test/ }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("checkbox", { name: /Bob Test/ }),
      ).toBeChecked();
      await expect(page.getByRole("alert")).toContainText(
        "Receipt could not be verified",
      );
      await acknowledgement.check();
      await page
        .getByRole("button", { name: "Mark 1 payment received", exact: true })
        .click();
      await expect(page.getByRole("status")).toHaveText("1 payment confirmed.");
      assert.equal(saved.size, 2);
      assert.equal(attempts.length, 3);
      assert.deepEqual(
        attempts[1],
        attempts[2],
        "Uncertain retries must preserve key and exact payload",
      );
      assert.equal(attempts[0]!.body.acknowledgeReceived, true);
      assert.equal(attempts[0]!.body.tenderType, "unspecified");
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        true,
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }
});
