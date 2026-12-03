import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import {
  staffBookingPrice,
  staffBookingAddress,
  staffBookingConfirmationText,
  InboxCallHistorySchema,
} from "@myst-os/sdk";
import { NextRequest } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import {
  getDb,
  closeDbForTests,
  teamMembers,
  contacts,
  partnerAccounts,
  contactContexts,
  conversationThreads,
  conversationMessages,
  callRecords,
  appointments,
  properties,
  outboxEvents,
  auditLogs,
} from "@/db";
import { setVerifiedRequestActor } from "@/lib/verified-actor-context";
import type { TeamMutationContext } from "@/lib/team-mutation";
const jest = import.meta.jest;
const mutationModule = await import("@/lib/team-mutation");
const auditModule = await import("@/lib/calendar-mutation-audit");
const memberId = randomUUID(),
  residentialId = randomUUID(),
  mixedId = randomUUID(),
  companyId = randomUUID();
const residentialThread = randomUUID(),
  mixedThread = randomUUID(),
  partnerThread = randomUUID(),
  billingThread = randomUUID();
let denied: string | null = null,
  authorized = true,
  failAudit = false;
const mockModule = jest.unstable_mockModule as unknown as (
  path: string,
  factory: () => Record<string, unknown>,
) => void;
mockModule("@/lib/permissions", () => ({
  requirePermission: (request: NextRequest, permission: string) => {
    if (denied === permission)
      return Promise.resolve(
        Response.json({ error: "forbidden" }, { status: 403 }),
      );
    setVerifiedRequestActor(request, {
      type: "human",
      id: memberId,
      authMethod: "team_session",
      sessionId: randomUUID(),
    });
    return Promise.resolve(null);
  },
}));
mockModule("../../app/api/web/admin", () => ({
  isAdminRequest: () => authorized,
}));
mockModule("@/lib/team-mutation", () => ({
  ...mutationModule,
  beginTeamMutation: (
    request: NextRequest,
    policy: TeamMutationContext["policy"],
  ) =>
    Promise.resolve({
      ok: true,
      mutation: {
        actor: { id: memberId, type: "human", authMethod: "team_session" },
        principalType: "human",
        policy,
        operationId: randomUUID(),
        correlationId: randomUUID(),
        expectedVersion: null,
        idempotencyKeyHash: createHash("sha256")
          .update(request.headers.get("Idempotency-Key")!)
          .digest("hex"),
      } as TeamMutationContext,
    }),
}));
mockModule("@/lib/calendar-mutation-audit", () => ({
  ...auditModule,
  insertCalendarMutationSuccessAudit: async (
    ...args: Parameters<typeof auditModule.insertCalendarMutationSuccessAudit>
  ) => {
    if (failAudit && args[1].action === "appointment.booked")
      throw new Error("fixture_audit_failure");
    return auditModule.insertCalendarMutationSuccessAudit(...args);
  },
}));
const callsRoute = await import(
  "../../app/api/admin/inbox/threads/[threadId]/calls/route"
);
const bookingRoute = await import("../../app/api/admin/booking/book/route");
const callStatusRoute = await import(
  "../../app/api/webhooks/twilio/call-status/route"
);
const { createTwilioWebhookSignature } = await import(
  "@/lib/twilio-webhook-auth"
);
const request = (path: string, body?: unknown, key = randomUUID()) =>
  new NextRequest(`http://localhost${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const callPage = (threadId: string, query = "") =>
  callsRoute.GET(
    request(`/api/admin/inbox/threads/${threadId}/calls${query}`),
    { params: Promise.resolve({ threadId }) },
  );

beforeAll(async () => {
  jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(() =>
      Promise.reject(new Error("External network is forbidden in this suite")),
    );
  await getDb()
    .insert(teamMembers)
    .values({ id: memberId, name: "Staff inbox fixture" });
  await getDb()
    .insert(contacts)
    .values([
      {
        id: residentialId,
        firstName: "Residential",
        lastName: "Fixture",
        source: "manual",
      },
      {
        id: mixedId,
        firstName: "Mixed",
        lastName: "Fixture",
        source: "manual",
      },
    ]);
  await getDb().insert(partnerAccounts).values({
    id: companyId,
    name: "Fixture Company",
    normalizedName: companyId,
    source: "outbound:fixture",
    sourceCampaign: "fixture",
  });
  await getDb()
    .insert(contactContexts)
    .values([
      { contactId: mixedId, kind: "residential" },
      { contactId: mixedId, kind: "partners", partnerAccountId: companyId },
    ])
    .onConflictDoNothing();
  await getDb()
    .insert(conversationThreads)
    .values([
      {
        id: residentialThread,
        contactId: residentialId,
        channel: "sms",
        inboxSegment: "residential",
      },
      {
        id: mixedThread,
        contactId: mixedId,
        channel: "sms",
        inboxSegment: "residential",
      },
      {
        id: partnerThread,
        contactId: mixedId,
        channel: "sms",
        inboxSegment: "partners",
        partnerAccountId: companyId,
      },
      {
        id: billingThread,
        contactId: mixedId,
        channel: "web",
        inboxSegment: "partners",
        partnerAccountId: companyId,
        staffScope: "partner_billing",
        portalVisible: true,
      },
    ]);
  for (let i = 0; i < 12; i++)
    await getDb()
      .insert(callRecords)
      .values({
        callSid: `fixture-${randomUUID()}`,
        contactId: residentialId,
        direction: "inbound",
        transcript: `Legacy transcript ${i}`,
        summary: "Legacy summary",
        createdAt: new Date("2026-12-01T12:00:00.123Z"),
        deletedAt: new Date(),
      });
  for (const [threadId, transcript, company] of [
    [mixedThread, "Residential linked transcript", null],
    [partnerThread, "Company linked transcript", companyId],
    [billingThread, "Billing private transcript", companyId],
  ] as const) {
    const sid = `fixture-${randomUUID()}`;
    await getDb().insert(callRecords).values({
      callSid: sid,
      contactId: mixedId,
      callingCompanyId: company,
      direction: "inbound",
      transcript,
    });
    await getDb().insert(conversationMessages).values({
      threadId,
      channel: "call",
      direction: "inbound",
      providerMessageId: sid,
      body: "Call",
    });
  }
  await getDb()
    .insert(callRecords)
    .values({
      callSid: `fixture-${randomUUID()}`,
      contactId: mixedId,
      direction: "inbound",
      transcript: "Ambiguous legacy transcript",
    });
});
afterAll(async () => {
  jest.restoreAllMocks();
  await closeDbForTests();
});
beforeEach(() => {
  denied = null;
  authorized = true;
  failAudit = false;
});

test("an answered inbound call appears in customer search and the inbox without an automatic text", async () => {
  const oldToken = process.env["TWILIO_AUTH_TOKEN"];
  const oldBase = process.env["TWILIO_WEBHOOK_PUBLIC_BASE_URL"];
  process.env["TWILIO_AUTH_TOKEN"] = "local-inbound-fixture-token";
  process.env["TWILIO_WEBHOOK_PUBLIC_BASE_URL"] = "https://api.example.test";
  const callSid = `CA${randomUUID().replaceAll("-", "")}`;
  const phone = `+1202${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
  const path = "/api/webhooks/twilio/call-status?mode=inbound&leg=inbound";
  const fields = {
    CallSid: callSid,
    From: phone,
    To: "+12025550100",
    Direction: "inbound",
    CallStatus: "completed",
    CallDuration: "120",
  };
  const signedRequest = (overrides: Partial<typeof fields> = {}) => {
    const values = { ...fields, ...overrides };
    const form = new FormData();
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return new NextRequest(`https://api.example.test${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Twilio-Signature": createTwilioWebhookSignature({
          authToken: "local-inbound-fixture-token",
          externalUrl: `https://api.example.test${path}`,
          formData: form,
        }),
      },
      body: new URLSearchParams(values),
    });
  };
  try {
    expect((await callStatusRoute.POST(signedRequest())).status).toBe(200);
    expect((await callStatusRoute.POST(signedRequest())).status).toBe(200);
    const found = await getDb()
      .select()
      .from(contacts)
      .where(eq(contacts.phoneE164, phone));
    expect(found).toHaveLength(1);
    const contexts = await getDb()
      .select()
      .from(contactContexts)
      .where(eq(contactContexts.contactId, found[0]!.id));
    expect(contexts.map((c) => c.kind)).toEqual(["residential"]);
    const messages = await getDb()
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.providerMessageId, callSid));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      channel: "call",
      direction: "inbound",
      body: "Incoming call",
    });
    const threads = await getDb()
      .select()
      .from(conversationThreads)
      .where(eq(conversationThreads.id, messages[0]!.threadId));
    expect(threads[0]).toMatchObject({
      contactId: found[0]!.id,
      inboxSegment: "residential",
      status: "open",
    });
    const queued = await getDb()
      .select()
      .from(outboxEvents)
      .where(sql`${outboxEvents.payload}->>'messageId'=${messages[0]!.id}`);
    expect(queued).toHaveLength(0);
    const records = await getDb()
      .select()
      .from(callRecords)
      .where(eq(callRecords.callSid, callSid));
    expect(records).toHaveLength(1);
    expect(records[0]?.contactId).toBe(found[0]!.id);
    const anonymousSid = `CA${randomUUID().replaceAll("-", "")}`;
    expect(
      (
        await callStatusRoute.POST(
          signedRequest({ From: "anonymous", CallSid: anonymousSid }),
        )
      ).status,
    ).toBe(200);
    const anonymous = await getDb()
      .select()
      .from(callRecords)
      .where(eq(callRecords.callSid, anonymousSid));
    expect(anonymous).toHaveLength(1);
    expect(anonymous[0]?.contactId).toBeNull();
  } finally {
    if (oldToken === undefined) delete process.env["TWILIO_AUTH_TOKEN"];
    else process.env["TWILIO_AUTH_TOKEN"] = oldToken;
    if (oldBase === undefined)
      delete process.env["TWILIO_WEBHOOK_PUBLIC_BASE_URL"];
    else process.env["TWILIO_WEBHOOK_PUBLIC_BASE_URL"] = oldBase;
  }
});

test("recent hidden callers are recovered once while commercial identities and existing threads stay intact", async () => {
  const hidden = randomUUID(),
    commercial = randomUUID(),
    visible = randomUUID();
  await getDb()
    .insert(contacts)
    .values(
      [hidden, commercial, visible].map((id) => ({
        id,
        firstName: "Unknown",
        lastName: "Caller",
        source: "inbound_call",
      })),
    );
  await getDb().insert(contactContexts).values({
    contactId: commercial,
    kind: "partners",
    partnerAccountId: companyId,
  });
  await getDb().insert(conversationThreads).values({
    contactId: visible,
    channel: "sms",
    inboxSegment: "residential",
  });
  const hiddenCallSid = `CA${randomUUID().replaceAll("-", "")}`;
  await getDb()
    .insert(callRecords)
    .values(
      [hidden, commercial, visible].map((id) => ({
        callSid:
          id === hidden
            ? hiddenCallSid
            : `CA${randomUUID().replaceAll("-", "")}`,
        contactId: id,
        direction: "inbound",
        mode: "inbound",
        callStatus: "completed",
        callDurationSec: 90,
      })),
    );
  const migration = readFileSync(
    resolve(
      process.cwd(),
      "src/db/migrations/0193_hidden_inbound_call_recovery.sql",
    ),
    "utf8",
  );
  for (let i = 0; i < 2; i++)
    await getDb().transaction(async (tx) => {
      await tx.execute(sql.raw(migration));
    });
  const messages = await getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.providerMessageId, hiddenCallSid));
  expect(messages).toHaveLength(1);
  const threads = await getDb()
    .select()
    .from(conversationThreads)
    .where(
      sql`${conversationThreads.contactId} in (${hidden},${commercial},${visible})`,
    );
  expect(threads.filter((t) => t.contactId === hidden)).toHaveLength(1);
  expect(threads.find((t) => t.contactId === hidden)?.inboxSegment).toBe(
    "residential",
  );
  expect(threads.filter((t) => t.contactId === commercial)).toHaveLength(0);
  expect(
    threads.filter((t) => t.contactId === visible).map((t) => t.channel),
  ).toEqual(["sms"]);
  const queued = await getDb()
    .select()
    .from(outboxEvents)
    .where(sql`${outboxEvents.payload}->>'messageId'=${messages[0]!.id}`);
  expect(queued).toHaveLength(0);
  const log = await getDb().execute(
    sql`select record_id from staff_daily_cleanup_log where change_kind='answered_call_message' and record_id=${messages[0]!.id}::uuid`,
  );
  expect(log).toHaveLength(1);
});

test("call pages retain transcripts after recording expiry and paginate equal timestamps without duplicates", async () => {
  const first = await callPage(residentialThread);
  expect(first.status).toBe(200);
  const one = InboxCallHistorySchema.parse(await first.json());
  expect(one.calls).toHaveLength(10);
  expect(one.nextCursor).toBeTruthy();
  const two = InboxCallHistorySchema.parse(
    await (
      await callPage(
        residentialThread,
        `?cursor=${encodeURIComponent(one.nextCursor ?? "")}`,
      )
    ).json(),
  );
  expect(two.calls).toHaveLength(2);
  expect(two.nextCursor).toBeNull();
  expect(
    new Set([...one.calls, ...two.calls].map((c: { id: string }) => c.id)).size,
  ).toBe(12);
  expect(one.calls[0].transcript).toContain("Legacy transcript");
  expect(
    (
      await callPage(
        mixedThread,
        `?cursor=${encodeURIComponent(one.nextCursor ?? "")}`,
      )
    ).status,
  ).toBe(422);
});
test("call history isolates shared-contact residential, company, billing and ambiguous legacy records", async () => {
  const residential = InboxCallHistorySchema.parse(
    await (await callPage(mixedThread)).json(),
  );
  expect(
    residential.calls.map((c: { transcript: string }) => c.transcript),
  ).toEqual(["Residential linked transcript"]);
  const partner = InboxCallHistorySchema.parse(
    await (await callPage(partnerThread)).json(),
  );
  expect(
    partner.calls.map((c: { transcript: string }) => c.transcript),
  ).toEqual(["Company linked transcript"]);
  expect((await callPage(billingThread)).status).toBe(404);
  expect((await callPage(randomUUID())).status).toBe(404);
  expect(
    (
      await callPage(
        partnerThread,
        "?scope=outbound&campaign=not-this-campaign",
      )
    ).status,
  ).toBe(404);
});
test("call history validates permissions, IDs and cursor queries", async () => {
  for (const permission of ["messages.read", "contacts.read"]) {
    denied = permission;
    expect((await callPage(residentialThread)).status).toBe(403);
  }
  denied = null;
  authorized = false;
  expect((await callPage(residentialThread)).status).toBe(401);
  authorized = true;
  expect((await callPage("bad-id")).status).toBe(422);
  for (const query of [
    "?cursor=garbage",
    "?cursor=a&cursor=b",
    "?unknown=1",
    "?campaign=fixture",
  ])
    expect((await callPage(residentialThread, query)).status).toBe(422);
});
const confirmationPhone = `+1202${String(Math.floor(Math.random() * 10000000)).padStart(7, "0")}`;
const BookingResult = z
  .object({
    ok: z.literal(true),
    appointmentId: z.string().uuid(),
    propertyId: z.string().uuid(),
    version: z.string().datetime(),
    instantQuoteId: z.string().uuid().nullable(),
  })
  .passthrough();
function payload(unit: string) {
  return {
    contactId: residentialId,
    startAt: "2027-01-12T10:00",
    durationMinutes: 60,
    travelBufferMinutes: 30,
    appointmentType: "job",
    services: ["junk_removal"],
    soldByMemberId: memberId,
    assignedAssociateMemberId: memberId,
    source: "staff_booking",
    notes: "Gate code 1234",
    newAddress: {
      addressLine1: "125 Fixture Lane",
      addressLine2: unit,
      city: "Woodstock",
      state: "GA",
      postalCode: "30188",
    },
    bookingDetails: {
      serviceType: "junk_removal",
      source: { type: "team_member", teamMemberId: memberId },
      pricing: { mode: "range", rangeMinCents: 30000, rangeMaxCents: 50000 },
      loadSize: { kind: "quarter_to_half" },
    },
  };
}
test("booking commits the new unit, appointment, notes and one confirmation event; a lost response replays the same result", async () => {
  const input = payload(`Unit ${randomUUID()}`),
    key = randomUUID();
  const first = await bookingRoute.POST(
    request("/api/admin/booking/book", input, key),
  );
  const one = BookingResult.parse(await first.json());
  expect(one).toMatchObject({ ok: true });
  expect(first.status).toBe(200);
  const repeated = await bookingRoute.POST(
    request("/api/admin/booking/book", input, key),
  );
  expect(await repeated.json()).toEqual(one);
  expect(repeated.headers.get("idempotency-replayed")).toBe("true");
  const [property] = await getDb()
    .select()
    .from(properties)
    .where(eq(properties.id, one.propertyId));
  expect(property?.addressLine2).toBe(input.newAddress.addressLine2);
  const booked = await getDb()
    .select()
    .from(appointments)
    .where(eq(appointments.propertyId, one.propertyId));
  expect(booked).toHaveLength(1);
  expect(booked[0]?.soldByMemberId).toBe(memberId);
  const events = await getDb()
    .select()
    .from(outboxEvents)
    .where(
      and(
        eq(outboxEvents.type, "estimate.requested"),
        sql`${outboxEvents.payload}->>'appointmentId'=${one.appointmentId}`,
      ),
    );
  expect(events).toHaveLength(1);
  const audits = await getDb()
    .select()
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, "appointment.booked"),
        eq(auditLogs.entityId, one.appointmentId),
      ),
    );
  expect(audits).toHaveLength(1);
  expect(
    (
      await bookingRoute.POST(
        request("/api/admin/booking/book", { ...input, notes: "Changed" }, key),
      )
    ).status,
  ).toBe(409);
});
test("simultaneous booking retries create only one appointment", async () => {
  const input = payload(`Concurrent ${randomUUID()}`),
    key = randomUUID();
  const results = await Promise.all(
    [1, 2].map(() =>
      bookingRoute.POST(request("/api/admin/booking/book", input, key)),
    ),
  );
  expect(results.some((r) => r.status === 200)).toBe(true);
  expect(results.every((r) => [200, 409].includes(r.status))).toBe(true);
  const replay = BookingResult.parse(
    await (
      await bookingRoute.POST(request("/api/admin/booking/book", input, key))
    ).json(),
  );
  const booked = await getDb()
    .select()
    .from(appointments)
    .where(eq(appointments.propertyId, replay.propertyId));
  expect(booked).toHaveLength(1);
});
test("a failed save rolls back its new address and appointment; the same request can recover", async () => {
  const input = payload(`Rollback ${randomUUID()}`),
    key = randomUUID();
  failAudit = true;
  const failed = await bookingRoute.POST(
    request("/api/admin/booking/book", input, key),
  );
  expect(failed.status).toBe(500);
  expect(
    await getDb()
      .select()
      .from(properties)
      .where(eq(properties.addressLine2, input.newAddress.addressLine2)),
  ).toHaveLength(0);
  failAudit = false;
  const recovered = await bookingRoute.POST(
    request("/api/admin/booking/book", input, key),
  );
  expect(recovered.status).toBe(200);
});
test("quote visits accept a new address without job pricing; invalid or contradictory addresses are rejected", async () => {
  const input = {
    ...payload(`Quote ${randomUUID()}`),
    appointmentType: "in_person_quote",
    services: [],
    bookingDetails: undefined,
  };
  const result = await bookingRoute.POST(
    request("/api/admin/booking/book", input),
  );
  expect(result.status).toBe(200);
  const body = BookingResult.parse(await result.json());
  for (const invalid of [
    { ...input, propertyId: body.propertyId },
    { ...input, newAddress: { ...input.newAddress, postalCode: "" } },
  ])
    expect(
      (await bookingRoute.POST(request("/api/admin/booking/book", invalid)))
        .status,
    ).toBe(422);
});

test("pending-price bookings atomically queue one reviewed confirmation and replay without duplicating it", async () => {
  await getDb()
    .update(contacts)
    .set({ phone: confirmationPhone, phoneE164: confirmationPhone })
    .where(eq(contacts.id, residentialId));
  const base = payload(`Confirmation ${randomUUID()}`);
  const preview = staffBookingConfirmationText({
    localStartAt: base.startAt,
    address: staffBookingAddress(base.newAddress),
    price: staffBookingPrice("pending"),
  });
  const input = {
    ...base,
    bookingDetails: {
      ...base.bookingDetails,
      pricing: { mode: "pending" },
      loadSize: null,
    },
    confirmation: {
      mode: "send",
      channel: "sms",
      recipient: confirmationPhone,
      preview,
    },
  };
  const key = randomUUID();
  const first = await bookingRoute.POST(
    request("/api/admin/booking/book", input, key),
  );
  const result = z
    .object({
      appointmentId: z.string().uuid(),
      confirmationStatus: z.string(),
    })
    .passthrough()
    .parse(await first.json());
  if (first.status !== 200) throw new Error(JSON.stringify(result));
  expect({ status: first.status, result }).toMatchObject({
    status: 200,
    result: { ok: true },
  });
  expect(result.confirmationStatus).toBe("queued");
  expect(
    await (
      await bookingRoute.POST(request("/api/admin/booking/book", input, key))
    ).json(),
  ).toEqual(result);
  const [appointment] = await getDb()
    .select()
    .from(appointments)
    .where(eq(appointments.id, result.appointmentId));
  expect(appointment?.quotedTotalCents).toBeNull();
  expect(appointment?.bookingDetails?.pricing.mode).toBe("pending");
  const messages = await getDb()
    .select()
    .from(conversationMessages)
    .where(
      sql`${conversationMessages.metadata}->>'appointmentId'=${result.appointmentId}`,
    );
  expect(messages).toHaveLength(1);
  expect(messages[0]?.body).toBe(preview);
  expect(messages[0]?.body).not.toContain("Gate code");
  const [event] = await getDb()
    .select()
    .from(outboxEvents)
    .where(
      and(
        eq(outboxEvents.type, "estimate.requested"),
        sql`${outboxEvents.payload}->>'appointmentId'=${result.appointmentId}`,
      ),
    );
  expect(event?.payload).toMatchObject({ staffConfirmation: true });
});
test("silent bookings have no initial confirmation, and stale previews or delivery permissions cannot send", async () => {
  const base = payload(`Silent ${randomUUID()}`);
  const silent = await bookingRoute.POST(
    request("/api/admin/booking/book", {
      ...base,
      confirmation: { mode: "none" },
    }),
  );
  const result = z
    .object({
      appointmentId: z.string().uuid(),
      confirmationStatus: z.string(),
    })
    .passthrough()
    .parse(await silent.json());
  expect(silent.status).toBe(200);
  expect(result.confirmationStatus).toBe("not_requested");
  expect(
    await getDb()
      .select()
      .from(conversationMessages)
      .where(
        sql`${conversationMessages.metadata}->>'appointmentId'=${result.appointmentId}`,
      ),
  ).toHaveLength(0);
  const send = {
    ...base,
    confirmation: {
      mode: "send",
      channel: "sms",
      recipient: confirmationPhone,
      preview: "stale",
    },
  };
  expect(
    (await bookingRoute.POST(request("/api/admin/booking/book", send))).status,
  ).toBe(422);
  denied = "messages.send";
  expect(
    (await bookingRoute.POST(request("/api/admin/booking/book", send))).status,
  ).toBe(403);
  denied = null;
});

test("daily customer scope includes ordinary company conversations while excluding billing, and staff follow-up is independent of marketing", async () => {
  const threadsRoute = await import("../../app/api/admin/inbox/threads/route");
  const threadRoute = await import(
    "../../app/api/admin/inbox/threads/[threadId]/route"
  );
  const path = `/api/admin/inbox/threads?scope=customers&contactId=${mixedId}&queue=all`;
  const response = await threadsRoute.GET(request(path));
  const all = z
    .object({ threads: z.array(z.object({ id: z.string() })) })
    .parse(await response.json());
  expect(response.status).toBe(200);
  expect(all.threads.map((thread: { id: string }) => thread.id).sort()).toEqual(
    [mixedThread, partnerThread].sort(),
  );
  const patched = await threadRoute.PATCH(
    new NextRequest(`http://localhost/api/admin/inbox/threads/${mixedThread}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "set_follow_up",
        followUpAt: "2028-01-01T12:00:00Z",
      }),
    }),
    { params: Promise.resolve({ threadId: mixedThread }) },
  );
  expect(patched.status).toBe(200);
  const waiting = z
    .object({
      threads: z.array(z.object({ id: z.string() })),
      queueCounts: z.object({ waiting: z.number() }),
    })
    .parse(
      await (
        await threadsRoute.GET(
          request(
            `/api/admin/inbox/threads?scope=customers&contactId=${mixedId}&queue=waiting`,
          ),
        )
      ).json(),
    );
  expect(waiting.threads.map((thread: { id: string }) => thread.id)).toEqual([
    mixedThread,
  ]);
  expect(waiting.queueCounts.waiting).toBe(1);
});
test("Messenger echoes persist outgoing history once without inbound automation or cross-account guessing", async () => {
  const { recordFacebookMessageEcho } = await import(
    "@/lib/facebook-message-echo"
  );
  const threadId = randomUUID(),
    providerMessageId = randomUUID();
  await getDb().insert(conversationThreads).values({
    id: threadId,
    contactId: residentialId,
    channel: "dm",
    inboxSegment: "residential",
  });
  await getDb()
    .insert(conversationMessages)
    .values({
      threadId,
      direction: "inbound",
      channel: "dm",
      body: "Fixture enquiry",
      fromAddress: `fixture-psid-${threadId}`,
      toAddress: `fixture-page-${threadId}`,
      provider: "facebook",
      providerMessageId: randomUUID(),
      deliveryStatus: "delivered",
    });
  const input = {
    pageId: `fixture-page-${threadId}`,
    recipientId: `fixture-psid-${threadId}`,
    providerMessageId,
    body: "Fixture staff reply",
    sentAt: new Date(),
    mediaUrls: [],
  };
  expect(await recordFacebookMessageEcho(input)).toBe("recorded");
  expect(await recordFacebookMessageEcho(input)).toBe("duplicate");
  const messages = await getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.providerMessageId, providerMessageId));
  expect(messages).toHaveLength(1);
  expect(messages[0]?.direction).toBe("outbound");
  expect(
    await getDb()
      .select()
      .from(outboxEvents)
      .where(sql`${outboxEvents.payload}->>'messageId'=${messages[0]!.id}`),
  ).toHaveLength(0);
  expect(
    await recordFacebookMessageEcho({
      ...input,
      providerMessageId: randomUUID(),
      recipientId: "unknown-psid",
    }),
  ).toBe("unresolved");
});

test("customer recovery preserves mixed contexts and records reversible opt-out changes", async () => {
  const ordinary = randomUUID(),
    optedOut = randomUUID();
  const ordinaryThread = randomUUID(),
    optedThread = randomUUID(),
    ambiguousThread = randomUUID();
  await getDb()
    .insert(contacts)
    .values([
      {
        id: ordinary,
        firstName: "Recovery",
        lastName: "Fixture",
        source: "sms",
      },
      {
        id: optedOut,
        firstName: "Optout",
        lastName: "Fixture",
        source: "sms",
        doNotContact: true,
      },
    ]);
  await getDb()
    .insert(conversationThreads)
    .values([
      {
        id: ordinaryThread,
        contactId: ordinary,
        inboxSegment: "unassigned",
        channel: "sms",
      },
      {
        id: optedThread,
        contactId: optedOut,
        inboxSegment: "unassigned",
        channel: "sms",
      },
      {
        id: ambiguousThread,
        contactId: mixedId,
        inboxSegment: "unassigned",
        channel: "sms",
      },
    ]);
  await getDb().insert(conversationMessages).values({
    threadId: optedThread,
    channel: "sms",
    direction: "inbound",
    body: "STOP",
  });
  const migration = readFileSync(
    resolve(
      process.cwd(),
      "src/db/migrations/0192_staff_customer_context_recovery.sql",
    ),
    "utf8",
  );
  await getDb().transaction(async (tx) => {
    for (const statement of migration.split("--> statement-breakpoint"))
      await tx.execute(sql.raw(statement));
  });
  const rows = await getDb()
    .select()
    .from(conversationThreads)
    .where(
      sql`${conversationThreads.id} in (${ordinaryThread},${optedThread},${ambiguousThread})`,
    );
  expect(rows.find((row) => row.id === ordinaryThread)?.inboxSegment).toBe(
    "residential",
  );
  expect(rows.find((row) => row.id === ambiguousThread)?.inboxSegment).toBe(
    "unassigned",
  );
  expect(rows.find((row) => row.id === optedThread)).toMatchObject({
    status: "closed",
    closedReason: "do_not_contact",
  });
  const log = await getDb().execute(
    sql`select before_value from staff_daily_cleanup_log where record_id=${optedThread}::uuid and change_kind='confirmed_opt_out'`,
  );
  expect(log[0]?.["before_value"]).toMatchObject({
    status: "open",
    closedReason: null,
  });
  const messages = await getDb()
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.threadId, optedThread));
  expect(messages.map((row) => row.body)).toEqual(["STOP"]);
  const contexts = await import("@/lib/commercial-context");
  expect(await contexts.resolveInboundContactContext(getDb(), mixedId)).toEqual(
    { inboxSegment: "unassigned", partnerAccountId: null },
  );
});
