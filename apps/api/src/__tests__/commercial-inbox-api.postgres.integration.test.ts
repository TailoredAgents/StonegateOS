import { createHash, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { eq, sql } from "drizzle-orm";
import {
  getDb,
  closeDbForTests,
  teamMembers,
  contacts,
  partnerAccounts,
  contactContexts,
  conversationThreads,
  conversationMessages,
  auditLogs,
  messageDeliveryEvents,
} from "@/db";
import { CompanyWriteSchema, writeCompany } from "@/lib/company-workspace";
import { setVerifiedRequestActor } from "@/lib/verified-actor-context";
import type { TeamMutationContext } from "@/lib/team-mutation";
const jest = import.meta.jest;
const actualMutation = await import("@/lib/team-mutation");
const memberId = randomUUID();
let allowed = true;
let canQuote = true;
const mockModule = jest.unstable_mockModule as unknown as (
  path: string,
  factory: () => Record<string, unknown>,
) => void;
mockModule("@/lib/permissions", () => ({
  requirePermission: (request: NextRequest, permission?: string) => {
    if (!allowed || (permission === "quotes.write" && !canQuote))
      return Promise.resolve(
        Response.json({ error: "forbidden" }, { status: 403 }),
      );
    setVerifiedRequestActor(request, {
      type: "human",
      id: memberId,
      authMethod: "team_session",
      sessionId: "test",
    });
    return Promise.resolve(null);
  },
}));
mockModule("../../app/api/web/admin", () => ({ isAdminRequest: () => true }));
mockModule("@/lib/team-mutation", () => ({
  ...actualMutation,
  beginTeamMutation: (
    request: NextRequest,
    policy: TeamMutationContext["policy"],
  ) => {
    if (!allowed)
      return Promise.resolve({
        ok: false,
        response: Response.json({ error: "forbidden" }, { status: 403 }),
      });
    const mutation = {
      actor: { id: memberId, type: "human", authMethod: "team_session" },
      principalType: "human",
      policy,
      operationId: randomUUID(),
      correlationId: randomUUID(),
      idempotencyKeyHash: createHash("sha256")
        .update(request.headers.get("Idempotency-Key") ?? randomUUID())
        .digest("hex"),
      expectedVersion: request.headers.get("If-Match")?.replaceAll('"', ""),
      audit: {
        insertSuccess: async (tx, input) => {
          const [audit] = await tx
            .insert(auditLogs)
            .values({
              actorType: "human",
              actorId: memberId,
              action: policy.auditAction,
              entityType: input.entityType,
              entityId: input.entityId,
              meta: input.metadata,
            })
            .returning();
          return {
            auditEventId: audit!.id,
            committedAt: new Date().toISOString(),
          };
        },
      },
    } as TeamMutationContext;
    return Promise.resolve({ ok: true, mutation });
  },
}));
const list = await import("../../app/api/admin/inbox/threads/route");
const clientSearch = await import("../../app/api/admin/contacts/route");
const assignment = await import("../../app/api/admin/inbox/context/route");
const send = await import(
  "../../app/api/admin/inbox/threads/[threadId]/messages/route"
);
const companies = await import(
  "../../app/api/admin/partner-management/v1/companies/route"
);
const retry = await import(
  "../../app/api/admin/inbox/messages/[messageId]/retry/route"
);
const timeline = await import("../../app/api/admin/inbox/timeline/route");
const detail = await import(
  "../../app/api/admin/inbox/threads/[threadId]/route"
);
const req = (path: string, body?: unknown, key = randomUUID()) =>
  new NextRequest(`http://localhost${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
let accountId: string,
  contactId: string,
  residential: string,
  commercial: string,
  unassigned: string,
  billing: string,
  messages: string[];
beforeAll(async () => {
  await getDb()
    .insert(teamMembers)
    .values({ id: memberId, name: "Inbox context test" });
  const c = await getDb().transaction((tx) =>
    writeCompany(
      tx,
      memberId,
      CompanyWriteSchema.parse({
        action: "create",
        name: `Inbox API ${randomUUID()}`,
      }),
      undefined,
    ),
  );
  accountId = c.accountId;
  contactId = randomUUID();
  await getDb()
    .insert(contacts)
    .values({
      id: contactId,
      firstName: "Context",
      lastName: "Test",
      phone: null,
      email: `${contactId}@example.invalid`,
      source: "manual",
    });
  await getDb()
    .insert(contactContexts)
    .values([
      { contactId, kind: "residential" },
      { contactId, kind: "partners", partnerAccountId: accountId },
    ])
    .onConflictDoNothing();
  residential = randomUUID();
  commercial = randomUUID();
  unassigned = randomUUID();
  billing = randomUUID();
  await getDb()
    .insert(conversationThreads)
    .values([
      {
        id: residential,
        contactId,
        channel: "sms",
        inboxSegment: "residential",
      },
      {
        id: commercial,
        contactId,
        channel: "sms",
        inboxSegment: "partners",
        partnerAccountId: accountId,
      },
      { id: unassigned, contactId, channel: "sms", inboxSegment: "unassigned" },
      {
        id: billing,
        contactId,
        channel: "web",
        partnerAccountId: accountId,
        staffScope: "partner_billing",
        portalVisible: true,
      },
    ]);
  messages = [randomUUID(), randomUUID()];
  await getDb()
    .insert(conversationMessages)
    .values([
      {
        id: randomUUID(),
        threadId: residential,
        channel: "sms",
        direction: "inbound",
        body: "Residential secret",
      },
      {
        id: randomUUID(),
        threadId: commercial,
        channel: "sms",
        direction: "inbound",
        body: "Company secret",
      },
      {
        id: messages[0]!,
        threadId: unassigned,
        channel: "sms",
        direction: "inbound",
        body: "Uncertain one",
        mediaUrls: ["https://example.invalid/attachment.jpg"],
      },
      {
        id: messages[1]!,
        threadId: unassigned,
        channel: "sms",
        direction: "inbound",
        body: "Uncertain two",
      },
      {
        id: randomUUID(),
        threadId: billing,
        channel: "web",
        direction: "inbound",
        body: "Restricted billing",
      },
    ]);
  await getDb().insert(messageDeliveryEvents).values({
    messageId: messages[0]!,
    status: "delivered",
    provider: "fixture",
  });
});
afterAll(async () => closeDbForTests());
it("finds business quote clients without changing residential search or permissions", async () => {
  const id = randomUUID();
  const name = `Quote-${id}`;
  await getDb().insert(contacts).values({
    id,
    firstName: name,
    lastName: "Client",
    company: "Business quote fixture",
    source: "commercial_company",
    partnerAccountId: accountId,
  });
  const path = `/api/admin/contacts?q=${name}`;
  const ordinary = await clientSearch.GET(req(path));
  expect(ordinary.status).toBe(200);
  expect((await ordinary.json() as { contacts: unknown[] }).contacts).toEqual([]);
  const quote = await clientSearch.GET(req(`${path}&purpose=quote`));
  expect(quote.status).toBe(200);
  expect((await quote.json() as { contacts: Array<{ id: string }> }).contacts.map(c => c.id)).toEqual([id]);
  canQuote = false;
  try {
    expect((await clientSearch.GET(req(`${path}&purpose=quote`))).status).toBe(403);
  } finally {
    canQuote = true;
  }
});
it("defaults old clients to residential and scopes searches, counters and timelines", async () => {
  const r = await list.GET(
    req(`/api/admin/inbox/threads?contactId=${contactId}`),
  );
  expect(r.status).toBe(200);
  const p = (await r.json()) as { threads: Array<{ id: string }> };
  expect(p.threads.map((t: { id: string }) => t.id)).toContain(residential);
  expect(
    p.threads.some((t: { id: string }) =>
      [commercial, unassigned, billing].includes(t.id),
    ),
  ).toBe(false);
  const partner = await list.GET(
    req(`/api/admin/inbox/threads?segment=partners&accountId=${accountId}`),
  );
  expect(partner.status).toBe(200);
  const pp = (await partner.json()) as {
    threads: Array<{ id: string }>;
    segmentCounts: { partners: number };
  };
  expect(pp.threads.map((t: { id: string }) => t.id)).toContain(commercial);
  expect(pp.threads.map((t: { id: string }) => t.id)).not.toContain(billing);
  expect(pp.segmentCounts.partners).toBeGreaterThan(0);
  const t = await timeline.GET(
    req(`/api/admin/inbox/timeline?contactId=${contactId}&segment=residential`),
  );
  expect(t.status).toBe(200);
  expect(JSON.stringify(await t.json())).not.toContain("Company secret");
});
it("preserves prospect filters without exposing a prospect's residential or unassigned messages", async () => {
  const [originalAccount] = await getDb()
    .select()
    .from(partnerAccounts)
    .where(eq(partnerAccounts.id, accountId));
  await getDb()
    .update(partnerAccounts)
    .set({
      status: "imported",
      source: "outbound:update-test",
      sourceCampaign: "update-test",
      segment: "property_manager",
    })
    .where(eq(partnerAccounts.id, accountId));
  await getDb()
    .update(contacts)
    .set({ partnerAccountId: accountId })
    .where(eq(contacts.id, contactId));
  const query = `scope=outbound&campaign=update-test&segment=property_manager&contactId=${contactId}`;
  try {
    const response = await list.GET(req(`/api/admin/inbox/threads?${query}`));
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      threads: Array<{ id: string }>;
    };
    expect(payload.threads.map((thread: { id: string }) => thread.id)).toEqual([
      commercial,
    ]);
    const history = await timeline.GET(
      req(`/api/admin/inbox/timeline?${query}`),
    );
    expect(history.status).toBe(200);
    const historyPayload = (await history.json()) as {
      threads: Array<{ id: string }>;
    };
    expect(
      historyPayload.threads.map((thread: { id: string }) => thread.id),
    ).toEqual([commercial]);
    expect(JSON.stringify(historyPayload)).not.toContain("Residential secret");
    expect(JSON.stringify(historyPayload)).not.toContain("Uncertain one");
    for (const threadId of [residential, unassigned, billing]) {
      const hidden = await detail.GET(
        req(`/api/admin/inbox/threads/${threadId}?scope=outbound`),
        { params: Promise.resolve({ threadId }) },
      );
      expect(hidden.status).toBe(404);
    }
    const mismatch = await list.GET(
      req(
        `/api/admin/inbox/threads?${query.replace("property_manager", "other")}`,
      ),
    );
    const mismatchPayload = (await mismatch.json()) as {
      threads: Array<{ id: string }>;
    };
    expect(mismatchPayload.threads).toEqual([]);
  } finally {
    await getDb()
      .update(contacts)
      .set({ partnerAccountId: null })
      .where(eq(contacts.id, contactId));
    await getDb()
      .update(partnerAccounts)
      .set({
        status: originalAccount!.status,
        source: originalAccount!.source,
        sourceCampaign: originalAccount!.sourceCampaign,
        segment: originalAccount!.segment,
      })
      .where(eq(partnerAccounts.id, accountId));
  }
});

it("rejects permission failures before company creation and assignment", async () => {
  allowed = false;
  try {
    expect(
      (
        await companies.POST(
          req("/api/admin/partner-management/v1/companies", {
            action: "create",
            name: "Forbidden",
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await assignment.POST(
          req("/api/admin/inbox/context", {
            threadId: unassigned,
            segment: "residential",
            messageIds: messages,
          }),
        )
      ).status,
    ).toBe(403);
  } finally {
    allowed = true;
  }
});
it("rejects a stale composer context without enqueueing a send", async () => {
  const r = await send.POST(
    req(`/api/admin/inbox/threads/${commercial}/messages`, {
      body: "Do not send",
      channel: "sms",
      direction: "outbound",
      expectedContactId: contactId,
      expectedSegment: "residential",
      expectedAccountId: null,
    }),
    { params: Promise.resolve({ threadId: commercial }) },
  );
  expect(r.status).toBe(409);
  const found = await getDb().execute(
    sql`select 1 from conversation_messages where thread_id=${commercial}::uuid and body='Do not send'`,
  );
  expect(found).toHaveLength(0);
});
it("assigns selected messages without losing identities, attachments, delivery or audit, and replays retries", async () => {
  const body = {
    threadId: unassigned,
    segment: "partners",
    accountId,
    messageIds: [messages[0]],
    wholeThread: false,
  };
  const key = randomUUID();
  const response = await assignment.POST(
    req("/api/admin/inbox/context", body, key),
  );
  expect(response.status).toBe(200);
  const payload = (await response.json()) as { data: { threadId: string } };
  const target = payload.data.threadId;
  expect(target).not.toBe(unassigned);
  const [m] = await getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.id, messages[0]!));
  expect(m?.threadId).toBe(target);
  expect(m?.mediaUrls).toEqual(["https://example.invalid/attachment.jpg"]);
  const [remaining] = await getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.id, messages[1]!));
  expect(remaining?.threadId).toBe(unassigned);
  expect(
    await getDb()
      .select()
      .from(messageDeliveryEvents)
      .where(eq(messageDeliveryEvents.messageId, messages[0]!)),
  ).toHaveLength(1);
  const replay = await assignment.POST(
    req("/api/admin/inbox/context", body, key),
  );
  expect(replay.status).toBe(200);
  expect(
    ((await replay.json()) as { data: { threadId: string } }).data.threadId,
  ).toBe(target);
  expect(
    (
      await getDb()
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.entityId, target))
    ).some((a) => a.action === "inbox.context.assign"),
  ).toBe(true);
});
it("keeps billing private and refuses stale whole-thread assignments", async () => {
  const forbidden = await assignment.POST(
    req("/api/admin/inbox/context", {
      threadId: billing,
      segment: "residential",
      messageIds: [randomUUID()],
      wholeThread: true,
    }),
  );
  expect(forbidden.status).not.toBe(200);
  const more = randomUUID();
  await getDb().insert(conversationMessages).values({
    id: more,
    threadId: unassigned,
    direction: "inbound",
    channel: "sms",
    body: "Just arrived",
  });
  const stale = await assignment.POST(
    req("/api/admin/inbox/context", {
      threadId: unassigned,
      segment: "residential",
      messageIds: [messages[1]],
      wholeThread: true,
    }),
  );
  expect(stale.status).toBe(409);
});

it("replays a company creation retry with the same company identity", async () => {
  const key = randomUUID(),
    body = { action: "create", name: `Idempotent company ${randomUUID()}` };
  const first = await companies.POST(
    req("/api/admin/partner-management/v1/companies", body, key),
  );
  expect(first.status).toBe(200);
  const replay = await companies.POST(
    req("/api/admin/partner-management/v1/companies", body, key),
  );
  expect(replay.status).toBe(200);
  expect(
    ((await replay.json()) as { data: { accountId: string } }).data.accountId,
  ).toBe(
    ((await first.json()) as { data: { accountId: string } }).data.accountId,
  );
});
it("queues a normal commercial SMS without portal messaging or residential follow-ups", async () => {
  const response = await send.POST(
    req(`/api/admin/inbox/threads/${commercial}/messages`, {
      body: "Commercial staff reply",
      channel: "sms",
      direction: "outbound",
      toAddress: "+12025550123",
      expectedContactId: contactId,
      expectedSegment: "partners",
      expectedAccountId: accountId,
    }),
    { params: Promise.resolve({ threadId: commercial }) },
  );
  expect(response.status).toBe(200);
  const rows = await getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.threadId, commercial));
  const message = rows.find((m) => m.body === "Commercial staff reply");
  expect(message?.deliveryStatus).toBe("queued");
  expect(message?.channel).toBe("sms");
});

it("rejects a stale commercial retry before changing its delivery state", async () => {
  const [message] = await getDb()
    .insert(conversationMessages)
    .values({
      threadId: commercial,
      channel: "sms",
      direction: "outbound",
      body: "Retry scope",
      deliveryStatus: "failed",
    })
    .returning();
  const response = await retry.POST(
    req(`/api/admin/inbox/messages/${message!.id}/retry`, {
      expectedSegment: "residential",
      expectedAccountId: null,
    }),
    { params: Promise.resolve({ messageId: message!.id }) },
  );
  expect(response.status).toBe(409);
  const [after] = await getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.id, message!.id));
  expect(after?.deliveryStatus).toBe("failed");
});
