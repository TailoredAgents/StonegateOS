import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";

// Real Next route, SSR and client navigation. Only synthetic loopback services.
// The disposable Site excludes every .env file and cannot fetch external hosts.
const repo = process.cwd();
const siteRequire = createRequire(`${repo}/apps/site/package.json`);
const artifact = join(repo, "output/team-ui-followup-2026-11-28");
const fixture = await mkdtemp(join(tmpdir(), "stonegate-inbox-page-"));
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
}> = [];
const unexpected: string[] = [];
let failMessages = true;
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
    mediaUrls: [],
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
  apiCalls.push({ method, path, query: Object.fromEntries(url.searchParams) });
  const send = (data: unknown, status = 200) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  };
  const fixtures = JSON.parse(await readFile(join(artifact, "fixtures.json"), "utf8"));
  if (Object.hasOwn(fixtures, method + " " + path)) {
    const entry = fixtures[method + " " + path];
    return send(entry.body ?? entry, entry.status ?? 200);
  }
  if (method === "POST" && path === "/api/admin/policy" && fixtures.__policyWrite === "success") {
    const version = new Date().toISOString();
    const settings = fixtures["/api/admin/policy"].settings.filter((entry: any) => entry.key !== body.key);
    settings.push({ key: body.key, value: body.value, version, updatedAt: version, updatedBy: member.id });
    fixtures["/api/admin/policy"].settings = settings;
    await writeFile(join(artifact, "fixtures.json"), JSON.stringify(fixtures));
    return send({ ok: true, data: { key: body.key, version, updatedAt: version }, receipt: { operationId: "fixture-policy-save", correlationId: "fixture-correlation", actorId: member.id, auditEventId: "fixture-audit", committedAt: version } });
  }
  if (method === "GET" && Object.hasOwn(fixtures, path)) {
    const entry = fixtures[path];
    return send(entry.body ?? entry, typeof entry.status === "number" ? entry.status : 200);
  }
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
  if (method === "GET" && /^\/api\/admin\/inbox\/threads\/[^/]+$/u.test(path)) {
    const t = threads.find((t) => path.endsWith(t.id));
    if (!t) return send({ error: "not_found" }, 404);
    if (t.id === errorThreadId && failMessages)
      return send({ error: "fixture_unavailable" }, 503);
    const allMessages = messagesFor(t),
      limit = Number(url.searchParams.get("limit") ?? 50),
      messages = allMessages.slice(-limit),
      last = messages.at(-1),
      history = url.searchParams.has("cursor");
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
        hasOlder: allMessages.length > limit,
        hasNewer: history,
        olderCursor: allMessages.length > limit ? "fixture_older" : null,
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
          ?.contact ?? contact;
      return send({ contacts: [c] });
    }
    if (path === "/api/appointments") return send({ appointments: [] });
    if (path === "/api/quotes") return send({ quotes: [] });
    if (path === "/api/admin/team/directory")
      return send({ members: [member] });
    if (path === "/api/admin/crm/tasks") return send({ tasks: [] });
    return send({ providers: [] });
  }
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
  await writeFile(join(artifact, "server.json"), JSON.stringify({siteBase, apiBase:base, fixture, pid:process.pid}));
  console.log("UI_AUDIT_READY " + siteBase);
  const finish = async () => {
    await writeFile(join(artifact, "api-calls.json"), JSON.stringify({apiCalls, unexpected}, null, 2));
    await writeFile(join(artifact, "server.log"), nextLog);
    next?.kill("SIGTERM");
    api.close();
    process.exit(0);
  };
  process.on("SIGTERM", finish);
  process.on("SIGINT", finish);
  setInterval(async()=>{
    await writeFile(join(artifact,"api-calls.json"),JSON.stringify({apiCalls,unexpected},null,2));
    await writeFile(join(artifact,"server.log"),nextLog);
  }, 2000);
} catch (error) {
  console.error(error);
  next?.kill("SIGTERM");
  api.close();
  process.exit(1);
}
