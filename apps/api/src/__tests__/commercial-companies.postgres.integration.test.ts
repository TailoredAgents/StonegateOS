import { queueSystemOutboundMessage } from "@/lib/system-outbound";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import {
  getDb,
  closeDbForTests,
  partnerAccounts,
  contacts,
  contactContexts,
  teamMembers,
  conversationThreads,
  conversationMessages,
  properties,
  leads,
} from "@/db";
import {
  CompanyWriteSchema,
  writeCompany,
  companyDirectory,
} from "@/lib/company-workspace";
import {
  chooseContactContext,
  resolveContactContext,
  residentialMessageAllowed,
  canDispatchInContext,
  checkQueuedMessageContext,
  residentialLeadAllowed,
} from "@/lib/commercial-context";
import {
  recordInboundMessage,
  ensureInboxThreadForContactChannel,
} from "@/lib/inbox";

const memberId = randomUUID(),
  otherMemberId = randomUUID(),
  prefix = `Commercial ${randomUUID()}`;
const write = (input: unknown, version?: number, member = memberId) =>
  getDb().transaction((tx) =>
    writeCompany(
      tx,
      member,
      CompanyWriteSchema.parse(input),
      version === undefined ? undefined : String(version),
    ),
  );
beforeAll(async () => {
  await getDb()
    .insert(teamMembers)
    .values([
      { id: memberId, name: "Commercial test employee" },
      { id: otherMemberId, name: "Other commercial employee" },
    ]);
});
afterAll(async () => {
  await closeDbForTests();
});
it("requires a single explicit context rather than guessing from latest activity", () => {
  expect(chooseContactContext([]).inboxSegment).toBe("unassigned");
  expect(
    chooseContactContext([
      { kind: "residential", partnerAccountId: null },
      { kind: "partners", partnerAccountId: randomUUID() },
    ]).inboxSegment,
  ).toBe("unassigned");
});
it("captures a name-only company and activates without portal access, invitation or cadence", async () => {
  const created = await write({
    action: "create",
    name: prefix + " Name only",
  });
  let [company] = await getDb()
    .select()
    .from(partnerAccounts)
    .where(eq(partnerAccounts.id, created.accountId));
  expect(company?.relationshipActive).toBe(false);
  expect(company?.portalAccessEnabled).toBe(false);
  await write(
    { action: "activate", accountId: created.accountId },
    created.revision,
  );
  [company] = await getDb()
    .select()
    .from(partnerAccounts)
    .where(eq(partnerAccounts.id, created.accountId));
  expect(company?.relationshipActive).toBe(true);
  expect(company?.portalAccessEnabled).toBe(false);
  const rows = await getDb().execute(
    sql`select (select count(*) from partner_account_invitations where partner_account_id=${created.accountId}::uuid)::int invitations,(select count(*) from crm_tasks where partner_account_id=${created.accountId}::uuid)::int tasks`,
  );
  expect(rows[0]?.["invitations"]).toBe(0);
  expect(rows[0]?.["tasks"]).toBe(0);
});
it("keeps personal marks independent and preserves shared activity", async () => {
  const c = await write({ action: "create", name: prefix + " Follow up" });
  const [before] = await getDb()
    .select()
    .from(partnerAccounts)
    .where(eq(partnerAccounts.id, c.accountId));
  await write({ action: "followup", accountId: c.accountId, marked: true });
  expect(
    (await companyDirectory(memberId, { q: "", accountId: c.accountId }))
      .items[0]?.["followUp"],
  ).toBe(true);
  expect(
    (await companyDirectory(otherMemberId, { q: "", accountId: c.accountId }))
      .items[0]?.["followUp"],
  ).toBe(false);
  await write(
    { action: "followup", accountId: c.accountId, marked: true },
    undefined,
    otherMemberId,
  );
  await write({ action: "followup", accountId: c.accountId, marked: false });
  expect(
    (await companyDirectory(otherMemberId, { q: "", accountId: c.accountId }))
      .items[0]?.["followUp"],
  ).toBe(true);
  const [after] = await getDb()
    .select()
    .from(partnerAccounts)
    .where(eq(partnerAccounts.id, c.accountId));
  expect(after?.lastTouchAt).toEqual(before?.lastTouchAt);
  expect(after?.companyRevision).toBe(before?.companyRevision);
});
it("rolls back duplicate creation and keeps a single company under concurrent requests", async () => {
  const results = await Promise.allSettled([
    write({ action: "create", name: prefix + " Concurrent" }),
    write({ action: "create", name: prefix + " Concurrent" }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
});
it("links an existing residential person without overwriting identity or moving history", async () => {
  const id = randomUUID();
  const phone =
    "+1202555" + String(Math.floor(Math.random() * 10000)).padStart(4, "0");
  await getDb().insert(contacts).values({
    id,
    firstName: "Dual",
    lastName: "Customer",
    phone,
    phoneE164: phone,
    source: "manual",
  });
  await getDb()
    .insert(contactContexts)
    .values({ contactId: id, kind: "residential" })
    .onConflictDoNothing();
  const residential = await getDb().transaction((tx) =>
    ensureInboxThreadForContactChannel(tx, {
      contactId: id,
      channel: "sms",
      context: { inboxSegment: "residential", partnerAccountId: null },
    }),
  );
  const c = await write({
    action: "create",
    name: prefix + " Dual",
    contactId: id,
    contactName: "Do not overwrite",
  });
  const [person] = await getDb()
    .select()
    .from(contacts)
    .where(eq(contacts.id, id));
  expect(person?.firstName).toBe("Dual");
  expect((await resolveContactContext(getDb(), id)).inboxSegment).toBe(
    "unassigned",
  );
  const business = await getDb().transaction((tx) =>
    ensureInboxThreadForContactChannel(tx, {
      contactId: id,
      channel: "sms",
      context: { inboxSegment: "partners", partnerAccountId: c.accountId },
    }),
  );
  expect(business).not.toBe(residential);
  const inbound = await recordInboundMessage({
    channel: "sms",
    fromAddress: phone,
    body: "Tuesday works",
    providerMessageId: randomUUID(),
  });
  const [held] = await getDb()
    .select()
    .from(conversationThreads)
    .where(eq(conversationThreads.id, inbound.threadId));
  expect(held?.inboxSegment).toBe("unassigned");
  expect(held?.partnerAccountId).toBeNull();
  expect(await residentialMessageAllowed(inbound.messageId)).toBe(false);
  const [original] = await getDb()
    .select()
    .from(conversationThreads)
    .where(eq(conversationThreads.id, residential!));
  expect(original?.inboxSegment).toBe("residential");
});
it("routes known company replies to Partners before activation and keeps archived messages available", async () => {
  const phone =
    "+1202555" + String(Math.floor(Math.random() * 10000)).padStart(4, "0");
  const c = await write({
    action: "create",
    name: prefix + " General office",
    phone,
  });
  const directory = await companyDirectory(memberId, {
    q: "",
    accountId: c.accountId,
  });
  expect(
    (directory.items[0]?.["contacts"] as Array<{ name: string }>)[0]?.name,
  ).toBe("General contact");
  const inbound = await recordInboundMessage({
    channel: "sms",
    fromAddress: phone,
    body: "Please call our office",
    providerMessageId: randomUUID(),
  });
  const [thread] = await getDb()
    .select()
    .from(conversationThreads)
    .where(eq(conversationThreads.id, inbound.threadId));
  expect(thread?.inboxSegment).toBe("partners");
  expect(thread?.partnerAccountId).toBe(c.accountId);
  expect(thread?.portalVisible).toBe(false);
  expect(await residentialMessageAllowed(inbound.messageId)).toBe(false);
  await write(
    { action: "archive", accountId: c.accountId, archived: true },
    c.revision,
  );
  expect(
    (await companyDirectory(memberId, { q: prefix + " General office" })).items,
  ).toHaveLength(0);
  expect(
    await getDb()
      .select()
      .from(conversationMessages)
      .where(eq(conversationMessages.id, inbound.messageId)),
  ).toHaveLength(1);
});
it("rejects stale edits while accepting an independent personal mark", async () => {
  const c = await write({ action: "create", name: prefix + " Revision" });
  await write(
    { action: "note", accountId: c.accountId, note: "Called reception" },
    c.revision,
  );
  await expect(
    write(
      { action: "update", accountId: c.accountId, name: "Stale" },
      c.revision,
    ),
  ).rejects.toThrow("changed");
  await expect(
    write({ action: "followup", accountId: c.accountId, marked: true }),
  ).resolves.toMatchObject({ followUp: true });
});

it("rechecks queued automation while allowing ordinary staff messages", () => {
  for (const segment of ["partners", "unassigned"] as const)
    for (const key of [
      "autoReply",
      "autoFirstTouch",
      "confirmationLoop",
      "salesAutopilot",
      "aiSuggested",
      "followup",
      "automation",
    ])
      expect(canDispatchInContext(segment, { [key]: true })).toBe(false);
  expect(canDispatchInContext("partners", { staff: true })).toBe(true);
  expect(canDispatchInContext("unassigned", { staff: true })).toBe(false);
  expect(canDispatchInContext("residential", { autoReply: true })).toBe(true);
});

it("keeps identity unique across concurrent companies and supports explicit linking", async () => {
  const email = `${randomUUID()}@example.invalid`;
  const results = await Promise.allSettled([
    write({ action: "create", name: prefix + " Contact A", email }),
    write({ action: "create", name: prefix + " Contact B", email }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const people = await getDb()
    .select()
    .from(contacts)
    .where(eq(contacts.email, email));
  expect(people).toHaveLength(1);
  await write({
    action: "create",
    name: prefix + " Contact linked",
    contactId: people[0]!.id,
  });
  expect(
    await getDb().select().from(contacts).where(eq(contacts.email, email)),
  ).toHaveLength(1);
});
it("edits a general contact, selects a primary, and keeps activation through later Outbound status changes", async () => {
  const c = await write({
    action: "create",
    name: prefix + " Contact edits",
    email: `${randomUUID()}@example.invalid`,
  });
  const summary = (
    await companyDirectory(memberId, { q: "", accountId: c.accountId })
  ).items[0]!;
  const contact = (
    summary["contacts"] as Array<{ id: string; updatedAt: string }>
  )[0]!;
  const changed = await write(
    {
      action: "contact-update",
      accountId: c.accountId,
      contactId: contact.id,
      contactVersion: contact.updatedAt,
      contactName: "Casey",
      email: `${randomUUID()}@example.invalid`,
    },
    c.revision,
  );
  await write({ action: "activate", accountId: c.accountId }, changed.revision);
  await getDb()
    .update(partnerAccounts)
    .set({ status: "attempting_contact" })
    .where(eq(partnerAccounts.id, c.accountId));
  const [account] = await getDb()
    .select()
    .from(partnerAccounts)
    .where(eq(partnerAccounts.id, c.accountId));
  expect(account?.relationshipActive).toBe(true);
  expect(account?.portalAccessEnabled).toBe(false);
});
it("applies opt-outs to commercial contacts without requiring a residential lead", async () => {
  const { handleInboundAutoReply } = await import("@/lib/auto-replies");
  const phone =
    "+1202555" + String(Math.floor(Math.random() * 10000)).padStart(4, "0");
  const c = await write({ action: "create", name: prefix + " Opt out", phone });
  const inbound = await recordInboundMessage({
    channel: "sms",
    fromAddress: phone,
    body: "STOP",
    providerMessageId: randomUUID(),
  });
  await handleInboundAutoReply(inbound.messageId);
  const [person] = await getDb()
    .select()
    .from(contacts)
    .where(eq(contacts.id, inbound.contactId));
  expect(person?.doNotContact).toBe(true);
  expect(
    (await companyDirectory(memberId, { q: "", accountId: c.accountId })).items,
  ).toHaveLength(1);
});

it("rechecks persisted context before delivering queued automation and records the block", async () => {
  const c = await write({
    action: "create",
    name: prefix + " Queued automation",
    email: randomUUID() + "@example.invalid",
  });
  const rows = await getDb()
    .select()
    .from(contactContexts)
    .where(eq(contactContexts.partnerAccountId, c.accountId));
  const [thread] = await getDb()
    .insert(conversationThreads)
    .values({
      contactId: rows[0]!.contactId,
      partnerAccountId: c.accountId,
      inboxSegment: "partners",
      channel: "sms",
    })
    .returning();
  const [queued] = await getDb()
    .insert(conversationMessages)
    .values({
      threadId: thread!.id,
      direction: "outbound",
      channel: "sms",
      body: "Old residential nurture",
      metadata: { followup: true },
      deliveryStatus: "queued",
    })
    .returning();
  expect(await checkQueuedMessageContext(queued!.id)).toBe(false);
  expect(await checkQueuedMessageContext(queued!.id)).toBe(false);
  const evidence = await getDb().execute(
    sql`select m.delivery_status,(select count(*) from message_delivery_events e where e.message_id=m.id)::int events,(select count(*) from audit_logs a where a.entity_id=m.id::text and a.action='message.context.blocked')::int audits from conversation_messages m where m.id=${queued!.id}::uuid`,
  );
  expect(evidence[0]).toMatchObject({
    delivery_status: "failed",
    events: 1,
    audits: 1,
  });
  const [staff] = await getDb()
    .insert(conversationMessages)
    .values({
      threadId: thread!.id,
      direction: "outbound",
      channel: "sms",
      body: "Staff reply",
      deliveryStatus: "queued",
    })
    .returning();
  expect(await checkQueuedMessageContext(staff!.id)).toBe(true);
  const [unknownThread] = await getDb()
    .insert(conversationThreads)
    .values({ channel: "sms", inboxSegment: "unassigned" })
    .returning();
  const [unknown] = await getDb()
    .insert(conversationMessages)
    .values({
      threadId: unknownThread!.id,
      direction: "outbound",
      channel: "sms",
      body: "Unresolved",
      deliveryStatus: "queued",
    })
    .returning();
  expect(await checkQueuedMessageContext(unknown!.id)).toBe(false);
});

it("recognizes an explicit residential website lead for a company person and excludes their Outbound lead from nurture", async () => {
  const c = await write({
    action: "create",
    name: prefix + " Website context",
    email: randomUUID() + "@example.invalid",
  });
  const [person] = await getDb()
    .select()
    .from(contactContexts)
    .where(eq(contactContexts.partnerAccountId, c.accountId));
  const [property] = await getDb()
    .insert(properties)
    .values({
      contactId: person!.contactId,
      addressLine1: "1 Fixture Road",
      city: "Atlanta",
      state: "GA",
      postalCode: "30301",
    })
    .returning();
  const [res] = await getDb()
    .insert(leads)
    .values({
      contactId: person!.contactId,
      propertyId: property!.id,
      servicesRequested: [],
      source: "web",
    })
    .returning();
  expect(await residentialLeadAllowed(res!.id)).toBe(true);
  expect(
    (await resolveContactContext(getDb(), person!.contactId)).inboxSegment,
  ).toBe("unassigned");
  const [outbound] = await getDb()
    .insert(leads)
    .values({
      contactId: person!.contactId,
      propertyId: property!.id,
      servicesRequested: [],
      source: "outbound:cold_call",
    })
    .returning();
  expect(await residentialLeadAllowed(outbound!.id)).toBe(false);
});

it("keeps explicit partner transactional notifications separate and deduplicates retries", async () => {
  const c = await write({
    action: "create",
    name: prefix + " Portal transaction",
    email: randomUUID() + "@example.invalid",
  });
  const [association] = await getDb()
    .select()
    .from(contactContexts)
    .where(eq(contactContexts.partnerAccountId, c.accountId));
  const input = {
    contactId: association!.contactId,
    context: {
      inboxSegment: "partners" as const,
      partnerAccountId: c.accountId,
    },
    channel: "email" as const,
    body: "Your portal access update",
    metadata: { partnerPortal: true, kind: "partner.company_join_decision" },
    dedupeKey: "company-transaction:" + randomUUID(),
  };
  const id = await queueSystemOutboundMessage(input);
  expect(id).toBeTruthy();
  expect(await queueSystemOutboundMessage(input)).toBe(id);
  expect(await checkQueuedMessageContext(id!)).toBe(true);
  const rows = await getDb().execute(
    sql`select t.inbox_segment,t.partner_account_id from conversation_messages m join conversation_threads t on t.id=m.thread_id where m.id=${id!}::uuid`,
  );
  expect(rows[0]).toMatchObject({
    inbox_segment: "partners",
    partner_account_id: c.accountId,
  });
  expect(
    await queueSystemOutboundMessage({
      contactId: association!.contactId,
      channel: "sms",
      body: "Unscoped residential follow-up",
    }),
  ).toBeNull();
});

it("uses a verified email reply reference instead of a newer conversation for the same person", async () => {
  const email = randomUUID() + "@example.invalid",
    c = await write({
      action: "create",
      name: prefix + " Verified reply",
      email,
    });
  const [person] = await getDb()
    .select()
    .from(contactContexts)
    .where(eq(contactContexts.partnerAccountId, c.accountId));
  await getDb()
    .insert(contactContexts)
    .values({ contactId: person!.contactId, kind: "residential" });
  const business = await getDb().transaction((tx) =>
    ensureInboxThreadForContactChannel(tx, {
      contactId: person!.contactId,
      channel: "email",
      context: { inboxSegment: "partners", partnerAccountId: c.accountId },
    }),
  );
  const personal = await getDb().transaction((tx) =>
    ensureInboxThreadForContactChannel(tx, {
      contactId: person!.contactId,
      channel: "email",
      context: { inboxSegment: "residential", partnerAccountId: null },
    }),
  );
  const reference = randomUUID();
  await getDb()
    .insert(conversationMessages)
    .values({
      threadId: business!,
      channel: "email",
      direction: "outbound",
      body: "Commercial reference",
      providerMessageId: reference,
      deliveryStatus: "sent",
    });
  await getDb()
    .update(conversationThreads)
    .set({ lastMessageAt: new Date("2099-01-01") })
    .where(eq(conversationThreads.id, personal!));
  const incoming = await recordInboundMessage({
    channel: "email",
    fromAddress: email,
    body: "Reply to the commercial email",
    providerMessageId: randomUUID(),
    replyToProviderMessageId: reference,
  });
  expect(incoming.threadId).toBe(business);
});
