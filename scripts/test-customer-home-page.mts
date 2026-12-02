import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// Run real Next routes without local credentials, production APIs or a database.
const repo = fileURLToPath(new URL("../", import.meta.url));
const siteRequire = createRequire(join(repo, "apps/site/package.json"));
const fixture = await mkdtemp(join(tmpdir(), "stonegate-customer-home-"));
const fixtureSite = join(fixture, "apps/site");
const artifact = join(repo, "artifacts/customer-homepage");
const api = createServer((_req, res) => {
  res.writeHead(503, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Isolated customer UI fixture" }));
});
let next: ChildProcess | undefined;
let nextLog = "";
try {
  await mkdir(artifact, { recursive: true });
  await mkdir(join(fixture, "apps"), { recursive: true });
  await cp(join(repo, "apps/site"), fixtureSite, {
    recursive: true,
    filter: (path) =>
      !["node_modules", ".next", ".contentlayer"].includes(basename(path)) &&
      !basename(path).startsWith(".env"),
  });
  for (const dir of ["packages", "node_modules", "apps/site/node_modules"]) {
    await symlink(
      join(repo, dir),
      join(fixture, dir),
      process.platform === "win32" ? "junction" : "dir",
    );
  }
  await cp(join(repo, "package.json"), join(fixture, "package.json"));
  const guard = join(fixture, "local-network-only.cjs");
  await writeFile(
    guard,
    `const original=globalThis.fetch;globalThis.fetch=(input,init)=>{const url=new URL(typeof input==='string'?input:input.url??String(input));if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new Error('Customer fixture blocked external fetch: '+url.origin);return original(input,init);};`,
  );
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const apiAddress = api.address();
  assert.ok(apiAddress && typeof apiAddress !== "string");
  const portServer = createServer();
  await new Promise<void>((resolve) =>
    portServer.listen(0, "127.0.0.1", resolve),
  );
  const address = portServer.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => portServer.close(() => resolve()));
  const origin = `http://127.0.0.1:${address.port}`;
  next = spawn(
    process.execPath,
    [
      siteRequire.resolve("next/dist/bin/next"),
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(address.port),
    ],
    {
      cwd: fixtureSite,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        NODE_ENV: "development",
        NEXT_TELEMETRY_DISABLED: "1",
        CONTENTLAYER_TELEMETRY_DISABLED: "1",
        API_BASE_URL: `http://127.0.0.1:${apiAddress.port}`,
        NEXT_PUBLIC_API_BASE_URL: origin,
        SITE_URL: origin,
        NEXT_PUBLIC_SITE_URL: origin,
        ADMIN_API_KEY: "fixture-only",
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
  console.log(`Customer fixture ready: ${origin}`);
  for (const engine of ["chromium", "webkit"]) {
    const child = spawn(
      process.execPath,
      ["scripts/test-homepage-redesign.mjs"],
      {
        cwd: repo,
        env: {
          ...process.env,
          SITE_REDESIGN_BASE_URL: origin,
          CUSTOMER_BROWSER: engine,
        },
        stdio: "inherit",
      },
    );
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    assert.equal(code, 0, `${engine} customer journey failed`);
  }
} finally {
  await writeFile(join(artifact, "next.log"), nextLog);
  if (next && next.exitCode === null) {
    next.kill("SIGTERM");
    await Promise.race([
      new Promise((resolve) => next!.once("exit", resolve)),
      delay(5000),
    ]);
    if (next.exitCode === null) next.kill("SIGKILL");
  }
  api.closeAllConnections();
  await new Promise<void>((resolve) => api.close(() => resolve()));
  await rm(fixture, { recursive: true, force: true, maxRetries: 3 });
}
