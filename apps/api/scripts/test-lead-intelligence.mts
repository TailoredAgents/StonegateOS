import type * as TestModule0 from "../src/lib/lead-intelligence/db";
import type * as TestModule1 from "../src/db";
import type * as TestModule2 from "../app/api/admin/lead-intelligence/route";
import type * as TestModule3 from "../src/lib/lead-intelligence/worker";
import type * as TestModule4 from "../src/lib/lead-intelligence/alerts";
import type * as TestModule5 from "../src/lib/lead-intelligence/sms-costs";
import type * as TestModule6 from "../src/lib/lead-intelligence/contract";
import type * as TestModule7 from "../src/lib/lead-intelligence/collection-policy";
import type * as TestModule8 from "../src/lib/lead-intelligence/message-cost";
import type * as TestModule9 from "../app/api/mcp/route";
import type * as TestModule10 from "../app/api/admin/agent-integrations/route";
import type * as TestModule11 from "../src/lib/lead-intelligence/service";
import type {
  AlertRow,
  OpportunityRow,
} from "../src/lib/lead-intelligence/rows";
import { createRequire } from "node:module";
const testUrl = new URL(process.env["DATABASE_URL"] || "");
if (
  testUrl.hostname !== "127.0.0.1" ||
  !["55475", ...(process.env["CI"] === "true" ? ["5432"] : [])].includes(
    testUrl.port,
  ) ||
  testUrl.pathname !== "/stonegate_intelligence_test"
)
  throw Error("Only isolated local intelligence database is allowed");
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_SSL: "false",
  ADMIN_API_KEY: "intelligence-fictional-key",
  DOTENV_CONFIG_PATH: "NUL",
  TWILIO_ACCOUNT_SID: "AC00000000000000000000000000000000",
  TWILIO_AUTH_TOKEN: "fictional",
  TWILIO_FROM: "+12025550100",
  TWILIO_API_BASE_URL: "http://127.0.0.1:4155",
  TWILIO_WEBHOOK_PUBLIC_BASE_URL: "http://localhost:3001",
  E2E_RUN_ID: "intelligence-test",
  TEAM_CRM_AUDIT_MODE: "1",
  LEAD_INTELLIGENCE_ENABLED: "true",
  APIFY_API_TOKEN: "fictional",
  OPENAI_API_KEY: "fictional",
  OPENAI_API_BASE_URL: "http://127.0.0.1:4011/v1",
  LEAD_INTELLIGENCE_INPUT_USD_PER_MILLION: "0.125",
  LEAD_INTELLIGENCE_OUTPUT_USD_PER_MILLION: "0.5",
  TEAM_KILL_EXTERNAL_SENDS: "false",
});
const require = createRequire(import.meta.url);
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
const { getDatabasePool, WORKSPACE } =
  require("../src/lib/lead-intelligence/db") as typeof TestModule0;
const { closeDbForTests } = require("../src/db") as typeof TestModule1;
const { GET, POST } =
  require("../app/api/admin/lead-intelligence/route") as typeof TestModule2;
const { collect, qualify, importPost } =
  require("../src/lib/lead-intelligence/worker") as typeof TestModule3;
const { runAlert, receiveIntelligenceAlertStatus } =
  require("../src/lib/lead-intelligence/alerts") as typeof TestModule4;
const { reconcileSmsCosts } =
  require("../src/lib/lead-intelligence/sms-costs") as typeof TestModule5;
const { qualification, normalizePost } =
  require("../src/lib/lead-intelligence/contract") as typeof TestModule6;
const { nextCollectionAt } =
  require("../src/lib/lead-intelligence/collection-policy") as typeof TestModule7;
const { messageCostMicros } =
  require("../src/lib/lead-intelligence/message-cost") as typeof TestModule8;
const { POST: MCP } = require("../app/api/mcp/route") as typeof TestModule9;
const { POST: provision } =
  require("../app/api/admin/agent-integrations/route") as typeof TestModule10;

const url = new URL(process.env["DATABASE_URL"] || "");
assert.equal(url.hostname, "127.0.0.1");
assert(
  ["55475", ...(process.env["CI"] === "true" ? ["5432"] : [])].includes(
    url.port,
  ),
);
assert.equal(url.pathname, "/stonegate_intelligence_test");
assert.equal(process.env["NODE_ENV"], "test");
const db = getDatabasePool(),
  token = randomUUID(),
  origin = "http://localhost:3001";
const group = "https://www.facebook.com/groups/123456789/";
const raw = {
  url: group + "posts/1234567890/",
  inputUrl: group,
  text: "Moving Friday and this couch has not sold. We are in Woodstock.",
  user: { id: "1001", name: "Fictional Resident" },
  time: new Date().toISOString(),
  timeSource: "story",
  topComments: [],
};
const assessment = {
  title: "Moving couch",
  score: 82,
  category: "removal",
  reason: "Removal could help before moving.",
  evidence: raw.text,
  budget: "Unknown",
  suggestedComment: "Do you need the couch removed before your move?",
  uncertainties: ["Confirm access and scope"],
  assessment: {
    signal: "moving_cleanout",
    solutionFit: 82,
    buyingIntent: 0,
    confidence: "medium",
    problem: "Unsold couch before a move",
    possibleHelp: "Possible furniture removal",
    discoveryQuestion: "Do you need it gone before Friday?",
    sourceCommentId: null,
    location: "Woodstock, from the post",
    urgency: "Friday, date needs confirmation",
    serviceScope: "supported",
    channel: "comment",
  },
};
let sends = 0,
  aiCalls = 0,
  starts = 0,
  unknownSend = false,
  unknownStart = false;
const originalFetch = globalThis.fetch;
const messages = new Map<string, { from: string; to: string; body: string }>();
globalThis.fetch = async (input, init) => {
  await Promise.resolve();
  const target =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const body = typeof init?.body === "string" ? init.body : "";
  if (target.startsWith("https://api.apify.com/")) {
    if (target.includes("/actors/") && init?.method === "POST") {
      starts++;
      const p = JSON.parse(body) as Record<string, unknown>;
      assert.equal(
        p["onlyPostsNewerThan"],
        starts === 1 ? "48 hours" : "2 hours",
      );
      assert.equal(p["monitoringMode"], false);
      if (unknownStart) throw Error("simulated lost response");
      return Response.json({
        data: { id: "run12345", defaultDatasetId: "dataset12345" },
      });
    }
    if (target.includes("/actor-runs/"))
      return Response.json({
        data: {
          id: "run12345",
          defaultDatasetId: "dataset12345",
          status: "SUCCEEDED",
          usageTotalUsd: 0.02,
        },
      });
    if (target.includes("/datasets/")) return Response.json([raw]);
  }
  if (target === "http://127.0.0.1:4011/v1/responses") {
    aiCalls++;
    return Response.json({
      status: "completed",
      usage: { input_tokens: 1500, output_tokens: 300 },
      output: [
        {
          content: [{ type: "output_text", text: JSON.stringify(assessment) }],
        },
      ],
    });
  }
  if (target.startsWith("http://127.0.0.1:4155/")) {
    if (init?.method === "POST") {
      sends++;
      const f = new URLSearchParams(body);
      const sid = "SM" + String(sends).padStart(32, "0");
      messages.set(sid, {
        from: f.get("From")!,
        to: f.get("To")!,
        body: f.get("Body")!,
      });
      assert(
        f
          .get("StatusCallback")
          ?.includes("/api/webhooks/twilio/intelligence?alertId="),
      );
      if (unknownSend) throw Error("simulated send accepted but reply lost");
      return Response.json({ sid });
    }
    const sid = target.match(/(SM[0-9a-f]{32})\.json/)?.[1];
    const m = sid ? messages.get(sid) : null;
    assert(m);
    return Response.json({
      sid,
      account_sid: process.env["TWILIO_ACCOUNT_SID"],
      from: m.from,
      to: m.to,
      status: "delivered",
      price: "-0.0249",
      price_unit: "USD",
    });
  }
  throw Error("Unexpected external request " + target);
};
function request(
  path: string,
  body?: unknown,
  key = randomUUID(),
  session = token,
) {
  return new NextRequest(origin + path, {
    method: body ? "POST" : "GET",
    headers: {
      host: "localhost:3001",
      "x-api-key": process.env["ADMIN_API_KEY"]!,
      authorization: "Bearer " + session,
      origin,
      "content-type": "application/json",
      "idempotency-key": key,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function command(body: unknown, key = randomUUID()) {
  if ((body as { operation: string }).operation === "settings") {
    const current = (await (
      await GET(request("/api/admin/lead-intelligence"))
    ).json()) as { settings: { revision: number } };
    body = { ...(body as object), revision: current.settings.revision };
  }
  const r = await POST(request("/api/admin/lead-intelligence", body, key));
  const data = (await r.json()) as {
    data: { contactId: string; salesOpportunityId: string };
  };
  assert.equal(r.status, 200, JSON.stringify(data));
  return data;
}
let ownerId = "";
try {
  await db.query(
    "TRUNCATE intelligence_reviews,intelligence_alerts,intelligence_opportunities,intelligence_runs,intelligence_spend,intelligence_sources,intelligence_settings CASCADE",
  );
  await db.query(
    "INSERT INTO team_roles(name,slug,permissions) VALUES('Owner','owner',ARRAY['*']) ON CONFLICT(slug) DO NOTHING",
  );
  const member = (
    await db.query<{ id: string }>(
      "INSERT INTO team_members(name,role_id) SELECT $1,id FROM team_roles WHERE slug='owner' RETURNING id",
      ["Fictional Jeffrey " + randomUUID()],
    )
  ).rows[0]!;
  ownerId = member["id"];
  await db.query(
    "INSERT INTO team_sessions(team_member_id,session_hash,expires_at) VALUES($1,$2,now()+interval '1 hour')",
    [ownerId, createHash("sha256").update(token).digest("base64url")],
  );
  assert.equal(
    (await GET(new NextRequest(origin + "/api/admin/lead-intelligence")))
      .status,
    401,
  );
  await command({
    operation: "source",
    url: group,
    name: "Fictional Woodstock",
    enabled: true,
  });
  const settings = {
    operation: "settings",
    enabled: true,
    alerts_enabled: true,
    monthly_limit_micros: 50_000_000,
    minimum_score: 70,
    interval_minutes: 360,
    recipient_user_id: ownerId,
    recipient_phone: "+12025550111",
    focus: "Find local moving, cleanout, demolition/debris and referral needs.",
    daily_alert_limit: null,
  };
  await command(settings);
  assert(await collect());
  assert(await collect());
  assert(await collect());
  assert.equal(starts, 1);
  const source = (
    await db.query<{ id: string; url: string }>(
      "SELECT id,url FROM intelligence_sources",
    )
  ).rows[0]!;
  await importPost(WORKSPACE, { id: source["id"], url: group }, raw);
  assert.equal(
    (await db.query("SELECT count(*)::int n FROM intelligence_opportunities"))
      .rows[0]!["n"],
    1,
  );
  assert(await qualify());
  assert.equal(aiCalls, 1);
  assert.equal(await qualify(), false);
  const opportunity = (
    await db.query<OpportunityRow>("SELECT * FROM intelligence_opportunities")
  ).rows[0]!;
  assert.equal(opportunity["score"], 82);
  assert.equal(opportunity["qualification"]!.assessment!.buyingIntent, 0);
  await Promise.all([runAlert(), runAlert()]);
  assert.equal(sends, 1);
  const alert = (await db.query<AlertRow>("SELECT * FROM intelligence_alerts"))
    .rows[0]!;
  assert(alert["body"].includes(raw.url));
  assert(alert["body"].includes(assessment.suggestedComment));
  assert(
    alert["body"].includes(
      "/team/sales/intelligence?opportunity=" + opportunity["id"],
    ),
  );
  await receiveIntelligenceAlertStatus(alert["id"], {
    AccountSid: process.env["TWILIO_ACCOUNT_SID"]!,
    MessageSid: alert["provider_sid"],
    MessageStatus: "delivered",
    From: process.env["TWILIO_FROM"]!,
    To: "+12025550111",
  });
  await reconcileSmsCosts();
  await reconcileSmsCosts();
  assert.equal(sends, 1);
  assert.equal(
    Number(
      (
        await db.query(
          "SELECT actual_micros FROM intelligence_spend WHERE id=$1",
          [alert["spend_id"]],
        )
      ).rows[0]!["actual_micros"],
    ),
    24900,
  );
  console.log(
    "PASS public import -> AI -> Jeffrey alert links/draft -> delivered -> actual cost; concurrent duplicate suppression",
  );

  const reviewKey = randomUUID();
  const review = {
    operation: "review",
    id: opportunity["id"],
    revision: opportunity["revision"],
    status: "reviewed",
    draft: "A reviewed natural comment",
    notes: "Fictional acceptance",
  };
  await command(review, reviewKey);
  await command(review, reviewKey);
  assert.equal(
    (await db.query("SELECT count(*)::int n FROM intelligence_reviews"))
      .rows[0]!["n"],
    1,
  );
  const conflict = await POST(
    request("/api/admin/lead-intelligence", {
      ...review,
      notes: "stale write",
    }),
  );
  assert.equal(conflict.status, 409);
  const before = (
    await db.query(
      "SELECT (SELECT count(*) FROM conversation_messages)::int messages,(SELECT count(*) FROM outbox_events)::int events,(SELECT count(*) FROM appointments)::int bookings",
    )
  ).rows[0]!;
  const linked = await command({
    operation: "prospect",
    id: opportunity["id"],
    name: "Fictional Moving Resident",
    email: "fictional-" + randomUUID() + "@example.invalid",
  });
  assert(linked.data.contactId);
  assert(linked.data.salesOpportunityId);
  const repeated = await command({
    operation: "prospect",
    id: opportunity["id"],
    leadId: linked.data.contactId,
  });
  assert.equal(repeated.data.contactId, linked.data.contactId);
  const after = (
    await db.query(
      "SELECT (SELECT count(*) FROM conversation_messages)::int messages,(SELECT count(*) FROM outbox_events)::int events,(SELECT count(*) FROM appointments)::int bookings",
    )
  ).rows[0]!;
  assert.deepEqual(after, before);
  console.log(
    "PASS audited review retry/conflict and CRM linking without messages, outbox sends or booking",
  );

  // Exercise actual MCP protocol and existing owner delegation, not a second connector.
  const grantResponse = await provision(
    request("/api/admin/agent-integrations", {
      action: "create",
      name: "Intelligence fictional test",
      days: 1,
    }),
  );
  assert.equal(grantResponse.status, 200);
  const grant = (await grantResponse.json()) as { id: string; token: string };
  await db.query(
    "UPDATE agent_integrations SET approval_mode='owner_delegated',tools=to_jsonb(ARRAY['owner_api_discover','owner_api_read','owner_api_write']) WHERE id=$1",
    [grant.id],
  );
  async function tool(name: string, args: unknown) {
    const r = await MCP(
      new NextRequest(origin + "/api/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer " + grant.token,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
    );
    const text = await r.text();
    const value = JSON.parse(
      text.startsWith("data:")
        ? text
            .split("\n")
            .find((l: string) => l.startsWith("data:"))!
            .slice(5)
        : text,
    ) as {
      error?: unknown;
      result: { isError?: boolean; content: { type: string; text: string }[] };
    };
    assert(!value.error, JSON.stringify(value));
    assert(!value.result.isError, JSON.stringify(value));
    return JSON.parse(
      value.result.content.find((c: { type: string }) => c.type === "text")!
        .text,
    ) as { operations: unknown[]; status: number; operationId: string };
  }
  const discovery = await tool("owner_api_discover", {
    search: "lead-intelligence",
  });
  assert(discovery.operations.length >= 2);
  const read = await tool("owner_api_read", {
    operation: "GET /api/admin/lead-intelligence",
  });
  assert.equal(read.status, 200);
  const mcpKey = "intelligence-test-" + randomUUID();
  const write = await tool("owner_api_write", {
    operation: "POST /api/admin/lead-intelligence",
    body: {
      operation: "source",
      url: "https://www.facebook.com/groups/987654321/",
      name: "Fictional Canton",
      enabled: false,
    },
    requestKey: mcpKey,
  });
  assert(write.operationId);
  const retry = await tool("owner_api_write", {
    operation: "POST /api/admin/lead-intelligence",
    body: {
      operation: "source",
      url: "https://www.facebook.com/groups/987654321/",
      name: "Fictional Canton",
      enabled: false,
    },
    requestKey: mcpKey,
  });
  assert.equal(retry.operationId, write.operationId);
  console.log("PASS actual MCP discovery/read/write and retry receipt");

  const p = normalizePost(raw, group);
  for (const intent of [0, 10, 50, 100])
    assert.equal(
      qualification(
        {
          ...assessment,
          assessment: { ...assessment.assessment, buyingIntent: intent },
        },
        p,
        true,
      ).score,
      82,
    );
  assert.equal(
    qualification(
      {
        ...assessment,
        assessment: { ...assessment.assessment, confidence: "low" },
      },
      p,
      true,
    ).score,
    59,
  );
  assert.equal(
    qualification(
      {
        ...assessment,
        assessment: { ...assessment.assessment, serviceScope: "outside_scope" },
      },
      p,
      true,
    ).score,
    49,
  );
  assert.throws(() =>
    qualification({ ...assessment, evidence: "Invented source" }, p, true),
  );
  assert.throws(() =>
    qualification(
      {
        ...assessment,
        assessment: { ...assessment.assessment, sourceCommentId: "missing" },
      },
      p,
      true,
    ),
  );
  assert.throws(() =>
    normalizePost(
      { ...raw, url: "https://www.facebook.com/groups/666/posts/123/" },
      group,
    ),
  );
  assert.equal(messageCostMicros(null, "USD"), null);
  assert.equal(messageCostMicros("-0.0249", "USD"), 24900);
  assert.equal(messageCostMicros("0", "USD"), 0);
  assert.equal(messageCostMicros("1", "EUR"), null);
  assert.equal(
    nextCollectionAt(new Date("2026-11-29T13:00:00Z"), 30).toISOString(),
    "2026-11-29T14:00:00.000Z",
  );
  console.log(
    "PASS fit/intent separation, source attribution, scope bounds, price parsing and Eastern scheduling",
  );

  const later = { ...raw, url: group + "posts/5555555555/" };
  await importPost(WORKSPACE, { id: source["id"], url: group }, later);
  await db.query(
    "UPDATE intelligence_opportunities SET qualification_status='completed',qualification=$1::jsonb,score=82,draft=$2 WHERE post_url=$3",
    [JSON.stringify(assessment), assessment.suggestedComment, later.url],
  );
  unknownSend = true;
  await runAlert();
  assert.equal(sends, 2);
  await runAlert();
  assert.equal(sends, 2);
  assert.equal(
    (
      await db.query(
        "SELECT status FROM intelligence_alerts WHERE opportunity_id=(SELECT id FROM intelligence_opportunities WHERE post_url=$1)",
        [later.url],
      )
    ).rows[0]!["status"],
    "unknown",
  );
  unknownStart = true;
  await db.query("UPDATE intelligence_settings SET next_run_at=now()");
  await collect();
  await collect();
  assert.equal(starts, 2);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM intelligence_runs WHERE status='unknown'",
      )
    ).rows[0]!["n"],
    1,
  );
  console.log(
    "PASS uncertain Apify/SMS outcomes held without duplicate paid requests",
  );
  const beforeBudget = { starts, aiCalls, sends };
  await command({ ...settings, monthly_limit_micros: 0 });
  await db.query("UPDATE intelligence_settings SET next_run_at=now()");
  await collect();
  await qualify();
  await runAlert();
  assert.deepEqual({ starts, aiCalls, sends }, beforeBudget);
  const staleSettings = await POST(
    request("/api/admin/lead-intelligence", { ...settings, revision: 1 }),
  );
  assert.equal(staleSettings.status, 409);
  const held = (
    await db.query("SELECT id FROM intelligence_runs WHERE status='unknown'")
  ).rows[0]!;
  const badRecovery = await POST(
    request("/api/admin/lead-intelligence", {
      operation: "recover",
      kind: "collection",
      id: held["id"],
      providerId: "otherRun",
      datasetId: "otherData",
    }),
  );
  assert.equal(badRecovery.status, 422);
  assert.equal(starts, beforeBudget.starts);
  const { access } =
    require("../src/lib/lead-intelligence/service") as typeof TestModule11;
  assert.throws(() =>
    access(
      db,
      {
        workspace: { id: WORKSPACE },
        user: { id: ownerId },
        permissions: {
          authenticated: true,
          source: "team_session",
          principalId: ownerId,
          principalLabel: "Fictional",
          sessionId: null,
          authenticatedAt: null,
          permissions: ["sales.read", "sales.write"],
          role: "dispatcher",
        },
      },
      "admin",
    ),
  );
  console.log(
    "PASS exhausted allowance stops paid work; stale settings and unrelated recovery rejected; owner settings protected",
  );

  const { reserve, transaction } =
    require("../src/lib/lead-intelligence/service") as typeof TestModule11;
  await command({ ...settings, monthly_limit_micros: 50000000 });
  // Move this fixture's earlier holds before the Eastern day boundary, preserving the monthly total.
  await db.query(
    "UPDATE intelligence_spend SET created_at=date_trunc('day',now(),'America/New_York')-interval '1 second'",
  );
  const boundary = (
    await db.query(
      "SELECT date_trunc('day','2026-11-30T16:00:00Z'::timestamptz,'America/New_York') winter,date_trunc('day','2026-07-01T16:00:00Z'::timestamptz,'America/New_York') summer",
    )
  ).rows[0]!;
  assert.equal(
    new Date(boundary["winter"] as string).toISOString(),
    "2026-11-30T05:00:00.000Z",
  );
  assert.equal(
    new Date(boundary["summer"] as string).toISOString(),
    "2026-07-01T04:00:00.000Z",
  );
  const beforeDaily: { dailyUsed: number } = (await (
    await GET(request("/api/admin/lead-intelligence"))
  ).json()) as { dailyUsed: number };
  assert.equal(beforeDaily.dailyUsed, 0);
  const reservations = await Promise.all(
    (["collection", "ai", "sms", "collection"] as const).map((kind) =>
      transaction((d) => reserve(d, WORKSPACE, kind, 500000)),
    ),
  );
  assert.equal(reservations.filter(Boolean).length, 3);
  assert.equal(
    await transaction((d) => reserve(d, WORKSPACE, "ai", 10000)),
    null,
  );
  const daily: { dailyUsed: number; dailyLimit: number } = (await (
    await GET(request("/api/admin/lead-intelligence"))
  ).json()) as { dailyUsed: number; dailyLimit: number };
  assert.equal(daily.dailyUsed, 1.5);
  assert.equal(daily.dailyLimit, 1.5);
  console.log("PASS concurrent daily allowance across all paid lanes");
  await command({ ...settings, enabled: false, alerts_enabled: false });
  assert.equal(await runAlert(), false);
  assert.equal(
    (await GET(request("/api/admin/lead-intelligence?filter=all"))).status,
    200,
  );
  console.log(
    "ALL Lead Intelligence integration checks passed; fictional providers only",
  );
} finally {
  globalThis.fetch = originalFetch;
  await closeDbForTests();
}
