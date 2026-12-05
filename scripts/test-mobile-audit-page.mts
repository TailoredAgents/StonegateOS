import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, webkit, expect } from "@playwright/test";
import { measureMobilePerformance } from "./lib/mobile-performance.mts";

// Real Next route, SSR and client navigation. Only synthetic loopback services.
// The disposable Site excludes every .env file and cannot fetch external hosts.
const repo = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/u, "");
const siteRequire = createRequire(`${repo}/apps/site/package.json`);
const performanceLabel = process.argv
  .find((arg) => arg.startsWith("--performance="))
  ?.split("=")[1];
const performanceAudit = Boolean(performanceLabel);
const versionedQuotes =
  performanceAudit || process.argv.includes("--versioned-quotes");
const artifact = join(
  repo,
  performanceAudit
    ? `artifacts/mobile-performance/${performanceLabel}`
    : versionedQuotes
      ? "artifacts/mobile-audit-quotes-v2"
      : "artifacts/mobile-audit-page",
);
if (performanceAudit) await mkdir(join(repo, "artifacts"), { recursive: true });
const fixture = await mkdtemp(
  join(
    performanceAudit ? join(repo, "artifacts") : tmpdir(),
    "stonegate-mobile-audit-",
  ),
);
const fixtureSite = join(fixture, "apps/site");
const directoryLinkType = process.platform === "win32" ? "junction" : "dir";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const employeeId = id(1),
  contactId = id(2),
  otherContactId = id(3),
  threadId = id(100),
  emailThreadId = id(101),
  otherThreadId = id(102),
  emptyThreadId = id(103),
  errorThreadId = id(104);
const member = {
  id: employeeId,
  name: "Fixture Office",
  email: "fixture@example.invalid",
  roleSlug: "owner",
  passwordSet: true,
  permissions: ["*"],
};
const contact = {
  id: contactId,
  name: "Casey Customer",
  firstName: "Casey",
  lastName: "Customer",
  email: "casey@example.invalid",
  phone: "+12025550123",
  phoneE164: "+12025550123",
  source: null,
  properties: [],
};
const otherContact = {
  ...contact,
  id: otherContactId,
  name: "Taylor Customer",
  firstName: "Taylor",
  email: "taylor@example.invalid",
  phone: "+12025550124",
  phoneE164: "+12025550124",
};
const at = (n: number) => new Date(Date.UTC(2026, 8, 13, 14, n)).toISOString();
function makeThread(n: number, c: typeof contact, channel = "sms") {
  return {
    id: id(n),
    status: n === 102 ? "pending" : "open",
    state: "new",
    channel,
    subject: `${c.name} ${channel}`,
    lastMessageAt: at(120 - n),
    lastMessagePreview: `${c.name} latest ${channel} message`,
    contact: c,
    property: null,
    messageCount: 35,
    failedMessageCount: 0,
  };
}
const threads = [
  makeThread(100, contact),
  makeThread(102, otherContact),
  makeThread(101, contact, "email"),
  makeThread(103, { ...contact, id: id(4), name: "Empty Customer" }),
  makeThread(104, { ...contact, id: id(5), name: "Error Customer" }),
  ...Array.from({ length: 55 }, (_, i) =>
    makeThread(110 + i, {
      ...contact,
      id: id(200 + i),
      name: `Customer ${i + 1}`,
    }),
  ),
];
const apiCalls: Array<{
  method: string;
  path: string;
  query: Record<string, string>;
  startedAt?: number;
  durationMs?: number;
}> = [];
const unexpected: string[] = [];
let failMessages = false;
let failHistory = false;
let stallOptional = false;
let stallAutomation = false;
let handoffDraft = false;
const stalled = new Set<import("node:http").ServerResponse>();
const stalledAutomation = new Set<import("node:http").ServerResponse>();
function messagesFor(thread: (typeof threads)[number]) {
  if (thread.id === emptyThreadId) return [];
  const prefix =
    thread.id === threadId
      ? "Casey SMS"
      : thread.id === emailThreadId
        ? "Casey EMAIL"
        : thread.id === otherThreadId
          ? "Taylor SMS"
          : "Recovered SMS";
  return Array.from({ length: 35 }, (_, i) => ({
    id: id(Number(thread.id.slice(-12)) * 100 + i),
    threadId: thread.id,
    direction: i % 2 === 0 ? "inbound" : "outbound",
    channel: thread.channel,
    subject: thread.channel === "email" ? "Email subject" : null,
    body: `${prefix} message ${i + 1}: Please remove the old furniture from the garage.`,
    mediaUrls: ["fixture-photo-1", "fixture-photo-2"],
    deliveryStatus: i % 2 === 0 ? "received" : "delivered",
    participantName: null,
    createdAt: at(i),
    metadata: null,
  }));
}
const api = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1"),
    path = url.pathname,
    method = req.method ?? "GET";
  let rawBody = "";
  for await (const chunk of req) rawBody += String(chunk);
  const body = rawBody ? JSON.parse(rawBody) : null;
  const call = {
    method,
    path,
    query: Object.fromEntries(url.searchParams),
    startedAt: performance.now(),
    durationMs: 0,
  };
  apiCalls.push(call);
  res.on("finish", () => {
    call.durationMs = performance.now() - call.startedAt;
  });
  if (performanceAudit) await delay(150);
  const send = (data: unknown, status = 200) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  };
  if (method === "GET" && path === "/api/public/team/session")
    return send({
      ok: true,
      sessionId: "fixture-session",
      authMethod: "team_session",
      teamMember: member,
    });
  if (
    method === "GET" &&
    path === "/api/admin/partner-management/v1/request-inbox"
  )
    return send({
      ok: true,
      requests: [],
      counts: {
        needsAttention: 0,
        waitingOnClient: 0,
        handled: 0,
        byKind: {
          service: 0,
          reschedule: 0,
          cancellation: 0,
          change: 0,
          billing: 0,
          address: 0,
        },
        byCompany: {},
      },
      page: { nextCursor: null },
      generatedAt: new Date().toISOString(),
      group: null,
    });
  if (method === "GET" && path === "/api/admin/inbox/threads") {
    let filtered = threads;
    const q = url.searchParams.get("q");
    if (q)
      filtered = filtered.filter((t) =>
        `${t.contact.name} ${t.lastMessagePreview}`
          .toLowerCase()
          .includes(q.toLowerCase()),
      );
    const offset = Number(url.searchParams.get("offset") ?? 0),
      limit = Number(url.searchParams.get("limit") ?? 50),
      rows = filtered.slice(offset, offset + limit);
    return send({
      ok: true,
      threads: rows,
      queueCounts: {
        all: filtered.length,
        needsReply: 2,
        waiting: 1,
        failed: 0,
      },
      snapshot: { signature: `list-${q ?? "all"}-${offset}` },
      pagination: {
        limit,
        offset,
        total: filtered.length,
        nextOffset:
          offset + rows.length < filtered.length ? offset + rows.length : null,
      },
    });
  }
  if (method === "GET" && path === "/api/admin/inbox/timeline") {
    const c = threads.find(
      (t) => t.contact.id === url.searchParams.get("contactId"),
    )?.contact;
    if (!c) return send({ error: "not_found" }, 404);
    return send({
      ok: true,
      contact: c,
      threads: threads.filter((t) => t.contact.id === c.id),
      messages: [],
      snapshot: { signature: `timeline-${c.id}`, messageCount: 35 },
    });
  }
  if (
    method === "GET" &&
    /^\/api\/admin\/inbox\/threads\/[^/]+\/calls$/u.test(path)
  ) {
    return send({
      threadId: path.split("/").at(-2),
      calls: [
        {
          id: id(98001),
          createdAt: at(30),
          direction: "inbound",
          durationSec: 125,
          summary: "Customer asked about furniture removal.",
          transcript:
            "Customer: Please remove a sofa and chair.\nStaff: We can help with that.",
          noteTaskId: null,
        },
      ],
      nextCursor: null,
    });
  }
  if (method === "GET" && /^\/api\/admin\/inbox\/threads\/[^/]+$/u.test(path)) {
    const t = threads.find((t) => path.endsWith(t.id));
    if (!t) return send({ error: "not_found" }, 404);
    if (url.searchParams.has("cursor") && failHistory)
      return send({ error: "stale_message_page" }, 409);
    if (t.id === errorThreadId && failMessages)
      return send({ error: "fixture_unavailable" }, 503);
    const allMessages = messagesFor(t),
      limit = Number(url.searchParams.get("limit") ?? 50),
      history = url.searchParams.has("cursor"),
      messages = history
        ? allMessages.slice(0, Math.max(0, allMessages.length - limit))
        : allMessages.slice(-limit),
      last = allMessages.at(-1);
    return send({
      ok: true,
      thread: t,
      participants: [],
      messages,
      messagePage: {
        version: 1,
        state: messages.length ? "available" : "empty",
        complete: true,
        order: "oldest_to_newest",
        position: history ? "history" : "newest",
        limit,
        returned: messages.length,
        snapshot: last ? { createdAt: last.createdAt, id: last.id } : null,
        hasOlder: !history && allMessages.length > limit,
        hasNewer: history,
        olderCursor:
          !history && allMessages.length > limit ? "fixture_older" : null,
        newerCursor: history ? "fixture_newer" : null,
      },
    });
  }
  if (method === "POST" && /\/inbox\/threads\/[^/]+\/suggest$/u.test(path)) {
    if (handoffDraft && body?.auto !== true)
      return send({
        ok: true,
        created: true,
        threadId: emailThreadId,
        channel: "email",
        draft: { body: "Prepared email handoff.", subject: "Email handoff" },
      });
    return send({ ok: true, created: false });
  }
  if (
    method === "GET" &&
    /^\/api\/admin\/contacts\/[^/]+\/sales-agent-next-action$/u.test(path)
  ) {
    if (stallAutomation) {
      stalledAutomation.add(res);
      res.once("close", () => stalledAutomation.delete(res));
      return;
    }
    const dnc = path.includes(otherContactId);
    return send({
      ok: true,
      nextAction: { channel: "sms", actionType: dnc ? "do_not_contact" : null },
      autopilot: { mode: "off", channelMode: "off", channel: "sms" },
      executionState: {
        code: dnc ? "blocked" : "off",
        label: dnc ? "Do not contact" : "Off mode",
      },
      liveContext: {
        automation: [
          { channel: "sms", dnc, paused: false, humanTakeover: false },
        ],
      },
    });
  }
  if (
    method === "GET" &&
    [
      "/api/admin/contacts",
      "/api/appointments",
      "/api/quotes",
      "/api/admin/team/directory",
      "/api/admin/crm/tasks",
      "/api/admin/messaging/providers",
    ].includes(path)
  ) {
    if (stallOptional) {
      stalled.add(res);
      res.once("close", () => stalled.delete(res));
      return;
    }
    if (path === "/api/admin/contacts") {
      const c =
        threads.find((t) => t.contact.id === url.searchParams.get("contactId"))
          ?.contact ??
        (url.searchParams
          .get("contactId")
          ?.startsWith("00000000-0000-4000-8000-0000000009")
          ? {
              ...contact,
              id: url.searchParams.get("contactId"),
              name: "Person 2",
              properties: [
                {
                  id: id(910),
                  addressLine1: "123 Test Road",
                  city: "Atlanta",
                  state: "GA",
                  postalCode: "30318",
                },
              ],
            }
          : contact);
      if (url.searchParams.has("contactId")) return send({ contacts: [c] });
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const customers = Array.from({ length: 30 }, (_, i) => ({
        ...contact,
        id: id(900 + i),
        name: i === 0 ? "Unknown Contact" : `Person ${i + 1}`,
        properties: [
          {
            id: id(800 + i),
            addressLine1: "123 Fixture Street",
            city: "Woodstock",
            state: "GA",
            postalCode: "30188",
          },
        ],
      }));
      return send({
        contacts: customers.slice(offset, offset + 25),
        pagination: { total: 30, nextOffset: offset === 0 ? 25 : null },
      });
    }
    if (path === "/api/appointments") return send({ appointments: [] });
    if (path === "/api/quotes") return send({ quotes: [], nextCursor: null });
    if (path === "/api/admin/team/directory")
      return send({ members: [member] });
    if (path === "/api/admin/crm/tasks") return send({ tasks: [] });
    return send({ providers: [] });
  }
  if (path === "/api/admin/calendar/feed") {
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    return send({
      ok: true,
      appointments: performanceAudit
        ? Array.from({ length: 12 }, (_, i) => ({
            id: `db:${id(600 + i)}`,
            appointmentId: id(600 + i),
            title: `Job Customer ${i + 1}`,
            contactId,
            contactName: `Job Customer ${i + 1}`,
            source: "db",
            start: `${day}T${String(13 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}:00.000Z`,
            end: `${day}T${String(14 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}:00.000Z`,
            appointmentType: "job",
            address: "123 Fixture Street, Atlanta, GA",
            status: "confirmed",
            version: at(1),
            serviceCategoryLabel: "Junk removal",
            bookingDetails: { serviceType: "junk_removal" },
            quotedScopeText: "Remove the labeled furniture from the garage.",
            quotedTotalCents: 35000,
            finalTotalCents: null,
            mediaSummary: {
              readyCount: 0,
              pendingCount: 0,
              coverMediaId: null,
              needsScope: false,
            },
            paymentSummary: {
              jobTotalCents: 35000,
              paidTowardJobCents: 0,
              tipCents: 0,
              refundedCents: 0,
              balanceCents: 35000,
              status: "unpaid",
              activeAttemptId: null,
              latestReceiptUrl: null,
            },
            crewMembers: [],
            notes: [],
          }))
        : [],
      externalEvents: [],
    });
  }
  if (performanceAudit && /^\/api\/appointments\/[^/]+\/media$/u.test(path))
    return send({ items: [] });
  if (performanceAudit && path === "/api/admin/outbound/calls")
    return send({
      ok: true,
      items: [],
      nextEligible: null,
      nextOffset: null,
      session: null,
      current: null,
      operation: null,
      counts: { due: 0, scheduled: 0, review: 0 },
      nextSteps: [],
      history: [],
      members: [member],
      health: { error: null, lastScanAt: at(1), review: 0 },
      features: { intake: true, phone: true, browser: true },
      suggestedCallbackAt: at(1),
    });
  if (performanceAudit && path === "/api/admin/expenses/capabilities")
    return send({
      capabilities: {
        manualEntry: true,
        receiptCapture: false,
        reimbursement: true,
        dailyAdSpend: false,
        overview: false,
        exactDuplicateReview: false,
        fixedCosts: false,
        dumpTickets: false,
      },
    });
  if (performanceAudit && path === "/api/admin/expenses/categories")
    return send({
      categories: [{ id: id(970), key: "fuel", name: "Fuel", active: true }],
    });
  if (
    path === "/api/mobile/offline-media-queue-health" ||
    path === "/api/admin/expenses/queue-health"
  )
    return send({ ok: true });
  if (path.includes("/inbox/messages/") && path.includes("/media/")) {
    res.setHeader("Content-Type", "image/svg+xml");
    return res.end(
      method === "HEAD"
        ? ""
        : '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="blue"/></svg>',
    );
  }
  if (path === "/api/revenue/summary") return send({ ok: true, windows: {} });
  if (path === "/api/admin/commissions/summary") return send({ ok: true });
  if (path === "/api/admin/commissions/payout-runs")
    return send({ ok: true, runs: [] });
  if (path === "/api/admin/system/health")
    return send({
      ok: true,
      blockers: [],
      warnings: [
        {
          id: "warning-one",
          title: "Connection needs review",
          detail: "Fixture connection",
        },
      ],
      providers: [
        { provider: "fixture", status: "unknown", lastFailureDetail: null },
      ],
    });
  if (path === "/api/admin/roles")
    return send({ roles: [{ id: id(88), name: "Owner", slug: "owner" }] });
  if (path === "/api/admin/team/members")
    return send({
      members: [
        {
          ...member,
          active: true,
          phone: null,
          role: { id: id(88), name: "Owner", slug: "owner" },
          updatedAt: at(1),
        },
      ],
    });
  if (path === "/api/admin/partner-management/v1/companies")
    return send({
      items: [
        {
          id: id(888),
          name: "Fixture Company With A Long Name",
          revision: 1,
          relationshipActive: false,
          archivedAt: null,
          ownerId: null,
          lastActivityAt: null,
          followUp: false,
          contacts: [
            {
              id: contactId,
              name: contact.name,
              phone: contact.phone,
              email: "a-very-long-address-to-test-wrapping@example.invalid",
              primary: true,
              general: false,
              updatedAt: at(1),
            },
          ],
          portalAccepted: false,
          portalSetupStarted: false,
          portalEnabled: false,
          portalSetupStatus: "none",
          portalLifecycle: "none",
          invitationPending: false,
        },
      ],
      page: { offset: 0, nextOffset: null },
      owners: [],
      outbound: [],
      threads: [],
      notes: [
        {
          id: id(777),
          body:
            "[import:fixture]\nContact ID: " + "long-import-data".repeat(40),
          createdAt: at(1),
          author: null,
        },
      ],
    });
  unexpected.push(`${method} ${path}`);
  return send({ error: "Unexpected fixture request" }, 501);
});
let next: ChildProcess | undefined;
let nextLog = "";
const pageErrors: string[] = [];
const consoleErrors: string[] = [];
const documentCancellations: string[] = [];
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
  await symlink(
    `${repo}/packages`,
    join(fixture, "packages"),
    directoryLinkType,
  );
  await symlink(
    `${repo}/node_modules`,
    join(fixture, "node_modules"),
    directoryLinkType,
  );
  await symlink(
    `${repo}/apps/site/node_modules`,
    join(fixtureSite, "node_modules"),
    directoryLinkType,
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
  const siteEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    NODE_ENV: performanceAudit ? "production" : "development",
    STAFF_DAILY_WORKFLOW_ENABLED: "1",
    QUOTE_V2_STAFF_ENABLED: versionedQuotes ? "1" : "0",
    API_BASE_URL: base,
    NEXT_PUBLIC_API_BASE_URL: base,
    ADMIN_API_KEY: "fixture-only",
    SITE_URL: siteBase,
    NEXT_PUBLIC_SITE_URL: siteBase,
    NEXT_TELEMETRY_DISABLED: "1",
    CONTENTLAYER_TELEMETRY_DISABLED: "1",
    NODE_OPTIONS: `--require ${guard}`,
  };
  if (performanceAudit) {
    await cp(
      `${repo}/apps/site/.contentlayer`,
      join(fixtureSite, ".contentlayer"),
      { recursive: true },
    );
    const build = spawn(
      process.execPath,
      [siteRequire.resolve("next/dist/bin/next"), "build", "--turbopack"],
      { cwd: fixtureSite, env: siteEnv, stdio: ["ignore", "pipe", "pipe"] },
    );
    let buildLog = "";
    build.stdout?.on("data", (chunk) => {
      buildLog += String(chunk);
    });
    build.stderr?.on("data", (chunk) => {
      buildLog += String(chunk);
    });
    console.log(
      "Building isolated production site for performance measurement.",
    );
    const code = await new Promise<number | null>((resolve) =>
      build.once("exit", resolve),
    );
    await writeFile(join(artifact, "build.log"), buildLog);
    if (code !== 0)
      throw Error(`Performance build failed: ${buildLog.slice(-6000)}`);
  }
  next = spawn(
    process.execPath,
    [
      siteRequire.resolve("next/dist/bin/next"),
      performanceAudit ? "start" : "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(sitePort),
    ],
    {
      cwd: fixtureSite,
      env: siteEnv,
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
  console.log("Disposable Next server ready; loading real /mobile pages.");
  // Compile the dev manifest before browser sessions subscribe to Fast Refresh.
  // Otherwise its first lazy compilation can reload a departing test document.
  if (!performanceAudit) {
    assert.equal((await fetch(`${siteBase}/manifest.webmanifest`)).status, 200);
  }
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
  // The disposable dev server compiles these real routes on first navigation.
  page.setDefaultNavigationTimeout(120000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  if (performanceAudit) {
    await writeFile(
      join(artifact, "server.json"),
      JSON.stringify({ siteBase, fixtureSite }),
    );
    await measureMobilePerformance({
      browser,
      siteBase,
      artifact,
      apiCalls,
      ids: { contactId: id(901), threadId, jobId: id(600), companyId: id(888) },
    });
    if (process.argv.includes("--performance-serve")) {
      console.log(`Performance server ready for DevTools: ${siteBase}`);
      await new Promise<void>((resolve) => process.once("SIGINT", resolve));
    }
  } else if (versionedQuotes) {
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto(`${siteBase}/mobile?screen=quotes`);
    await expect(
      page.getByText("No quotes match these filters.", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    assert(
      apiCalls.some(
        (call) => call.path === "/api/quotes" && call.query.engine === "v2",
      ),
    );
    await page
      .getByRole("navigation", { name: "Quote workspace" })
      .getByRole("link", { name: "Create quote" })
      .click();
    await expect(
      page.getByText("Build your quote below.", { exact: false }),
    ).toBeVisible({ timeout: 30000 });
    assert(new URL(page.url()).pathname === "/mobile");
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page
      .getByRole("navigation", { name: "Quote workspace" })
      .getByRole("link", { name: "Manage quotes" })
      .click();
    await expect(
      page.getByText("No quotes match these filters.", { exact: true }),
    ).toBeVisible();
    console.log("PASS enabled V2 manage/create/back inside mobile; no sends");
  } else {
    for (const engine of [chromium, webkit]) {
      const testBrowser = engine === chromium ? browser : await engine.launch();
      const testContext =
        engine === chromium
          ? context
          : await testBrowser.newContext({ serviceWorkers: "block" });
      if (engine !== chromium) {
        await testContext.addCookies([
          {
            name: "myst-team-session",
            value: "fixture-session-token",
            url: siteBase,
          },
        ]);
        await testContext.route("**/*", (route) =>
          ["127.0.0.1", "localhost"].includes(
            new URL(route.request().url()).hostname,
          )
            ? route.continue()
            : route.abort(),
        );
      }
      const mobile = engine === chromium ? page : await testContext.newPage();
      let replacingDocument = false;
      if (engine !== chromium) {
        mobile.on("pageerror", (error) => {
          // WebKit misclassifies a same-origin fetch started while a hard
          // navigation replaces its document. Keep this narrowly scoped to the
          // known background read and the explicit page.goto window; an error
          // during normal use (or on any other URL) must still fail the audit.
          // https://github.com/microsoft/playwright/issues/43120
          const snapshotUrl = `${new URL(siteBase).host}/api/mobile/offline-snapshots`;
          const cancellationMessages = [
            `/${snapshotUrl} due to access control checks.`,
            `Fetch API cannot load ${siteBase}/api/mobile/offline-snapshots due to access control checks.`,
          ];
          if (replacingDocument && cancellationMessages.includes(error.message))
            documentCancellations.push(error.message);
          else pageErrors.push(error.message);
        });
      }
      mobile.setDefaultTimeout(20000);
      let verifySnapshotRead = true;
      for (const viewport of [
        { width: 320, height: 568 },
        { width: 375, height: 667 },
        { width: 390, height: 664 },
        { width: 430, height: 800 },
        { width: 844, height: 390 },
        { width: 768, height: 1024 },
        { width: 1440, height: 900 },
      ]) {
        await mobile.setViewportSize(viewport);
        const snapshotRead = verifySnapshotRead
          ? mobile.waitForResponse(
              (response) =>
                response.url() === `${siteBase}/api/mobile/offline-snapshots`,
              { timeout: 120000 },
            )
          : null;
        replacingDocument = true;
        try {
          await mobile.goto(
            `${siteBase}/mobile?screen=inbox&threadId=${threadId}&inbox_message_limit=20`,
            { waitUntil: "domcontentloaded", timeout: 120000 },
          );
        } finally {
          replacingDocument = false;
        }
        if (snapshotRead) {
          assert.equal((await snapshotRead).status(), 200);
          verifySnapshotRead = false;
        }
        const history = mobile.locator("#inbox-thread-scroll");
        await expect(history).toContainText("Casey SMS message 35");
        const minimum = viewport.height >= 568 ? 160 : 80;
        await expect
          .poll(() => history.evaluate((element) => element.clientHeight))
          .toBeGreaterThanOrEqual(minimum);
        await expect(
          mobile.getByRole("link", { name: "← Back", exact: true }),
        ).toBeVisible({ timeout: 20000 });
        assert(
          await mobile.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          "No horizontal overflow",
        );
        await expect(
          mobile.getByRole("button", { name: "Send", exact: true }),
        ).toBeEnabled({ timeout: 20000 });
        await mobile.waitForTimeout(250);
        await history.evaluate((element) => {
          element.scrollTop = 0;
        });
        // Select the stable attachment slot, not the first asynchronously inserted image.
        const firstPreview = history
          .locator('button[title="View photo"]')
          .first();
        await firstPreview.scrollIntoViewIfNeeded();
        const firstImage = firstPreview.locator("img");
        await expect(firstImage).toBeVisible({ timeout: 20000 });
        await expect
          .poll(
            () =>
              firstImage.evaluate(
                (element: HTMLImageElement) =>
                  element.complete &&
                  element.naturalWidth > 0 &&
                  element.clientHeight > 0,
              ),
            { timeout: 20000 },
          )
          .toBe(true);
        await history.evaluate((element) => {
          element.scrollTop = 0;
        });
        const before = await history.evaluate((element) => element.scrollTop);
        await mobile.waitForTimeout(200);
        assert(
          Math.abs(
            (await history.evaluate((element) => element.scrollTop)) - before,
          ) < 3,
        );
        const anchor = history.locator("[data-message-id]").first();
        const anchorId = await anchor.getAttribute("data-message-id");
        await mobile
          .getByRole("button", { name: "Older messages", exact: true })
          .evaluate((button, id) => {
            button.addEventListener(
              "click",
              () => {
                (window as any).__readingAnchorTop = document
                  .querySelector(`[data-message-id="${id}"]`)
                  ?.getBoundingClientRect().top;
              },
              { once: true, capture: true },
            );
          }, anchorId);
        await mobile
          .getByRole("button", { name: "Older messages", exact: true })
          .click();
        await expect(history).toContainText("Casey SMS message 1:");
        await expect(history).toContainText("Casey SMS message 35:");
        const anchorTop = await mobile.evaluate(
          () => (window as any).__readingAnchorTop,
        );
        const newAnchorTop = await history
          .locator(`[data-message-id="${anchorId}"]`)
          .evaluate((e) => e.getBoundingClientRect().top);
        assert.ok(
          Math.abs(newAnchorTop - anchorTop) < 5,
          `Prepending preserves the reading anchor (${anchorTop} → ${newAnchorTop})`,
        );
        await expect(
          mobile.getByRole("link", { name: "Latest messages", exact: true }),
        ).toBeVisible({ timeout: 20000 });
        await expect(
          mobile.getByText("No messages yet.", { exact: true }),
        ).toHaveCount(0);
        await mobile
          .getByRole("link", { name: "Latest messages", exact: true })
          .click();
        await expect(
          mobile.getByRole("region", { name: "Call history" }),
        ).toContainText("Please remove a sofa and chair.");
        await mobile
          .getByRole("button", { name: "Book job", exact: true })
          .click();
        await expect(mobile.locator("[data-staff-booking]")).toBeVisible();
        await expect(
          mobile.locator('[data-staff-booking] select[name="soldByMemberId"]'),
        ).toHaveCount(0);
        await mobile
          .locator('[data-staff-booking] textarea[name="notes"]')
          .fill("Keep the customer context");
        await mobile
          .getByRole("button", { name: "Close Book job", exact: true })
          .click();
        await mobile
          .getByRole("button", { name: "Book job", exact: true })
          .click();
        await expect(
          mobile.locator('[data-staff-booking] textarea[name="notes"]'),
        ).toHaveValue("Keep the customer context");
        if (viewport.width === 390)
          await mobile.screenshot({
            path: join(artifact, `${engine.name()}-inline-booking.png`),
          });
        await mobile
          .getByRole("button", { name: "Close Book job", exact: true })
          .click();
        await mobile.getByRole("link", { name: "← Back", exact: true }).click();
        await mobile.waitForURL((url) => !url.searchParams.has("threadId"), {
          timeout: 20000,
        });
        await expect(mobile.locator("[data-inbox-list-scroll]")).toBeVisible({
          timeout: 20000,
        });
        await expect
          .poll(() =>
            mobile
              .locator("[data-inbox-list-scroll]")
              .evaluate((element) => element.clientHeight),
          )
          .toBeGreaterThan(viewport.height >= 568 ? 130 : 40);
        if (
          (viewport.width === 390 && viewport.height === 664) ||
          (viewport.width === 320 && viewport.height === 568)
        ) {
          const visibleRows = await mobile
            .locator("[data-inbox-list-scroll]")
            .evaluate((element) => {
              const bounds = element.getBoundingClientRect();
              return [...element.querySelectorAll(":scope > ul > li")].filter(
                (row) => {
                  const r = row.getBoundingClientRect();
                  return r.top >= bounds.top && r.bottom <= bounds.bottom;
                },
              ).length;
            });
          assert.ok(
            visibleRows >= (viewport.width === 390 ? 3 : 2),
            `${engine.name()} ${viewport.width}: ${visibleRows} complete inbox rows`,
          );
        }
        await mobile.screenshot({
          path: join(
            artifact,
            `${engine.name()}-${viewport.width}-${viewport.height}.png`,
          ),
        });
        console.log("PASS real mobile Inbox", engine.name(), viewport);
      }
      if (engine !== chromium) await testBrowser.close();
    }
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto(
      `${siteBase}/mobile?screen=inbox&threadId=${threadId}&inbox_message_limit=20`,
    );
    await expect(page.locator("#inbox-thread-scroll")).toContainText(
      "Casey SMS message 35",
    );
    failHistory = true;
    await page.locator("#inbox-thread-scroll").evaluate((element) => {
      element.scrollTop = 0;
    });
    await page
      .getByRole("button", { name: "Older messages", exact: true })
      .click();
    await expect(
      page.getByText(
        "History changed. Return to Latest messages, then try again.",
        { exact: true },
      ),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.locator("[data-inbox-message-history]")).toContainText(
      "Casey SMS message 35",
    );
    await expect(
      page.getByText("No messages yet.", { exact: true }),
    ).toHaveCount(0);
    failHistory = false;
    await page.goto(`${siteBase}/mobile?screen=contacts`);
    await expect(page.getByRole("link", { name: /Person 25/ })).toBeVisible({
      timeout: 20000,
    });
    await page.getByRole("button", { name: "Load more customers" }).click();
    await expect(page.getByRole("link", { name: /Person 30/ })).toBeVisible({
      timeout: 20000,
    });
    assert(
      apiCalls.some(
        (call) =>
          call.path === "/api/admin/contacts" && call.query.offset === "25",
      ),
    );
    await page.goto(`${siteBase}/mobile?screen=settings`);
    await expect(
      page.locator("[data-mobile-navigation] a[aria-current=page]"),
    ).toHaveText("More");
    assert.deepEqual(
      await page.locator("[data-mobile-navigation] a").allTextContents(),
      ["Inbox", "Schedule", "Customers", "More"],
    );
    await page.goto(`${siteBase}/mobile?screen=calendar`);
    await expect(
      page.getByRole("navigation", { name: "Job schedule view" }),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      page.locator("[data-mobile-navigation] a[aria-current=page]"),
    ).toHaveText("Schedule");
    await page.goto(`${siteBase}/mobile?screen=owner&owner_view=system`);
    await expect(page.getByText("1 warning", { exact: true })).toBeVisible();
    await expect(page.getByText(/No recent error detail/)).toBeVisible();
    await expect(page.getByText("Payout Runs", { exact: true })).toHaveCount(0);
    await expect(
      page.locator("[data-mobile-navigation] a[aria-current=page]"),
    ).toHaveText("More");
    await page.goto(`${siteBase}/mobile?screen=access`);
    await expect(
      page.getByText("Fixture Office", { exact: true }).last(),
    ).toBeVisible();
    await expect(
      page.getByText("Launch Accounts", { exact: true }),
    ).toHaveCount(0);
    await page.goto(`${siteBase}/mobile?screen=quotes`);
    await page.getByLabel("Find a customer for this quote").fill("Person");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page
      .getByRole("button", { name: /Person 2/ })
      .first()
      .click();
    await page
      .getByRole("combobox", { name: "Property", exact: true })
      .selectOption({ index: 0 });
    await expect(
      page.getByRole("combobox", { name: "Property", exact: true }),
    ).not.toHaveValue("");
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(
        `${siteBase}/mobile?screen=partners&companyId=${id(888)}`,
      );
      await expect(
        page.getByRole("heading", { name: "Fixture Company With A Long Name" }),
      ).toBeVisible({ timeout: 20000 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "Company stays within viewport",
      );
      await expect(
        page
          .getByRole("navigation", { name: "Company tools" })
          .getByRole("link", { name: "Jobs", exact: true }),
      ).toHaveAttribute("href", /\/mobile\?screen=partners&companyId=/);
      await expect(
        page.getByText("Original import details", { exact: true }),
      ).toBeVisible();
    }
  }
  assert.deepEqual(unexpected, []);
  assert.deepEqual(pageErrors, []);
  console.log(
    JSON.stringify({
      ok: true,
      realMobilePages: true,
      engines: versionedQuotes ? 1 : 2,
      viewportChecks: versionedQuotes ? 1 : 14,
      externalWrites: 0,
      documentCancellations: documentCancellations.length,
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
    JSON.stringify(
      { pageErrors, consoleErrors, documentCancellations },
      null,
      2,
    ),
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
  for (const response of [...stalled, ...stalledAutomation]) response.destroy();
  api.closeAllConnections();
  await new Promise<void>((resolve) => api.close(() => resolve()));
  await rm(fixture, { recursive: true, force: true });
}
