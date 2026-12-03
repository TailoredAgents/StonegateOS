import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import { InboxCallHistorySchema } from "@myst-os/sdk";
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
