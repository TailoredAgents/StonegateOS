import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
  readFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Real Next route, SSR and client navigation. Only synthetic loopback services.
// The disposable Site excludes every .env file and cannot fetch external hosts.
const repo = process.cwd();
const siteRequire = createRequire(`${repo}/apps/site/package.json`);
const artifact =
  process.env.TEAM_UI_ARTIFACT_DIR ?? join(repo, "output/team-ui-interactions");
const fixture = await mkdtemp(join(tmpdir(), "stonegate-inbox-page-"));
const fixtureSite = join(fixture, "apps/site");
const directoryLinkType = process.platform === "win32" ? "junction" : "dir";
const member = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Fixture Office",
  email: "fixture@example.invalid",
  roleSlug: "owner",
  passwordSet: true,
  permissions: ["*"],
};
const apiCalls: Array<{ method: string; path: string }> = [];
const unexpected: string[] = [];
const api = createServer(async (req, res) => {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  const method = req.method ?? "GET";
  apiCalls.push({ method, path });
  const send = (body: unknown, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const fixtures = JSON.parse(
    await readFile(join(artifact, "fixtures.json"), "utf8"),
  );
  const entry =
    fixtures[method + " " + path] ??
    (method === "GET" ? fixtures[path] : undefined);
  if (entry)
    return send(
      typeof entry.status === "number" ? entry.body : entry,
      typeof entry.status === "number" ? entry.status : 200,
    );
  if (method === "GET" && path === "/api/public/team/session")
    return send({
      ok: true,
      sessionId: "fixture-session",
      authMethod: "team_session",
      teamMember: member,
    });
  if (method === "GET" && path === "/api/admin/team/directory")
    return send({ members: [member] });
  if (method === "GET" && path === "/api/admin/crm/tasks")
    return send({ tasks: [] });
  const callHistory = path.match(
    /^\/api\/admin\/inbox\/threads\/([^/]+)\/calls$/,
  );
  if (method === "GET" && callHistory)
    return send({ threadId: callHistory[1], calls: [], nextCursor: null });
  if (method === "GET" && path === "/api/appointments")
    return send({ appointments: [] });
  unexpected.push(method + " " + path);
  return send({ error: "Unexpected fixture request" }, 501);
});
let next: ChildProcess | undefined;
let nextLog = "";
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
  console.log("Disposable Next server ready for Team UI interaction tests.");
  await writeFile(
    join(artifact, "server.json"),
    JSON.stringify({ siteBase, apiBase: base, fixture, pid: process.pid }),
  );
  console.log("UI_AUDIT_READY " + siteBase);
  const finish = async () => {
    await writeFile(
      join(artifact, "api-calls.json"),
      JSON.stringify({ apiCalls, unexpected }, null, 2),
    );
    await writeFile(join(artifact, "server.log"), nextLog);
    next?.kill("SIGTERM");
    api.closeAllConnections();
    api.close();
    clearInterval(logTimer);
    if (next && next.exitCode === null)
      await Promise.race([
        new Promise<void>((resolve) => next!.once("exit", () => resolve())),
        delay(5000),
      ]);
    await rm(fixture, { recursive: true, force: true });
    process.exit(0);
  };
  process.on("SIGTERM", finish);
  process.on("SIGINT", finish);
  const logTimer = setInterval(async () => {
    await writeFile(
      join(artifact, "api-calls.json"),
      JSON.stringify({ apiCalls, unexpected }, null, 2),
    );
    await writeFile(join(artifact, "server.log"), nextLog);
  }, 2000);
} catch (error) {
  console.error(error);
  next?.kill("SIGTERM");
  api.close();
  process.exit(1);
}
