import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect as baseExpect } from "@playwright/test";
const expect = baseExpect.configure({ timeout: 15000 });

// Real Next route, SSR and client navigation. Only synthetic loopback services.
// The disposable Site excludes every .env file and cannot fetch external hosts.
const repo = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/u, "");
const siteRequire = createRequire(`${repo}/apps/site/package.json`);
const artifact = join(repo, "artifacts/calls-workspace");
const fixture = await mkdtemp(join(tmpdir(), "stonegate-calls-"));
const fixtureSite = join(fixture, "apps/site");

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const member = {
  id: id(1),
  name: "Fixture Office",
  email: "fixture@example.invalid",
  roleSlug: "owner",
  passwordSet: true,
  permissions: ["*"],
};

const lead = (n: number, name: string) => ({
  id: id(n),
  taskId: id(n + 100),
  companyId: id(n + 200),
  contactId: id(n + 300),
  business: name,
  contactName: "Casey Morgan",
  phone: "+14045550123",
  reason:
    "VA spoke to Casey. They requested a call about regular property cleanouts.",
  kind: "handoff",
  state: "open",
  reviewReason: null,
  vaName: "Alex",
  campaign: "Property managers",
  attempts: 0,
  version: 1,
  dueAt: new Date().toISOString(),
  assigneeId: member.id,
  blocked: false,
});
let items = [
  lead(10, "Oakridge Property Management"),
  lead(11, "Cedar Creek Rentals"),
];
let session: any = null,
  operation: any = null,
  current: any = null;
const steps: any[] = [],
  apiCalls: any[] = [],
  unexpected: string[] = [];
const api = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1"),
    path = url.pathname,
    method = req.method ?? "GET";
  let raw = "";
  for await (const chunk of req) raw += String(chunk);
  const body = raw ? JSON.parse(raw) : null;
  apiCalls.push({ method, path, body, version: req.headers["if-match"] });
  const send = (data: unknown, status = 200) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  };
  if (path === "/api/public/team/session")
    return send({
      ok: true,
      sessionId: "fixture",
      authMethod: "team_session",
      teamMember: member,
    });
  if (path === "/api/admin/outbound/calls")
    return send({
      ok: true,
      items,
      session,
      current,
      operation,
      nextEligible: items.find((i) => i.id !== current?.id) ?? null,
      nextOffset: null,
      counts: { due: items.length, scheduled: 0, review: 0 },
      nextSteps: steps,
      history: [],
      members: [member],
      health: { error: null, review: 0 },
      features: { intake: true, phone: true, browser: true },
      suggestedCallbackAt: "2026-11-02T14:00:00Z",
    });
  if (path === "/api/admin/call-sessions") {
    assert.equal(
      req.headers["if-match"],
      undefined,
      "Start session must omit the optional version header",
    );
    session = {
      id: id(50),
      mode: body.mode,
      state: "ready",
      version: 1,
      current_operation_id: null,
      current_handoff_id: null,
      agent_joined_at: new Date().toISOString(),
      draft_notes: "",
      draft_version: 1,
      skipped_ids: [],
      last_error: null,
    };
    return send({ ok: true, data: session });
  }
  if (path.endsWith("/actions")) {
    if (String(session.version) !== req.headers["if-match"])
      return send({ message: "Session changed" }, 409);
    session.version++;
    if (body.action === "next") {
      current = items.find((i) => i.id === body.handoffId) ?? items[0];
      operation = {
        id: id(400 + apiCalls.length),
        state: "active",
        terminalOutcome: null,
        callSid: "CA" + "1".repeat(32),
      };
      Object.assign(session, {
        state: "calling",
        current_operation_id: operation.id,
        current_handoff_id: current.id,
      });
    }
    if (body.action === "hangup") {
      operation.state = "succeeded";
      operation.terminalOutcome = "connected";
      session.state = "wrapup";
    }
    if (body.action === "skip") session.skipped_ids.push(body.handoffId);
    if (body.action === "pause") session.state = "paused";
    if (body.action === "end") session = null;
    return send({ ok: true, data: {} });
  }
  if (path.endsWith("/draft")) {
    session.draft_notes = body.notes;
    session.draft_version++;
    return send({ ok: true, data: { version: session.draft_version } });
  }
  if (path.endsWith("/outcome")) {
    if (body.nextStep === "quote")
      steps.push({
        id: id(80),
        title: "Prepare quote — " + current.business,
        notes: body.notes,
        companyId: current.companyId,
        version: new Date().toISOString(),
      });
    items = items.filter((i) => i.id !== current.id);
    operation = null;
    current = null;
    Object.assign(session, {
      state: "ready",
      current_operation_id: null,
      current_handoff_id: null,
      draft_notes: "",
      draft_version: session.draft_version + 1,
      version: session.version + 1,
    });
    return send({ ok: true, data: { saved: true } });
  }
  if (path === "/api/admin/outbound/calls/manage")
    return send({ ok: true, data: {} });
  if (path === "/api/admin/partner-management/v1/request-inbox")
    return send({
      ok: true,
      items: [],
      page: { hasMore: false },
      counts: { total: 0 },
    });
  if (path === "/api/admin/crm/tasks") return send({ tasks: [] });
  if (path === "/api/admin/contacts") return send({ contacts: [] });
  if (path === "/api/admin/team/directory") return send({ members: [member] });
  if (path === "/api/appointments") return send({ appointments: [] });
  if (path === "/api/quotes") return send({ quotes: [] });
  if (path.includes("/calendar")) return send({ events: [] });
  if (path.includes("queue-health")) return send({ ok: true });
  unexpected.push(method + " " + path);
  return send({ message: "Unexpected fixture request" }, 501);
});
let next: ChildProcess | undefined;
let nextLog = "";
const pageErrors: string[] = [];
const consoleErrors: string[] = [];
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await mkdir(artifact, { recursive: true });
  await mkdir(join(fixture, "apps"), { recursive: true });
  await cp(`${repo}/apps/site`, fixtureSite, {
    recursive: true,
    filter: (path) =>
      !["node_modules", ".next", ".contentlayer"].includes(basename(path)) &&
      !basename(path).startsWith(".env"),
  });
  await symlink(`${repo}/packages`, join(fixture, "packages"), "dir");
  await symlink(`${repo}/node_modules`, join(fixture, "node_modules"), "dir");
  await symlink(
    `${repo}/apps/site/node_modules`,
    join(fixtureSite, "node_modules"),
    "dir",
  );
  await cp(`${repo}/package.json`, join(fixture, "package.json"));
  const guard = join(fixture, "local-network-only.cjs");
  await writeFile(
    guard,
    `const actualFetch=globalThis.fetch;globalThis.fetch=(input,init)=>{const url=new URL(typeof input==='string'?input:input.url??String(input));if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new Error('Smoke test blocked external fetch: '+url.origin);return actualFetch(input,init);};`,
  );
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const apiAddress = api.address();
  if (!apiAddress || typeof apiAddress === "string")
    throw Error("No mock API port");
  const base = `http://127.0.0.1:${apiAddress.port}`;
  const portServer = createServer();
  await new Promise<void>((resolve) =>
    portServer.listen(0, "127.0.0.1", resolve),
  );
  const siteAddress = portServer.address();
  if (!siteAddress || typeof siteAddress === "string")
    throw Error("No site port");
  const sitePort = siteAddress.port;
  await new Promise<void>((resolve) => portServer.close(() => resolve()));
  const siteBase = `http://127.0.0.1:${sitePort}`;
  next = spawn(
    process.execPath,
    [
      siteRequire.resolve("next/dist/bin/next"),
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(sitePort),
    ],
    {
      cwd: fixtureSite,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        NODE_ENV: "development",
        API_BASE_URL: base,
        NEXT_PUBLIC_API_BASE_URL: base,
        ADMIN_API_KEY: "fixture-only",
        SITE_URL: siteBase,
        NEXT_PUBLIC_SITE_URL: siteBase,

        NEXT_TELEMETRY_DISABLED: "1",
        CONTENTLAYER_TELEMETRY_DISABLED: "1",
        NODE_OPTIONS: `--require ${guard}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  next.stdout?.on("data", (chunk) => {
    nextLog += String(chunk);
  });
  next.stderr?.on("data", (chunk) => {
    nextLog += String(chunk);
  });
  for (let tries = 0; tries < 180; tries++) {
    if (next.exitCode !== null)
      throw Error(`Next stopped: ${nextLog.slice(-5000)}`);
    if (nextLog.includes("Ready in")) break;
    if (tries === 179)
      throw Error(`Next startup timed out: ${nextLog.slice(-5000)}`);
    await delay(500);
  }
  console.log("Disposable Next server ready; loading real Calls pages.");
  browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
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
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return ["127.0.0.1", "localhost"].includes(url.hostname)
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.goto(`${siteBase}/team/sales/outbound`, {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  await expect(
    page.getByRole("heading", {
      name: "Oakridge Property Management",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Start calling", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Call Oakridge Property Management",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "End customer call", exact: true }),
  ).toBeVisible();
  const note = page.getByRole("textbox", { name: "Your notes", exact: true });
  await note.fill("Quote requested for three properties.");
  await page.reload();
  await expect(note).toHaveValue("Quote requested for three properties.");
  assert.equal(
    apiCalls.filter((c) => c.body?.action === "next").length,
    1,
    "Refresh must not redial",
  );
  await page
    .getByRole("button", { name: "End customer call", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Interested", exact: true }),
  ).toBeVisible();
  assert.equal(
    apiCalls.filter((c) => c.body?.action === "next").length,
    1,
    "Hangup must not auto-advance",
  );
  await page.screenshot({
    path: join(artifact, "desktop-call-outcome.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Interested", exact: true }).click();
  await page
    .getByRole("button", { name: "Save & call next", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Cedar Creek Rentals", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "End customer call", exact: true }),
  ).toBeVisible();
  assert.equal(steps.length, 1);
  assert.equal(apiCalls.filter((c) => c.path.endsWith("/outcome")).length, 1);
  const outcomeIndex = apiCalls.findIndex((c) => c.path.endsWith("/outcome"));
  assert.ok(
    apiCalls.slice(outcomeIndex + 1).some((c) => c.body?.action === "next"),
    "Outcome must save before next dial",
  );
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${siteBase}/mobile?screen=calls`, { timeout: 90000 });
    await expect(
      page.getByRole("heading", { name: "Cedar Creek Rentals", exact: true }),
    ).toBeVisible();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `No overflow at ${width}`,
    );
    await expect(
      page.getByRole("link", { name: "Calls", exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: join(artifact, `mobile-calls-${width}.png`),
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 750 });
  await page
    .getByRole("button", { name: "End customer call", exact: true })
    .click();
  await page.getByRole("button", { name: "No answer", exact: true }).click();
  await expect(page.getByLabel("Next call · Eastern time")).toBeVisible();
  await page.getByRole("button", { name: "Save & pause", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Calls view", exact: true })
    .selectOption("next_steps");
  await expect(
    page.getByRole("heading", { name: /Prepare quote/ }),
  ).toBeVisible();
  await page.screenshot({
    path: join(artifact, "mobile-next-steps.png"),
    fullPage: true,
  });
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(unexpected, []);
  console.log(
    JSON.stringify({
      ok: true,
      viewports: [320, 390, 768, 1440],
      requests: apiCalls.length,
      externalWrites: 0,
      artifacts: artifact,
    }),
  );
} catch (error) {
  const failed = browser?.contexts()[0]?.pages()[0];
  if (failed && !failed.isClosed()) {
    await failed
      .screenshot({ path: join(artifact, "failure.png") })
      .catch(() => undefined);
    await writeFile(
      join(artifact, "failure.html"),
      await failed.content(),
    ).catch(() => undefined);
  }
  console.error("Browser errors:", pageErrors);
  console.error(nextLog.slice(-12000));
  throw error;
} finally {
  await writeFile(join(artifact, "next.log"), nextLog).catch(() => undefined);
  await writeFile(
    join(artifact, "mock-api-requests.json"),
    JSON.stringify({ apiCalls, unexpected }, null, 2),
  ).catch(() => undefined);
  await writeFile(
    join(artifact, "browser-errors.json"),
    JSON.stringify({ pageErrors, consoleErrors }, null, 2),
  ).catch(() => undefined);
  await browser?.close();
  if (next && next.exitCode === null) {
    next.kill("SIGTERM");
    await Promise.race([
      new Promise<void>((resolve) => next!.once("exit", () => resolve())),
      delay(3000),
    ]);
    if (next.exitCode === null) next.kill("SIGKILL");
  }

  api.closeAllConnections();
  await new Promise<void>((resolve) => api.close(() => resolve()));
  await rm(fixture, { recursive: true, force: true });
}
