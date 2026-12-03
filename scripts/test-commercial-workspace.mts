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
const artifact = join(repo, "artifacts/commercial-workspace");
const fixture = await mkdtemp(join(tmpdir(), "stonegate-commercial-"));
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
const person = {
  id: id(2),
  name: "Casey Morgan",
  firstName: "Casey",
  lastName: "Morgan",
  phone: "+12025550123",
  email: "casey@example.invalid",
  primary: true,
  general: false,
  updatedAt: new Date().toISOString(),
};
const companies = [
  {
    id: id(3),
    name: "Oakridge Property Management",
    revision: 1,
    relationshipActive: false,
    archivedAt: null as string | null,
    ownerId: member.id,
    lastActivityAt: "2026-09-23T12:00:00.000Z",
    followUp: false,
    contacts: [person],
    portalEnabled: false,
    portalAccepted: false,
    portalSetupStarted: false,
    portalSetupStatus: "rates_required",
    portalLifecycle: "active",
    invitationPending: false,
  },
];
const threads = [
  {
    id: id(10),
    inboxSegment: "residential",
    partnerAccountId: null,
    companyName: null,
    conversationKind: "contact",
    subject: null,
    property: null,
    contact: person,
    channel: "sms",
    status: "open",
    state: "new",
    lastMessagePreview: "My garage needs clearing.",
    lastMessageAt: "2026-09-23T12:00:00.000Z",
    messageCount: 1,
    failedMessageCount: 0,
  },
  {
    id: id(11),
    inboxSegment: "partners",
    partnerAccountId: id(3),
    companyName: companies[0]!.name,
    conversationKind: "contact",
    subject: null,
    property: null,
    contact: person,
    channel: "sms",
    status: "open",
    state: "new",
    lastMessagePreview: "Please call about our rental properties.",
    lastMessageAt: "2026-09-23T12:01:00.000Z",
    messageCount: 1,
    failedMessageCount: 0,
  },
  {
    id: id(12),
    inboxSegment: "unassigned",
    partnerAccountId: null,
    companyName: null,
    conversationKind: "contact",
    subject: null,
    property: null,
    contact: person,
    channel: "sms",
    status: "open",
    state: "new",
    lastMessagePreview: "Tuesday works for me.",
    lastMessageAt: "2026-09-23T12:02:00.000Z",
    messageCount: 1,
    failedMessageCount: 0,
  },
];
const notes: Array<{
  id: string;
  body: string;
  author: string;
  createdAt: string;
}> = [
  {
    id: id(70),
    body: "An important note about the customer's legacy furniture.",
    author: "Fixture",
    createdAt: "2026-09-23T12:00:00.000Z",
  },
  {
    id: id(71),
    body: "Title: Owner | Source list: imported leads | Company ID: SG-003 | Next action: Arrange an estimate.",
    author: "Fixture",
    createdAt: "2026-09-23T12:00:00.000Z",
  },
];
const apiCalls: Array<{
  method: string;
  path: string;
  query: Record<string, string>;
}> = [];
const unexpected: string[] = [];
let failNextCreate = true;
const api = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1"),
    path = url.pathname,
    method = req.method ?? "GET";
  let raw = "";
  for await (const chunk of req) raw += String(chunk);
  const body = raw ? JSON.parse(raw) : null;
  apiCalls.push({ method, path, query: Object.fromEntries(url.searchParams) });
  const send = (data: unknown, status = 200) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  };
  const success = (data: unknown) =>
    send({
      ok: true,
      data,
      receipt: {
        actorId: member.id,
        operationId: id(800),
        correlationId: id(801),
        auditEventId: id(802),
        committedAt: new Date().toISOString(),
        entityType: "partner_account",
        entityId: body?.accountId ?? id(3),
        version: "2",
      },
    });
  if (path === "/api/public/team/session")
    return send({
      ok: true,
      sessionId: "fixture",
      authMethod: "team_session",
      teamMember: member,
    });
  if (path === "/api/admin/partner-management/v1/companies") {
    if (method === "GET") {
      const accountId = url.searchParams.get("accountId"),
        q = (url.searchParams.get("q") ?? "").toLowerCase();
      const items = companies
        .filter((c) =>
          accountId
            ? c.id === accountId
            : !c.archivedAt === (url.searchParams.get("archived") !== "1") &&
              c.name.toLowerCase().includes(q),
        )
        .sort((a, b) => Number(b.followUp) - Number(a.followUp));
      return send({
        ok: true,
        items,
        page: { offset: 0, nextOffset: null },
        ...(accountId
          ? {
              notes,
              outbound: [
                {
                  id: id(72),
                  title: "Note",
                  body: "[outbound-import-note:fixture]\nImported customer history.",
                  createdAt: "2026-09-23T12:00:00.000Z",
                },
              ],
              threads: threads
                .filter((t) => t.partnerAccountId === accountId)
                .map((t) => ({
                  ...t,
                  preview: t.lastMessagePreview,
                  createdAt: t.lastMessageAt,
                  kind: t.conversationKind,
                })),
              owners: [member],
            }
          : {}),
      });
    }
    let c = companies.find((c) => c.id === body.accountId);
    if (body.action === "create") {
      if (failNextCreate) {
        failNextCreate = false;
        return send(
          {
            ok: false,
            message: "Connection interrupted. Your details are still here.",
          },
          503,
        );
      }
      c = {
        ...companies[0]!,
        id: id(20 + companies.length),
        name: body.name,
        contacts: [],
        followUp: false,
        relationshipActive: false,
      };
      companies.push(c);
    }
    if (!c) return send({ error: "Missing company" }, 404);
    if (body.action === "followup") c.followUp = body.marked;
    if (body.action === "activate") c.relationshipActive = true;
    if (body.action === "archive")
      c.archivedAt = body.archived ? new Date().toISOString() : null;
    if (body.action === "note")
      notes.push({
        id: id(900 + notes.length),
        body: body.note,
        author: member.name,
        createdAt: new Date().toISOString(),
      });
    if (body.action === "contact")
      c.contacts.push({
        ...person,
        id: id(30),
        name: body.contactName || "General contact",
        phone: body.phone || null,
        email: body.email || null,
        general: !body.contactName,
      });
    c.revision++;
    return success({
      accountId: c.id,
      revision: c.revision,
      followUp: c.followUp,
    });
  }
  if (path === "/api/admin/inbox/threads/ensure")
    return send({ ok: true, threadId: id(11) });
  if (
    method === "GET" &&
    /^\/api\/admin\/inbox\/threads\/[^/]+\/calls$/u.test(path)
  )
    return send({
      threadId: path.split("/").at(-2),
      calls: [],
      nextCursor: null,
    });
  if (path === "/api/admin/inbox/threads" && method === "GET") {
    const segment = url.searchParams.get("segment") ?? "residential";
    const selected = threads
      .filter((t) => t.inboxSegment === segment)
      .map((t) => ({ ...t, personalFollowUp: companies[0]!.followUp }));
    return send({
      ok: true,
      threads: selected,
      queueCounts: {
        all: selected.length,
        needsReply: selected.length,
        waiting: 0,
        failed: 0,
      },
      segmentCounts: {
        residential: 1,
        partners: 1,
        unassigned: threads.some((t) => t.inboxSegment === "unassigned")
          ? 1
          : 0,
      },
      pagination: {
        limit: 50,
        offset: 0,
        total: selected.length,
        nextOffset: null,
      },
      snapshot: { signature: segment },
    });
  }
  if (path === "/api/admin/inbox/context") {
    const t = threads.find((t) => t.id === body.threadId)!;
    t.inboxSegment = body.segment;
    t.partnerAccountId = body.accountId;
    t.companyName = body.accountId
      ? companies.find((c) => c.id === body.accountId)!.name
      : null;
    return success({ threadId: t.id });
  }
  if (path === "/api/admin/inbox/timeline")
    return send({
      ok: true,
      threads: threads.filter(
        (t) =>
          t.inboxSegment === url.searchParams.get("segment") &&
          t.partnerAccountId === (url.searchParams.get("accountId") || null),
      ),
      messages: [],
      snapshot: { signature: "timeline", messageCount: 1 },
    });
  if (method === "GET" && /^\/api\/admin\/inbox\/threads\/[^/]+$/.test(path)) {
    const t = threads.find((t) => path.endsWith(t.id));
    if (!t) return send({ error: "Missing" }, 404);
    return send({
      ok: true,
      thread: {
        ...t,
        subject: null,
        property: null,
        personalFollowUp: companies[0]!.followUp,
      },
      participants: [],
      messages: [
        {
          id: id(100 + Number(t.id.slice(-2))),
          threadId: t.id,
          direction: "inbound",
          channel: t.channel,
          subject: null,
          participantName: null,
          body: t.lastMessagePreview,
          mediaUrls: [],
          deliveryStatus: "delivered",
          createdAt: t.lastMessageAt,
          metadata: null,
        },
      ],
      messagePage: {
        version: 1,
        state: "available",
        complete: true,
        order: "oldest_to_newest",
        position: "newest",
        limit: 50,
        returned: 1,
        snapshot: {
          createdAt: t.lastMessageAt,
          id: id(100 + Number(t.id.slice(-2))),
        },
        hasOlder: false,
        hasNewer: false,
        olderCursor: null,
        newerCursor: null,
      },
    });
  }
  if (path.endsWith("/suggest")) return send({ ok: true, created: false });
  if (path.includes("sales-agent-next-action"))
    return send({
      ok: true,
      nextAction: {},
      autopilot: { mode: "off" },
      executionState: { code: "off", label: "Off" },
      liveContext: { automation: [] },
    });
  if (path === "/api/admin/partner-management/v1/request-inbox")
    return send({
      ok: true,
      items: [],
      page: { hasMore: false },
      counts: { total: 0 },
    });
  if (
    [
      "/api/mobile/offline-media-queue-health",
      "/api/admin/expenses/queue-health",
    ].includes(path)
  )
    return send({ ok: true });
  if (path === "/api/admin/contacts") return send({ contacts: [person] });
  if (path === "/api/admin/team/directory") return send({ members: [member] });
  if (path === "/api/admin/crm/tasks") return send({ tasks: [] });
  if (path === "/api/admin/messaging/providers") return send({ providers: [] });
  if (path === "/api/appointments") return send({ appointments: [] });
  if (path === "/api/quotes") return send({ quotes: [] });
  if (path.includes("/calendar")) return send({ events: [] });
  unexpected.push(`${method} ${path}`);
  return send({ error: "Unexpected fixture request" }, 501);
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
  console.log("Disposable Next server ready; loading real /team/inbox page.");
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

  await page.goto(`${siteBase}/team/partners?p_admin=accounts`, {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  await expect(
    page.getByRole("heading", { name: "Companies", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Oakridge Property/ }),
  ).toBeVisible();
  assert.equal(
    apiCalls.some((c) =>
      /partner-management.*(rates|memberships|invitations|settings)/.test(
        c.path,
      ),
    ),
    false,
    "Company list has no portal administration reads",
  );
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({
      path: join(artifact, `team-companies-${width}.png`),
      fullPage: true,
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `No company overflow at ${width}`,
    );
  }
  await page.getByRole("button", { name: "Add company", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Company name", exact: true })
    .fill("New Commercial Company");
  await page.getByRole("button", { name: "Save company", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Your details are still here",
  );
  await expect(
    page.getByRole("textbox", { name: "Company name", exact: true }),
  ).toHaveValue("New Commercial Company");
  await page.getByRole("button", { name: "Save company", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "New Commercial Company", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Activate partner", exact: true })
    .click();
  await expect(
    page.getByText("Portal access off", { exact: true }),
  ).toBeVisible();
  assert.equal(companies[1]!.portalEnabled, false);
  await page.goto(
    `${siteBase}/team/partners?p_admin=accounts&p_company=${id(3)}`,
  );
  await expect(
    page.getByText("An important note about the customer's legacy furniture.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Imported customer history.", { exact: true }),
  ).not.toBeVisible();
  const importedHistory = page
    .locator("summary")
    .filter({ hasText: /^Imported history$/ });
  await importedHistory.click();
  await expect(
    page.getByText("Imported customer history.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    "[outbound-import-note:",
  );
  await importedHistory.click();
  await page.getByRole("button", { name: "Follow up", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Follow up", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const mobileObserver = await context.newPage();
  await mobileObserver.goto(
    `${siteBase}/mobile?screen=partners&companyId=${id(3)}`,
  );
  await expect(
    mobileObserver.getByRole("button", { name: "Follow up", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await mobileObserver.close();
  await page
    .getByRole("textbox", { name: "Add a company note", exact: true })
    .fill("Reception asked us to call after lunch.");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(
    page.getByText("Reception asked us to call after lunch.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Message", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#inbox-thread-scroll")).toContainText(
    "rental properties",
  );
  await expect(page.getByRole("link", { name: /Partners 1/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("Commercial draft remains here.");
  await page.getByRole("link", { name: /Residential 1/ }).click();
  await page.getByRole("link", { name: /My garage needs clearing/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toHaveValue("");
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("Residential draft stays separate.");
  await page.getByRole("link", { name: /Partners 1/ }).click();
  await page.getByRole("link", { name: /rental properties/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toHaveValue("Commercial draft remains here.");
  await page.getByRole("button", { name: "Follow up", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Follow up", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: join(artifact, "team-partners-inbox.png") });
  await page.getByRole("button", { name: "New message", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "New partner message", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Oakridge Property Management", exact: true })
    .click();
  await page.getByRole("link", { name: "Text message", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toHaveValue("Commercial draft remains here.");
  await page.getByRole("link", { name: /Unassigned conversations/ }).click();
  await page.getByRole("link", { name: /Tuesday works/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Company", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Choose company", exact: true })
    .selectOption(id(3));
  await page
    .getByRole("button", { name: "Assign messages", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${siteBase}/mobile?screen=partners&companyId=${id(3)}`, {
      timeout: 90000,
    });
    await expect(
      page.getByRole("heading", { name: companies[0]!.name, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Follow up", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `No mobile company overflow at ${width}`,
    );
    await page.screenshot({
      path: join(artifact, `mobile-company-${width}.png`),
      fullPage: true,
    });
    await page.goto(`${siteBase}/mobile?screen=inbox&segment=partners`);
    await expect(page.getByRole("link", { name: /Partners 1/ })).toBeVisible();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `No mobile inbox overflow at ${width}`,
    );
    await page.screenshot({
      path: join(artifact, `mobile-inbox-${width}.png`),
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto(`${siteBase}/mobile?screen=partners`);
  await page.getByRole("button", { name: "Add company", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("textbox", { name: "Company name", exact: true })
    .fill("Mobile capture");
  await page.setViewportSize({ width: 390, height: 400 });
  const saveMobile = page.getByRole("button", {
    name: "Save company",
    exact: true,
  });
  await saveMobile.scrollIntoViewIfNeeded();
  await expect(saveMobile).toBeInViewport();
  await saveMobile.click();
  await expect(
    page.getByRole("heading", { name: "Mobile capture", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto(`${siteBase}/mobile?screen=inbox&threadId=${id(11)}`);
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toHaveValue("Commercial draft remains here.");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeInViewport();
  await page.screenshot({
    path: join(artifact, "mobile-conversation-keyboard-height.png"),
  });
  await page.getByRole("textbox", { name: "Message", exact: true }).focus();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, "height", {
      configurable: true,
      value: 320,
    });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await expect(page.locator("[data-mobile-inbox-frame]")).toHaveAttribute(
    "data-keyboard",
    "open",
  );
  const keyboardSend = await page
    .getByRole("button", { name: "Send", exact: true })
    .boundingBox();
  assert.ok(
    keyboardSend && keyboardSend.y + keyboardSend.height <= 320,
    "Send stays above the simulated software keyboard",
  );
  await page.screenshot({
    path: join(artifact, "mobile-keyboard-visible-area.png"),
    clip: { x: 0, y: 0, width: 390, height: 320 },
  });
  await page.evaluate(() => {
    delete (window.visualViewport as unknown as Record<string, unknown>)[
      "height"
    ];
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeInViewport();
  await page.screenshot({
    path: join(artifact, "mobile-conversation-320.png"),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${siteBase}/team/partners?p_admin=accounts`);
  await page
    .getByRole("button", { name: /Use dark theme/ })
    .first()
    .click();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      page.getByRole("link", { name: /Oakridge Property/ }),
    ).toBeVisible();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `Dark companies fit at ${width}`,
    );
    await page.screenshot({
      path: join(artifact, `team-companies-dark-${width}.png`),
    });
  }
  await page.screenshot({ path: join(artifact, "team-companies-dark.png") });
  const zoomSession = await context.newCDPSession(page);
  await zoomSession.send("Emulation.setDeviceMetricsOverride", {
    width: 720,
    height: 450,
    deviceScaleFactor: 2,
    mobile: false,
  });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "Company page remains usable at 200% zoom",
  );
  await page.screenshot({ path: join(artifact, "team-companies-zoom.png") });

  assert.deepEqual(pageErrors, []);
  assert.deepEqual(unexpected, []);
  console.log(
    JSON.stringify({
      ok: true,
      viewports: [320, 390, 768, 1440],
      apiRequests: apiCalls.length,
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
