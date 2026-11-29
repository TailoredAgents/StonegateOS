import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import postgres from "postgres";
import { NextRequest } from "next/server";
import { z } from "zod";
import type * as IntegrationRoute from "../app/api/admin/agent-integrations/route";
import type * as PaymentRoute from "../app/api/appointments/[id]/manual-payments/route";
import type * as CandidatesRoute from "../app/api/admin/payments/received/route";
import type * as IntegrationAuth from "../src/lib/agent-integration-auth";
import type * as AgentOperations from "../src/lib/agent-operations";
import type * as ToolCatalog from "../src/lib/agent-tool-catalog";
import type * as Database from "../src/db";
import type * as PaymentCollectionMutation from "../../site/src/app/mobile/payment-collection-mutation";

// App modules are CommonJS under the Next.js workspace. Use its actual module
// boundary instead of relying on Node's version-dependent named-export guesses.
const require = createRequire(import.meta.url);
const { POST: command } =
  require("../app/api/admin/agent-integrations/route") as typeof IntegrationRoute;
const { POST: payment } =
  require("../app/api/appointments/[id]/manual-payments/route") as typeof PaymentRoute;
const { GET: candidates } =
  require("../app/api/admin/payments/received/route") as typeof CandidatesRoute;
const { authenticateIntegration } =
  require("../src/lib/agent-integration-auth") as typeof IntegrationAuth;
const { executeAgentOperation, runCatalogTool } =
  require("../src/lib/agent-operations") as typeof AgentOperations;
const { ToolInputSchema } =
  require("../src/lib/agent-tool-catalog") as typeof ToolCatalog;
const { closeDbForWorkerShutdown } =
  require("../src/db") as typeof Database;
const { parseManualPaymentMutationResult } =
  require("../../site/src/app/mobile/payment-collection-mutation") as typeof PaymentCollectionMutation;

const url = new URL(process.env["DATABASE_URL"] ?? "");
assert(
  url.hostname === "127.0.0.1" && url.pathname === "/stonegate_agent_test",
  "Only the isolated local test database is allowed",
);
const db = postgres(url.toString(), { max: 4, prepare: false });
const base = "http://localhost:3001";
const token = randomUUID();
const suffix = randomUUID().slice(0, 8);
const context = (id: string) => ({ params: Promise.resolve({ id }) });
function request(
  path: string,
  body?: unknown,
  extra: Record<string, string> = {},
  bearer = token,
) {
  return new NextRequest(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "x-api-key": process.env["ADMIN_API_KEY"]!,
      Authorization: `Bearer ${bearer}`,
      Origin: base,
      Host: new URL(base).host,
      "Content-Type": "application/json",
      ...extra,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const grantSchema = z.object({ id: z.string().uuid(), token: z.string() });
const operationSchema = z.object({
  operationId: z.string().uuid(),
  status: z.string(),
  result: z.unknown().optional(),
});
type IdRow = { id: string };
async function listCandidates() {
  const records: IdRow[] = [];
  let after: string | null = null;
  let pages = 0;
  do {
    const response = await candidates(
      request(`/api/admin/payments/received${after ? `?after=${after}` : ""}`),
    );
    assert.equal(response.status, 200);
    const page = z
      .object({
        records: z.array(z.object({ id: z.string() })),
        nextAfter: z.string().nullable(),
      })
      .parse(await response.json());
    records.push(...page.records);
    after = page.nextAfter;
    assert(++pages < 100, "Pagination must terminate");
  } while (after);
  return { records, pages };
}

try {
  await db`insert into team_roles(name,slug,permissions) values('Owner','owner',ARRAY['*']) on conflict(slug) do nothing`;
  const [role] = await db<
    IdRow[]
  >`select id from team_roles where slug='owner'`;
  const [member] = await db<
    IdRow[]
  >`insert into team_members(name,role_id) values(${`Receipt owner ${suffix}`},${role!["id"]}) returning id`;
  const ownerId = String(member!["id"]);
  await db`insert into team_sessions(team_member_id,session_hash,expires_at) values(${ownerId},${createHash("sha256").update(token).digest("base64url")},now()+interval '1 hour')`;
  const phone = `+1202${String(Date.now()).slice(-7)}`;
  const [contact] = await db<
    IdRow[]
  >`insert into contacts(first_name,last_name,phone,phone_e164) values('Receipt','Test', ${phone},${phone}) returning id`;
  const [property] = await db<
    IdRow[]
  >`insert into properties(contact_id,address_line1,city,state,postal_code) values(${contact!["id"]},'1 Test St','Atlanta','GA','30301') returning id`;
  async function job(status = "completed", total = 34000, type = "job") {
    const [row] =
      await db`insert into appointments(contact_id,property_id,type,status,final_total_cents,reschedule_token,start_at,completed_at)
      values(${contact!["id"]},${property!["id"]},${type},${status},${total},${randomUUID()},now()-interval '2 days',${status === "completed" ? new Date() : null}) returning id,updated_at`;
    return {
      id: String(row!["id"]),
      version: (row!["updated_at"] as Date).toISOString(),
      total,
    };
  }
  function confirmation(total = 34000) {
    return {
      clientRequestId: randomUUID(),
      tenderType: "unspecified",
      tipCents: 0,
      acknowledgeReceived: true,
      expectedBalanceCents: total,
      note: "Owner confirms payment was previously received; date and method unknown.",
    };
  }
  async function pay(
    j: Awaited<ReturnType<typeof job>>,
    body = confirmation(j.total),
    key = randomUUID(),
    version = j.version,
    bearer = token,
  ) {
    return payment(
      request(
        `/api/appointments/${j.id}/manual-payments`,
        body,
        { "Idempotency-Key": key, "If-Match": version },
        bearer,
      ),
      context(j.id),
    );
  }
  const first = await job();
  const body = confirmation();
  const key = randomUUID();
  const response = await pay(first, body, key);
  const receipt = parseManualPaymentMutationResult(
    await response.json(),
    first.id,
  );
  assert.equal(response.status, 200, JSON.stringify(receipt));
  assert(receipt?.ok);
  assert.equal(receipt.data.paymentSummary.balanceCents, 0);
  assert.equal(receipt.data.paymentSummary.status, "paid");
  assert.equal(receipt.receipt.actorId, ownerId);
  const repeated = await pay(first, body, key);
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), receipt);
  assert.equal((await pay(first)).status, 409);
  const [saved] =
    await db`select * from payments where appointment_id=${first.id}`;
  assert.equal(saved!["paid_at"], null);
  assert.equal(saved!["captured_at"], null);
  assert.equal(saved!["method"], "unspecified");
  assert.equal(saved!["job_amount_cents"], 34000);
  assert.equal(
    z.object({ receivedAtKnown: z.boolean() }).parse(saved!["metadata"])
      .receivedAtKnown,
    false,
  );
  assert(receipt.receipt.auditEventId);
  const [audit] =
    await db`select action from audit_logs where id=${receipt.receipt.auditEventId}`;
  assert.equal(audit!["action"], "payment.received.confirmed");
  console.log(
    "PASS owner confirmation, real ledger settlement, receipt, unknown dates and replay",
  );

  const concurrent = await job();
  const parallel = await Promise.all([pay(concurrent), pay(concurrent)]);
  assert.deepEqual(parallel.map((r) => r.status).sort(), [200, 409]);
  const [count] =
    await db`select count(*)::int as count from payments where appointment_id=${concurrent.id}`;
  assert.equal(count!["count"], 1);
  const mismatch = await job();
  assert.equal((await pay(mismatch, confirmation(33000))).status, 409);
  assert.equal((await pay(await job("confirmed"))).status, 409);
  assert.equal(
    (await pay(await job("completed", 34000, "in_person_quote"))).status,
    409,
  );
  const [noPayment] =
    await db`select count(*)::int as count from payments where appointment_id=${mismatch.id}`;
  assert.equal(noPayment!["count"], 0);
  console.log(
    "PASS concurrent clicks, stale balance, incomplete jobs and quote exclusions",
  );

  const partial = await job();
  await db`insert into payments(appointment_id,provider,provider_payment_id,amount,job_amount_cents,total_amount_cents,currency,status,canonical_status,provider_status)
    values(${partial.id},'manual',${randomUUID()},10000,10000,10000,'USD','completed','completed','completed')`;
  const remainder = await pay(partial, confirmation(24000));
  const remainderReceipt = parseManualPaymentMutationResult(
    await remainder.json(),
    partial.id,
  );
  assert.equal(remainder.status, 200, JSON.stringify(remainderReceipt));
  assert(remainderReceipt?.ok);
  assert.equal(remainderReceipt.data.jobAmountCents, 24000);
  assert.equal(remainderReceipt.data.paymentSummary.paidTowardJobCents, 34000);
  for (const status of ["launched", "needs_review"]) {
    const unsettled = await job();
    await db`insert into payment_attempts(appointment_id,provider,client_request_id,status,requested_job_amount_cents,expires_at)
      values(${unsettled.id},'square',${randomUUID()},${status},34000,now()+interval '1 hour')`;
    assert.equal((await pay(unsettled)).status, 409);
    const [empty] =
      await db`select count(*)::int as count from payments where appointment_id=${unsettled.id}`;
    assert.equal(empty!["count"], 0);
  }
  console.log(
    "PASS remaining-balance accounting and unresolved provider guards",
  );

  const [crewRole] = await db<
    IdRow[]
  >`insert into team_roles(name,slug,permissions) values(${`Receipt crew ${suffix}`},${`receipt-crew-${suffix}`},ARRAY['payments.collect','payments.manage','payments.read']) returning id`;
  const [crew] = await db<
    IdRow[]
  >`insert into team_members(name,role_id) values('Receipt test crew',${crewRole!["id"]}) returning id`;
  const crewToken = randomUUID();
  await db`insert into team_sessions(team_member_id,session_hash,expires_at) values(${crew!["id"]},${createHash("sha256").update(crewToken).digest("base64url")},now()+interval '1 hour')`;
  assert.equal(
    (
      await pay(
        mismatch,
        confirmation(),
        randomUUID(),
        mismatch.version,
        crewToken,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await candidates(
        request("/api/admin/payments/received", undefined, {}, crewToken),
      )
    ).status,
    403,
  );
  const { records: candidateRows } = await listCandidates();
  assert(!candidateRows.some((row) => row.id === first.id));
  assert(candidateRows.some((row) => row.id === mismatch.id));
  console.log("PASS owner-only batch listing and payment permission boundary");

  const grantResponse = await command(
    request("/api/admin/agent-integrations", {
      action: "create",
      name: `Receipt test ${suffix}`,
      days: 1,
    }),
  );
  assert.equal(grantResponse.status, 200);
  const grant = grantSchema.parse(await grantResponse.json());
  const integration = await authenticateIntegration(
    new Request(`${base}/api/mcp`, {
      headers: { Authorization: `Bearer ${grant.token}` },
    }),
  );
  assert(integration);
  const toolInput = ToolInputSchema.parse({
    params: { id: mismatch.id },
    body: confirmation(),
    expectedVersion: mismatch.version,
    requestKey: `receipt-test-${randomUUID()}`,
  });
  await assert.rejects(
    () => runCatalogTool(integration, "appointment_confirm_payment", toolInput),
    /not granted/,
  );
  assert.equal(
    (
      await command(
        request("/api/admin/agent-integrations", {
          action: "enable_owner_delegation",
          id: grant.id,
        }),
      )
    ).status,
    200,
  );
  await assert.rejects(
    () => runCatalogTool(integration, "appointment_confirm_payment", toolInput),
    /not granted/,
  );
  assert.equal(
    (
      await command(
        request("/api/admin/agent-integrations", {
          action: "enable_financial_actions",
          id: grant.id,
        }),
      )
    ).status,
    200,
  );
  const paid = operationSchema.parse(
    await runCatalogTool(integration, "appointment_confirm_payment", toolInput),
  );
  assert.equal(paid.status, "succeeded", JSON.stringify(paid));
  const again = operationSchema.parse(
    await runCatalogTool(integration, "appointment_confirm_payment", toolInput),
  );
  assert.equal(again.operationId, paid.operationId);
  const auditId = z
    .object({
      body: z.object({
        receipt: z.object({ auditEventId: z.string().uuid() }),
      }),
    })
    .parse(paid.result).body.receipt.auditEventId;
  const [delegatedAudit] =
    await db`select actor_type,auth_method from audit_logs where id=${auditId}`;
  assert.equal(delegatedAudit!["actor_type"], "worker");
  assert.equal(delegatedAudit!["auth_method"], "service");

  const finish = await job("confirmed");
  await db`insert into commission_settings(key) values('default') on conflict(key) do nothing`;
  await db`insert into commission_management_splits(settings_key,member_id,split_bps) values('default',${ownerId},10000)`;
  await db`update appointments set quoted_scope_text='Remove the test sofa' where id=${finish.id}`;
  const completed = operationSchema.parse(
    await runCatalogTool(
      integration,
      "appointment_complete",
      ToolInputSchema.parse({
        params: { id: finish.id },
        expectedVersion: finish.version,
        requestKey: `completion-test-${randomUUID()}`,
        body: {
          status: "completed",
          finalTotalCents: 34000,
          expectedFinalTotalCents: 34000,
          completedAt: new Date(Date.now() - 86400000).toISOString(),
          crewMembers: [{ memberId: ownerId, splitBps: 10000 }],
        },
      }),
    ),
  );
  assert.equal(completed.status, "succeeded", JSON.stringify(completed));
  const [finished] =
    await db`select status from appointments where id=${finish.id}`;
  assert.equal(finished!["status"], "completed");
  const [notPaid] =
    await db`select count(*)::int as count from payments where appointment_id=${finish.id}`;
  assert.equal(notPaid!["count"], 0);
  console.log(
    "PASS delegated completion with known total, crew and time remains separate from payment",
  );

  assert.equal(
    (
      await command(
        request("/api/admin/agent-integrations", {
          action: "require_action_approval",
          id: grant.id,
        }),
      )
    ).status,
    200,
  );
  const pendingJob = await job();
  const pending = operationSchema.parse(
    await runCatalogTool(
      integration,
      "appointment_confirm_payment",
      ToolInputSchema.parse({
        params: { id: pendingJob.id },
        body: confirmation(),
        expectedVersion: pendingJob.version,
        requestKey: `receipt-test-${randomUUID()}`,
      }),
    ),
  );
  assert.equal(pending.status, "pending");
  assert.equal(
    (
      await command(
        request("/api/admin/agent-integrations", {
          action: "disable_financial_actions",
          id: grant.id,
        }),
      )
    ).status,
    200,
  );
  await assert.rejects(
    () => executeAgentOperation(integration, pending.operationId),
    /not granted/,
  );
  console.log(
    "PASS explicit grant, no automatic upgrade, delegated audit, replay and revocation",
  );

  const inserted =
    await db`insert into appointments(contact_id,property_id,type,status,final_total_cents,reschedule_token,start_at)
    select ${contact!["id"]},${property!["id"]},'job','completed',100,gen_random_uuid()::text,now()-interval '3 days' from generate_series(1,105) returning id`;
  const remainingIds = new Set(inserted.map((row) => String(row["id"])));
  const { records, pages } = await listCandidates();
  for (const row of records) remainingIds.delete(row.id);
  assert(pages >= 2);
  assert.equal(remainingIds.size, 0);
  console.log("PASS complete keyset pagination across more than 100 jobs");
} finally {
  await closeDbForWorkerShutdown();
  await db.end();
}
