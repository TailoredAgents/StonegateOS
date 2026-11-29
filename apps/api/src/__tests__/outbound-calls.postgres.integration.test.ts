import { randomUUID, createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  getDb,
  closeDbForTests,
  teamMembers,
  contacts,
  crmTasks,
  teamCallOperations,
  auditLogs,
} from "@/db";
import {
  batchConfigSchema,
  mapBatchHandoff,
  type BatchHandoff,
} from "@/lib/batchdialer";
import {
  persistBatchHandoff,
  processBatchEvent,
  runBatchDialerSync,
} from "@/lib/batchdialer-store";
import {
  prepareCallingSession,
  readCallingSession,
  nextSessionHandoff,
  saveCallOutcome,
  callsWorkspace,
} from "@/lib/outbound-calls";
import { prepareManualCallOperation } from "@/lib/manual-call-operations";
import { handleCallingCustomerStatus } from "@/lib/manual-call-callbacks";
import {
  callingAgentTwiml,
  callingCustomerTwiml,
  callingStatus,
} from "@/lib/outbound-call-webhooks";
import { claimTeamMutationIdempotency } from "@/lib/team-mutation-idempotency";
import type { TeamMutationContext } from "@/lib/team-mutation";
const member = randomUUID(),
  run = String(Date.now());
let seq = 0;
const config = batchConfigSchema.parse({
  campaignIds: ["10"],
  assigneeId: member,
});
function mutation(version: string | null = null): TeamMutationContext {
  return {
    policy: {
      principalTypes: ["human"],
      requiredPermissions: ["outbound.write"],
      risk: "normal",
      requiresIdempotency: true,
      auditAction: "calls.test",
    },
    actor: {
      type: "human",
      id: member,
      role: "owner",
      label: "Calls test",
      sessionId: randomUUID(),
      authMethod: "team_session",
    },
    principalType: "human",
    operationId: randomUUID(),
    correlationId: randomUUID(),
    idempotencyKeyHash: createHash("sha256").update(randomUUID()).digest("hex"),
    expectedVersion: version,
    audit: {
      insertSuccess: async (tx, input) => {
        const [a] = await tx
          .insert(auditLogs)
          .values({
            actorType: "human",
            actorId: member,
            action: "calls.test",
            entityType: input.entityType,
            entityId: input.entityId,
            metadata: {},
          })
          .returning({ id: auditLogs.id });
        return { auditEventId: a!.id, committedAt: new Date().toISOString() };
      },
    },
  };
}
function source(extra: Partial<BatchHandoff> = {}) {
  seq++;
  return {
    ...mapBatchHandoff(
      {
        id: run + seq,
        customerNumber: "4045" + run.slice(-4) + String(seq).padStart(2, "0"),
        disposition: "Ready for owner",
        campaign: { id: 10, name: "Test" },
        contact: { id: run + seq },
        comments: [
          `Business: Calls ${run} ${seq}`,
          "Notes: Owner requested a follow-up",
        ],
      },
      {},
      config,
    )!,
    ...extra,
  };
}
async function ingest(h: BatchHandoff) {
  await persistBatchHandoff(h);
  await processBatchEvent(h.sourceEventId, config);
  const [row] = await getDb().execute(
    sql`select h.* from outbound_call_handoffs h join batchdialer_events e on e.handoff_id=h.id where e.id=${h.sourceEventId}`,
  );
  if (!row) {
    const [e] = await getDb().execute(
      sql`select error from batchdialer_events where id=${h.sourceEventId}`,
    );
    throw new Error(String(e?.["error"]));
  }
  return row;
}
async function prepare(
  h: Record<string, unknown>,
  s: { id: string; version: number },
) {
  const m = mutation(String(s.version)),
    claimed = await claimTeamMutationIdempotency(getDb(), m, {
      route: "calls-test",
      entityType: "calling_session",
      entityId: s.id,
      payload: { task: h["task_id"] },
    });
  if (claimed.kind !== "execute") throw new Error("fixture replay");
  const args = {
    db: getDb(),
    mutation: m,
    claim: claimed.claim,
    contactId: String(h["contact_id"]),
    taskId: String(h["task_id"]),
    requestedAgentMemberId: member,
    callingSession: {
      id: s.id,
      version: String(s.version),
      handoffId: String(h["id"]),
    },
  };
  return { args, result: await prepareManualCallOperation(args) };
}
beforeAll(async () => {
  process.env["OUTBOUND_PHONE_SESSIONS_ENABLED"] = "true";
  process.env["TWILIO_WEBHOOK_PUBLIC_BASE_URL"] = "https://api.example.test";
  await getDb()
    .insert(teamMembers)
    .values({
      id: member,
      name: "Calls integration owner",
      phoneE164: "+16785" + run.slice(-6),
      active: true,
    });
});
afterAll(async () => {
  await closeDbForTests();
});
it("coalesces repeated source events into one business, contact, and handoff", async () => {
  const h = source();
  await persistBatchHandoff(h);
  await Promise.all([
    processBatchEvent(h.sourceEventId, config),
    processBatchEvent(h.sourceEventId, config),
  ]);
  await persistBatchHandoff(h);
  await processBatchEvent(h.sourceEventId, config);
  const rows = await getDb().execute(
    sql`select count(*)::int n from outbound_call_handoffs where source_id=${h.sourceContactId}`,
  );
  expect(rows[0]?.["n"]).toBe(1);
});
it("quarantines incomplete source data without creating CRM identities", async () => {
  const h = source({ business: "", errors: ["Missing business name"] });
  await persistBatchHandoff(h);
  await processBatchEvent(h.sourceEventId, config);
  const [event] = await getDb().execute(
    sql`select state,error from batchdialer_events where id=${h.sourceEventId}`,
  );
  expect(event?.["state"]).toBe("review");
  const links = await getDb().execute(
    sql`select source_id from batchdialer_contact_links where source_id=${h.sourceContactId}`,
  );
  expect(links).toHaveLength(0);
});
it("imports DNC without manufacturing a CRM contact", async () => {
  const h = source({
    kind: "dnc",
    business: "",
    notes: "",
    dncPhones: ["+14045559888"],
    phone: "+14045559888",
    errors: [],
  });
  await persistBatchHandoff(h);
  await processBatchEvent(h.sourceEventId, config);
  const [r] = await getDb().execute(
    sql`select id from outbound_phone_restrictions where phone_e164='+14045559888'`,
  );
  expect(r).toBeDefined();
  expect(
    await getDb()
      .select()
      .from(contacts)
      .where(eq(contacts.phoneE164, "+14045559888")),
  ).toHaveLength(0);
});
it("runs a persistent session; a connected call stays open until its outcome saves", async () => {
  const h = await ingest(source());
  const s = await getDb().transaction((tx) =>
    prepareCallingSession(tx, member, "phone"),
  );
  const agentSid = "CA" + randomUUID().replace(/-/g, "");
  const answer = new FormData();
  answer.set("CallSid", agentSid);
  expect(await callingAgentTwiml(s.agent_request_key, answer)).toContain(
    "<Gather",
  );
  answer.set("Digits", "1");
  const xml = await callingAgentTwiml(s.agent_request_key, answer);
  expect(xml).toContain('endConferenceOnExit="true"');
  expect(xml).toContain('maxParticipants="2"');
  const joined = new FormData();
  joined.set("CallSid", agentSid);
  joined.set("StatusCallbackEvent", "participant-join");
  await callingStatus(s.agent_request_key, "agent", joined);
  const ready = (await readCallingSession(member))!;
  expect(ready.state).toBe("ready");
  expect(await nextSessionHandoff(ready, String(h["id"]))).toBeDefined();
  const { result } = await prepare(h, ready);
  expect(result.kind).toBe("dispatch");
  if (result.kind !== "dispatch") return;
  const op = result.operation,
    sid = "CA" + randomUUID().replace(/-/g, "");
  const customer = new FormData();
  customer.set("CallSid", sid);
  const customerXml = await callingCustomerTwiml(
    op.providerRequestKey,
    customer,
  );
  expect(customerXml).toContain('endConferenceOnExit="false"');
  await handleCallingCustomerStatus({
    db: getDb(),
    requestKey: op.providerRequestKey,
    callSid: sid,
    status: "completed",
    duration: 20,
  });
  await handleCallingCustomerStatus({
    db: getDb(),
    requestKey: op.providerRequestKey,
    callSid: sid,
    status: "completed",
    duration: 20,
  });
  const [task] = await getDb()
    .select()
    .from(crmTasks)
    .where(eq(crmTasks.id, String(h["task_id"])));
  expect(task?.status).toBe("open");
  const wrapup = (await readCallingSession(member))!;
  expect(wrapup.state).toBe("wrapup");
  expect(wrapup.agent_call_sid).toBe(agentSid);
  const output = await getDb().transaction((tx) =>
    saveCallOutcome(tx, mutation(String(h["version"])), String(h["task_id"]), {
      operationId: op.id,
      disposition: "interested",
      notes: "Send a quote",
      nextStep: "quote",
    }),
  );
  expect(output.saved).toBe(true);
  const [next] = await getDb()
    .select()
    .from(crmTasks)
    .where(eq(crmTasks.id, output.nextTaskId!));
  expect(next?.title).toMatch(/^Prepare quote/);
  expect(next?.partnerAccountId).toBe(h["company_id"]);
  await expect(
    getDb().transaction((tx) =>
      saveCallOutcome(
        tx,
        mutation(String(h["version"])),
        String(h["task_id"]),
        {
          operationId: op.id,
          disposition: "interested",
          notes: "Send a quote",
          nextStep: "quote",
        },
      ),
    ),
  ).rejects.toThrow(/already saved/);
  expect((await readCallingSession(member))?.state).toBe("ready");
  const data = await callsWorkspace(member);
  expect(data.nextSteps.some((t) => t["id"] === output.nextTaskId)).toBe(true);
  const [record] = await getDb().execute(
    sql`select calling_company_id,calling_operation_id from call_records where call_sid=${sid}`,
  );
  expect(record?.["calling_company_id"]).toBe(h["company_id"]);
});
it("allows one winner when two windows try to dispatch at once", async () => {
  const h = await ingest(source()),
    s = (await readCallingSession(member))!;
  const outcomes = await Promise.allSettled([prepare(h, s), prepare(h, s)]);
  expect(outcomes.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  const [op] = await getDb()
    .select()
    .from(teamCallOperations)
    .where(eq(teamCallOperations.taskId, String(h["task_id"])));
  expect(op).toBeDefined();
  await handleCallingCustomerStatus({
    db: getDb(),
    requestKey: op!.providerRequestKey,
    callSid: "CA" + randomUUID().replace(/-/g, ""),
    status: "no-answer",
    duration: 0,
  });
  await getDb().transaction((tx) =>
    saveCallOutcome(tx, mutation(String(h["version"])), String(h["task_id"]), {
      operationId: op!.id,
      disposition: "wrong_number",
      notes: "Incorrect contact",
    }),
  );
  const [contact] = await getDb()
    .select()
    .from(contacts)
    .where(eq(contacts.id, String(h["contact_id"])));
  expect(contact?.doNotContact).toBe(false);
  const [restriction] = await getDb().execute(
    sql`select reason from outbound_phone_restrictions where contact_id=${String(h["contact_id"])}::uuid`,
  );
  expect(restriction?.["reason"]).toBe("wrong_number");
});

it("preserves number suppression even when handoff validation fails", async () => {
  const h = source({ business: "", errors: ["Missing business name"] });
  h.dncPhones = [h.phone!];
  await persistBatchHandoff(h);
  await processBatchEvent(h.sourceEventId, config);
  const [r] = await getDb().execute(
    sql`select id from outbound_phone_restrictions where phone_e164=${h.phone}`,
  );
  expect(r).toBeDefined();
});
it("does not reopen a completed task on old source edits; new handoffs require review", async () => {
  const h = source(),
    row = await ingest(h);
  await getDb().execute(
    sql`update crm_tasks set status='completed' where id=${String(row["task_id"])}::uuid`,
  );
  await persistBatchHandoff({ ...h, notes: "Late edit" });
  await processBatchEvent(h.sourceEventId, config);
  const workspace = await callsWorkspace(member);
  expect(workspace.items.some((i) => i["id"] === row["id"])).toBe(false);
  const newer = { ...h, sourceEventId: h.sourceEventId + "1" };
  await persistBatchHandoff(newer);
  await processBatchEvent(newer.sourceEventId, config);
  const [e] = await getDb().execute(
    sql`select state from batchdialer_events where id=${newer.sourceEventId}`,
  );
  expect(e?.["state"]).toBe("review");
});
it("quarantines shared-number matches with conflicting company context", async () => {
  const h = source();
  await ingest(h);
  const other = source({ phone: h.phone });
  await persistBatchHandoff(other);
  await processBatchEvent(other.sourceEventId, config);
  const [e] = await getDb().execute(
    sql`select state,error from batchdialer_events where id=${other.sourceEventId}`,
  );
  expect(e?.["state"]).toBe("review");
  expect(e?.["error"]).toMatch(/company match/);
});
it("keeps future callbacks out of dialing and suppresses a restricted number at connect time", async () => {
  const h = await ingest(
    source({
      kind: "callback",
      callbackAt: new Date(Date.now() + 86400000).toISOString(),
    }),
  );
  const s = (await readCallingSession(member))!;
  expect(await nextSessionHandoff(s, String(h["id"]))).toBeUndefined();
  const sourceLead = source(),
    lead = await ingest(sourceLead);
  const { result } = await prepare(lead, s);
  expect(result.kind).toBe("dispatch");
  if (result.kind !== "dispatch") return;
  await getDb().execute(
    sql`insert into outbound_phone_restrictions(phone_e164,reason,source) values(${sourceLead.phone},'dnc','test')`,
  );
  const form = new FormData(),
    sid = "CA" + randomUUID().replace(/-/g, "");
  form.set("CallSid", sid);
  expect(
    await callingCustomerTwiml(result.operation.providerRequestKey, form),
  ).toBe("<Response><Hangup/></Response>");
  await handleCallingCustomerStatus({
    db: getDb(),
    requestKey: result.operation.providerRequestKey,
    callSid: sid,
    status: "completed",
    duration: 0,
  });
  await getDb().transaction((tx) =>
    saveCallOutcome(
      tx,
      mutation(String(lead["version"])),
      String(lead["task_id"]),
      {
        operationId: result.operation.id,
        disposition: "dnc",
        notes: "Confirmed suppression",
      },
    ),
  );
});
it("persists a page before advancing its cursor and resumes safely after throttling", async () => {
  const syncConfig = { ...config, campaignIds: ["77"] },
    h = source();
  let throttled = true,
    secondPage = false;
  const raw = {
    id: h.sourceEventId,
    contact: { id: h.sourceContactId },
    campaign: { id: 77 },
    disposition: "Ready for owner",
    customerNumber: h.phone,
    comments: ["Business: " + h.business, "Notes: Return call"],
  };
  const realFetch = globalThis.fetch;
  process.env["BATCHDIALER_API_KEY"] = "fixture";
  process.env["BATCHDIALER_INTAKE_ENABLED"] = "true";
  globalThis.fetch = (input) => {
    const u = new URL(input instanceof Request ? input.url : input.toString());
    if (u.pathname.endsWith("/v2/cdrs")) {
      if (u.searchParams.get("next_page") === "page2") {
        secondPage = true;
        if (throttled)
          return Promise.resolve(
            new Response("{}", {
              status: 429,
              headers: { "Retry-After": "120" },
            }),
          );
        return Promise.resolve(Response.json({ items: [raw], nextPage: null }));
      }
      return Promise.resolve(
        Response.json({ items: [raw], nextPage: "page2" }),
      );
    }
    if (u.pathname.endsWith("/contacts"))
      return Promise.resolve(Response.json([]));
    return Promise.resolve(
      Response.json({
        id: h.sourceContactId,
        customfields: { company: h.business },
      }),
    );
  };
  try {
    await getDb().execute(
      sql`update batchdialer_integration set config=${JSON.stringify(syncConfig)}::jsonb,verified_at=now(),cursor='{}',lease_until=null,next_poll_at=null where id='stonegate'`,
    );
    await runBatchDialerSync();
    const [integration] = await getDb().execute(
      sql`select cursor,last_error from batchdialer_integration`,
    );
    expect(integration?.["last_error"]).toBe("rate_limited");
    expect((integration?.["cursor"] as { nextPage: string }).nextPage).toBe(
      "page2",
    );
    expect(
      (
        await getDb().execute(
          sql`select id from batchdialer_events where id=${h.sourceEventId}`,
        )
      ).length,
    ).toBe(1);
    throttled = false;
    secondPage = false;
    await getDb().execute(
      sql`update batchdialer_integration set next_poll_at=null`,
    );
    await runBatchDialerSync();
    expect(secondPage).toBe(true);
    const rows = await getDb().execute(
      sql`select id from outbound_call_handoffs where source_id=${h.sourceContactId}`,
    );
    expect(rows).toHaveLength(1);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env["BATCHDIALER_API_KEY"];
    delete process.env["BATCHDIALER_INTAKE_ENABLED"];
  }
});
it("promotes a late VA callback edit while preserving a single handoff", async () => {
  const h = source(),
    initial = await ingest(h),
    callbackAt = new Date(Date.now() + 86400000).toISOString();
  await persistBatchHandoff({ ...h, kind: "callback", callbackAt });
  await processBatchEvent(h.sourceEventId, config);
  const [row] = await getDb().execute(
    sql`select h.id,h.kind,t.due_at from outbound_call_handoffs h join crm_tasks t on t.id=h.task_id where h.id=${String(initial["id"])}::uuid`,
  );
  expect(row?.["kind"]).toBe("callback");
  expect(new Date(String(row?.["due_at"])).toISOString()).toBe(callbackAt);
});
