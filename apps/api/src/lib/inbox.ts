import {
  contextCondition,
  resolveContactContext,
  resolveInboundContactContext,
  type CommercialContext,
} from "./commercial-context";
import { and, desc, eq, ilike, isNotNull, isNull, or, sql } from "drizzle-orm";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import {
  contacts,
  conversationMessages,
  conversationParticipants,
  conversationThreads,
  crmPipeline,
  crmTasks,
  getDb,
  leadAutomationStates,
  leads,
  messageDeliveryEvents,
  outboxEvents
} from "@/db";
import { genericInboxThreadScopeCondition } from "@/lib/inbox-staff-scope";
import { recordAuditEvent } from "@/lib/audit";
import { isMediaAutoImportEnabled } from "@/lib/feature-flags";
import { getDefaultSalesAssigneeMemberId } from "@/lib/sales-scorecard";
import { recordCampaignInbound } from "@/lib/sms-campaign-dispatch";

export type InboundChannel = "sms" | "email" | "dm" | "call" | "web";

export type InboxThreadChannel = InboundChannel;

export type InboundMessageInput = {
  channel: InboundChannel;
  body: string;
  subject?: string | null;
  fromAddress: string;
  toAddress?: string | null;
  provider?: string | null;
  providerMessageId?: string | null;
  mediaUrls?: string[];
  metadata?: Record<string, unknown> | null;
  receivedAt?: Date;
  senderName?: string | null;
  context?: CommercialContext;
  replyToProviderMessageId?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  // Answered-call receipts make callers visible without triggering an SMS reply.
  notifyAutomation?: boolean;
};

type ContactMatch = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  phoneE164: string | null;
};

type DatabaseClient = ReturnType<typeof getDb>;
type TransactionExecutor = Parameters<DatabaseClient["transaction"]>[0] extends (tx: infer Tx) => Promise<unknown>
  ? Tx
  : never;
type DbExecutor = DatabaseClient | TransactionExecutor;

function parseEmailAddress(value: string): { email: string; name: string | null } {
  const trimmed = value.trim();
  const match = /^(.*)<([^>]+)>$/.exec(trimmed);
  if (match) {
    const name = match[1]?.trim().replace(/^"|"$/g, "") ?? "";
    const email = match[2]?.trim().toLowerCase() ?? "";
    return { email, name: name.length > 0 ? name : null };
  }

  return { email: trimmed.toLowerCase(), name: null };
}

function normalizeName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/);
  const firstName = parts.shift() ?? "Unknown";
  const lastName = parts.join(" ") || "Contact";
  return { firstName, lastName };
}

const NAME_FIELD_STOPWORDS = new Set([
  "phone",
  "number",
  "email",
  "zip",
  "code",
  "address",
  "city",
  "state"
]);

const GENERIC_NON_NAME_VALUES = new Set([
  "interested",
  "interest",
  "hi",
  "hello",
  "hey",
  "yo",
  "ok",
  "okay",
  "yes",
  "yep",
  "yeah",
  "thanks",
  "thank you",
  "need help",
  "help",
  "pricing",
  "price",
  "quote",
  "estimate",
  "info",
  "information",
  "book",
  "booking",
  "schedule",
  "call",
  "text",
  "message"
]);

function sanitizeNameCandidate(value: string): string | null {
  const cleaned = value
    .replace(/\r\n/g, "\n")
    .replace(/[^\p{L}\p{N}\s'’\-–]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;
  const lowered = cleaned.toLowerCase();
  if (lowered.includes("stonegate")) return null;
  if (lowered.includes("@")) return null;
  if (GENERIC_NON_NAME_VALUES.has(lowered)) return null;

  const tokens = cleaned.split(" ").filter(Boolean);
  if (tokens.some((token) => ["i", "im", "i'm", "i’m"].includes(token.toLowerCase()))) {
    return null;
  }
  while (tokens.length > 0 && NAME_FIELD_STOPWORDS.has(tokens[tokens.length - 1]!.toLowerCase())) {
    tokens.pop();
  }
  if (tokens.length === 0) return null;

  if (tokens.length > 4) return null;
  if (tokens.length === 1 && GENERIC_NON_NAME_VALUES.has(tokens[0]!.toLowerCase())) return null;

  const looksLikeName = tokens.every((part) => /^[A-Za-z][A-Za-z'’\-–]{0,25}$/.test(part));
  if (!looksLikeName) return null;

  const normalized = tokens.join(" ").trim();
  return normalized.length > 1 ? normalized : null;
}

function normalizePhone(input: string): { raw: string; e164: string } {
  const phone = parsePhoneNumberFromString(input, "US");
  if (!phone) {
    throw new Error("invalid_phone");
  }
  return {
    raw: input,
    e164: phone.number
  };
}

function resolveContactName(fallbackName: string | null | undefined): { firstName: string; lastName: string } {
  const cleaned = typeof fallbackName === "string" && fallbackName.trim().length > 0 ? fallbackName.trim() : "Unknown Contact";
  if (!isMeaningfulName(cleaned)) {
    return { firstName: "Unknown", lastName: "Contact" };
  }
  const sanitized = sanitizeNameCandidate(cleaned);
  if (!sanitized || !isMeaningfulName(sanitized)) {
    return { firstName: "Unknown", lastName: "Contact" };
  }
  const parts = sanitized.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1 && parts[0]!.toLowerCase() !== "unknown") {
    return { firstName: parts[0]!, lastName: "" };
  }
  return normalizeName(sanitized);
}

function extractEmailFromText(body: string): string | null {
  const match = body.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (!match) return null;
  return match[0].trim().toLowerCase();
}

function extractUsZipFromText(body: string): string | null {
  const match = body.match(/\b\d{5}(?:-\d{4})?\b/);
  if (!match) return null;
  const value = match[0].trim();
  return value.length ? value : null;
}

function extractPhoneFromText(body: string): { raw: string; e164: string } | null {
  const regex = /(?:\+?1[\s.-]*)?(?:\(\s*\d{3}\s*\)|\d{3})[\s.-]*\d{3}[\s.-]*\d{4}/g;
  const matches = body.match(regex) ?? [];
  for (const raw of matches) {
    try {
      return normalizePhone(raw);
    } catch {
      continue;
    }
  }
  return null;
}

function extractNameFromText(body: string, options?: { allowFirstLineFallback?: boolean }): string | null {
  const normalized = body.replace(/\r\n/g, "\n").trim();
  if (!normalized) return null;

  const allowFirstLineFallback = options?.allowFirstLineFallback !== false;

  const lines = normalized.split("\n").map((line) => line.trim()).filter(Boolean);
  const kv: Record<string, string> = {};
  for (const line of lines) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const rawKey = line.slice(0, idx).trim().toLowerCase();
    const key = rawKey.replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
    const value = line.slice(idx + 1).trim();
    if (!key || !value) continue;
    kv[key] = value;
  }

  const fullNameField = kv["full name"] ?? kv["name"] ?? null;
  const firstNameField = kv["first name"] ?? kv["firstname"] ?? null;
  const lastNameField = kv["last name"] ?? kv["lastname"] ?? null;

  if (typeof fullNameField === "string") {
    const candidate = sanitizeNameCandidate(fullNameField);
    if (candidate) return candidate;
  }
  if (typeof firstNameField === "string" || typeof lastNameField === "string") {
    const joined = [firstNameField ?? "", lastNameField ?? ""].join(" ").trim();
    const candidate = sanitizeNameCandidate(joined);
    if (candidate) return candidate;
  }

  const explicitNamePatterns: RegExp[] = [
    /\b(?:full\s+name|name)\s*[:=-]\s*([A-Za-z][A-Za-z'’\-–]*(?:\s+[A-Za-z][A-Za-z'’\-–]*){1,3})\b/i,
    /\b(?:my name is|this is)\s+([A-Za-z][A-Za-z'’\-–]*(?:\s+[A-Za-z][A-Za-z'’\-–]*){0,2})\b/i
  ];

  for (const pattern of explicitNamePatterns) {
    const match = normalized.match(pattern);
    const candidate = match?.[1]?.trim() ?? "";
    if (!candidate) continue;
    const sanitized = sanitizeNameCandidate(candidate);
    if (!sanitized) continue;
    return sanitized;
  }

  const imMatch = normalized.match(/\b(?:i am|i'm|i’m)\s+([A-Za-z][A-Za-z'’\-–]*(?:\s+[A-Za-z][A-Za-z'’\-–]*){0,2})\b/i);
  if (imMatch?.[1]) {
    const candidate = imMatch[1].trim();
    const sanitized = sanitizeNameCandidate(candidate);
    if (sanitized) {
      const parts = sanitized.split(/\s+/).filter(Boolean);
      const isSingleLowercase = parts.length === 1 && /^[a-z]/.test(parts[0] ?? "");
      if (!isSingleLowercase) {
        return sanitized;
      }
    }
  }

  if (!allowFirstLineFallback) return null;

  const firstLine = normalized.split("\n")[0]?.trim() ?? "";
  const firstLineCandidate = firstLine
    .replace(/[^\w\s'’-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const parts = firstLineCandidate.split(" ").filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  if (firstLineCandidate.toLowerCase().includes("stonegate")) return null;
  if (firstLineCandidate.toLowerCase().includes("junk")) return null;

  const looksLikeName = parts.every((part) => /^[A-Za-z][A-Za-z'’-]{0,25}$/.test(part));
  if (!looksLikeName) return null;

  const joined = parts.join(" ").trim();
  return joined.length > 1 ? joined : null;
}

function isMessengerFallbackName(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (!/^messenger\s+\d+$/i.test(trimmed)) return false;
  return true;
}

function isMeaningfulName(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const lowered = trimmed.toLowerCase();
  if (lowered === "unknown contact") return false;
  if (isMessengerFallbackName(trimmed)) return false;
  if (GENERIC_NON_NAME_VALUES.has(lowered)) return false;
  if (lowered.includes("phone number")) return false;
  if (lowered.includes("zip code")) return false;
  if (lowered.startsWith("address")) return false;
  if (lowered.startsWith("when do you want")) return false;
  return true;
}

function normalizeDisplayNameParts(firstName: string | null | undefined, lastName: string | null | undefined): string {
  return [firstName ?? "", lastName ?? ""]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function shouldRefreshDmContactName(contact: ContactMatch, senderName: string | null | undefined): boolean {
  if (!senderName || !isMeaningfulName(senderName)) return false;

  const resolved = resolveContactName(senderName);
  const nextName = normalizeDisplayNameParts(resolved.firstName, resolved.lastName);
  if (!nextName) return false;

  const currentName = normalizeDisplayNameParts(contact.firstName, contact.lastName);
  if (currentName === nextName) return false;

  const isUnknownName = contact.firstName === "Unknown" && contact.lastName === "Contact";
  const isMessengerPlaceholder = contact.firstName === "Messenger" && /^\d+$/.test(contact.lastName.trim());
  if (isUnknownName || isMessengerPlaceholder) return true;

  // For DM-only contacts without richer identifiers, keep the CRM aligned to the Facebook profile name.
  return !contact.email && !contact.phone && !contact.phoneE164;
}

async function findContactByExternalAddress(
  db: DbExecutor,
  channel: InboundChannel,
  externalAddress: string
): Promise<ContactMatch | null> {
  if (!externalAddress.trim()) return null;
  if (channel !== "dm") return null;

  const [row] = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      phoneE164: contacts.phoneE164
    })
    .from(conversationParticipants)
    .innerJoin(conversationThreads, eq(conversationParticipants.threadId, conversationThreads.id))
    .innerJoin(contacts, eq(conversationParticipants.contactId, contacts.id))
    .where(
      and(
        eq(conversationParticipants.participantType, "contact"),
        eq(conversationParticipants.externalAddress, externalAddress),
        eq(conversationThreads.channel, "dm")
      )
    )
    .orderBy(desc(conversationThreads.updatedAt), desc(conversationThreads.createdAt))
    .limit(1);

  return row ?? null;
}

async function findContactByDmMessageAddress(db: DbExecutor, externalAddress: string): Promise<ContactMatch | null> {
  if (!externalAddress.trim()) return null;

  const [row] = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      phoneE164: contacts.phoneE164
    })
    .from(conversationMessages)
    .innerJoin(conversationThreads, eq(conversationMessages.threadId, conversationThreads.id))
    .innerJoin(contacts, eq(conversationThreads.contactId, contacts.id))
    .where(
      and(
        eq(conversationThreads.channel, "dm"),
        eq(conversationMessages.direction, "inbound"),
        eq(conversationMessages.fromAddress, externalAddress)
      )
    )
    .orderBy(desc(conversationMessages.receivedAt), desc(conversationMessages.createdAt))
    .limit(1);

  return row ?? null;
}

async function findContactByPhone(
  db: DbExecutor,
  phoneE164: string,
  phoneRaw: string
): Promise<ContactMatch | null> {
  const [row] = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      phoneE164: contacts.phoneE164
    })
    .from(contacts)
    .where(or(eq(contacts.phoneE164, phoneE164), eq(contacts.phone, phoneRaw)))
    .limit(1);

  return row ?? null;
}

async function findContactByEmail(db: DbExecutor, email: string): Promise<ContactMatch | null> {
  const [row] = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      phoneE164: contacts.phoneE164
    })
    .from(contacts)
    .where(eq(contacts.email, email))
    .limit(1);

  return row ?? null;
}

async function createContact(input: {
  db: DbExecutor;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  phoneE164?: string | null;
  source?: string;
}): Promise<ContactMatch> {
  const db = input.db;
  const defaultAssigneeMemberId = await getDefaultSalesAssigneeMemberId(db);

  const returning = {
    id: contacts.id,
    firstName: contacts.firstName,
    lastName: contacts.lastName,
    email: contacts.email,
    phone: contacts.phone,
    phoneE164: contacts.phoneE164
  } as const;

  const [created] = await db
    .insert(contacts)
    .values({
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email ?? null,
      phone: input.phone ?? null,
      phoneE164: input.phoneE164 ?? null,
      salespersonMemberId: defaultAssigneeMemberId,
      source: input.source ?? "inbound"
    })
    .onConflictDoNothing()
    .returning(returning);

  if (created) {
    await db.insert(outboxEvents).values({
      type: "contact.alert",
      payload: { contactId: created.id, source: input.source ?? "inbound" }
    });
    return created;
  }

  if (input.email) {
    const existing = await findContactByEmail(db, input.email);
    if (existing) return existing;
  }

  if (input.phoneE164) {
    const [existing] = await db
      .select(returning)
      .from(contacts)
      .where(eq(contacts.phoneE164, input.phoneE164))
      .limit(1);
    if (existing) return existing;
  }

  if (input.phoneE164 && input.phone) {
    const existing = await findContactByPhone(db, input.phoneE164, input.phone);
    if (existing) return existing;
  }

  if (input.phone) {
    const [existing] = await db.select(returning).from(contacts).where(eq(contacts.phone, input.phone)).limit(1);
    if (existing) return existing;
  }

  throw new Error("contact_create_failed");
}

async function ensureContactEmail(
  db: DbExecutor,
  contact: ContactMatch,
  email: string
): Promise<ContactMatch> {
  if (contact.email && contact.email.toLowerCase() === email.toLowerCase()) {
    return contact;
  }

  if (contact.email) {
    return contact;
  }

  const [updated] = await db
    .update(contacts)
    .set({ email, updatedAt: new Date() })
    .where(eq(contacts.id, contact.id))
    .returning({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      phoneE164: contacts.phoneE164
    });

  return updated ?? contact;
}

async function ensureContactPhone(
  db: DbExecutor,
  contact: ContactMatch,
  phoneRaw: string,
  phoneE164: string
): Promise<ContactMatch> {
  if (contact.phoneE164 && contact.phoneE164 === phoneE164) {
    return contact;
  }

  if (contact.phoneE164 || contact.phone) {
    return contact;
  }

  const [updated] = await db
    .update(contacts)
    .set({ phone: phoneRaw, phoneE164, updatedAt: new Date() })
    .where(eq(contacts.id, contact.id))
    .returning({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      phoneE164: contacts.phoneE164
    });

  return updated ?? contact;
}

async function findLatestLeadForContact(
  db: DbExecutor,
  contactId: string
): Promise<{ leadId: string; propertyId: string } | null> {
  const [row] = await db
    .select({
      leadId: leads.id,
      propertyId: leads.propertyId
    })
    .from(leads)
    .where(and(eq(leads.contactId, contactId),sql`coalesce(${leads.source},'') not ilike 'outbound:%'`))
    .orderBy(desc(leads.updatedAt), desc(leads.createdAt))
    .limit(1);

  return row ?? null;
}

export async function ensureInboxThreadForContactChannel(
  db: DbExecutor,
  input: {
    contactId: string;
    channel: InboxThreadChannel;
    now?: Date;
    context?: CommercialContext;
  },
): Promise<string | null> {
  const now = input.now ?? new Date();
  const context = await resolveContactContext(
    db,
    input.contactId,
    input.context,
  );
  if (context.inboxSegment === "unassigned")
    throw new Error("Choose a residential or company conversation first.");
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtext(${input.contactId + input.channel + context.inboxSegment + context.partnerAccountId}))`,
  );

  const [existingThread] = await db
    .select({
      id: conversationThreads.id,
      status: conversationThreads.status,
    })
    .from(conversationThreads)
    .where(
      and(
        eq(conversationThreads.contactId, input.contactId),
        eq(conversationThreads.channel, input.channel),
        contextCondition(context),
        genericInboxThreadScopeCondition(),
      ),
    )
    .orderBy(
      desc(conversationThreads.lastMessageAt),
      desc(conversationThreads.updatedAt),
    )
    .limit(1);

  if (existingThread?.id) {
    if (existingThread.status !== "open") {
      await db
        .update(conversationThreads)
        .set({
          status: "open",
          updatedAt: now,
        })
        .where(eq(conversationThreads.id, existingThread.id));
    }
    return existingThread.id;
  }

  const [contact] = await db
    .select({
      id: contacts.id,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      phoneE164: contacts.phoneE164,
      salespersonMemberId: contacts.salespersonMemberId,
    })
    .from(contacts)
    .where(eq(contacts.id, input.contactId))
    .limit(1);

  if (!contact?.id) return null;

  const lead =
    context.inboxSegment === "residential"
      ? await findLatestLeadForContact(db, contact.id)
      : null;
  const [thread] = await db
    .insert(conversationThreads)
    .values({
      ...context,
      staffScope: "general",
      contactId: contact.id,
      leadId: lead?.leadId ?? null,
      propertyId: lead?.propertyId ?? null,
      status: "open",
      state: "new",
      channel: input.channel,
      assignedTo: contact.salespersonMemberId ?? null,
      subject: input.channel === "email" ? "Stonegate" : null,
      stateUpdatedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: conversationThreads.id });

  const threadId = thread?.id ?? null;
  if (!threadId) return null;

  const displayName = [contact.firstName, contact.lastName].filter(Boolean).join(" ").trim() || "Contact";
  const externalAddress =
    input.channel === "email"
      ? contact.email ?? null
      : input.channel === "dm"
        ? null
        : contact.phoneE164 ?? contact.phone ?? null;

  await db.insert(conversationParticipants).values({
    threadId,
    participantType: "contact",
    contactId: contact.id,
    externalAddress,
    displayName,
    createdAt: now,
  });

  return threadId;
}

function parseNoteField(notes: string, key: string): string | null {
  const match = notes.match(new RegExp(`(?:^|\\n)${key}=([^\\n]+)`, "i"));
  const value = match?.[1]?.trim();
  return value && value.length ? value : null;
}

function upsertNoteField(notes: string, key: string, value: string): string {
  const line = `${key}=${value}`;
  const re = new RegExp(`(^|\\n)${key}=[^\\n]*`, "i");
  if (re.test(notes)) {
    return notes.replace(re, `$1${line}`);
  }
  return notes.length ? `${notes}\n${line}` : line;
}

async function stopOutboundCadenceOnInboundReply(input: {
  db: DatabaseClient;
  contactId: string;
  now: Date;
  channel: InboundChannel;
  accountId: string;
}): Promise<void> {
  if (!input.contactId) return;
  if (input.channel === "call") return;

  const [probe] = await input.db
    .select({ id: crmTasks.id })
    .from(crmTasks)
    .where(
      and(
        eq(crmTasks.contactId, input.contactId),
        eq(crmTasks.partnerAccountId, input.accountId),
        eq(crmTasks.status, "open"),
        isNotNull(crmTasks.notes),
        ilike(crmTasks.notes, "%kind=outbound%"),
      ),
    )
    .limit(1);

  if (!probe?.id) return;

  const rows = await input.db
    .select({ id: crmTasks.id, notes: crmTasks.notes })
    .from(crmTasks)
    .where(
      and(
        eq(crmTasks.contactId, input.contactId),
        eq(crmTasks.partnerAccountId, input.accountId),
        eq(crmTasks.status, "open"),
        isNotNull(crmTasks.notes),
        ilike(crmTasks.notes, "%kind=outbound%"),
      ),
    );

  const nowIso = input.now.toISOString();
  for (const row of rows) {
    const rowNotes = typeof row.notes === "string" ? row.notes : "";
    let nextNotes = rowNotes;
    if (!parseNoteField(nextNotes, "startedAt")) {
      nextNotes = upsertNoteField(nextNotes, "startedAt", nowIso);
    }
    nextNotes = upsertNoteField(upsertNoteField(nextNotes, "lastDisposition", "replied"), "completedAt", nowIso);
    await input.db.update(crmTasks).set({ status: "completed", notes: nextNotes, updatedAt: input.now }).where(eq(crmTasks.id, row.id));
  }

  await input.db.insert(crmTasks).values({
    contactId: input.contactId,
    title: "Note",
    status: "completed",
    dueAt: null,
    assignedTo: null,
    partnerAccountId: input.accountId,
    notes: "Outbound reply received (cadence stopped)"
  });
}

export async function recordInboundMessage(input: InboundMessageInput): Promise<{
  threadId: string;
  messageId: string;
  contactId: string;
  leadId: string | null;
  duplicate: boolean;
}> {
  const channel = input.channel;
  const db = getDb();
  const now = input.receivedAt ?? new Date();
  const mediaUrls =
    input.mediaUrls?.filter((url): url is string => typeof url === "string" && url.trim().length > 0) ?? [];
  const trimmedBody = input.body.trim();
  const body = trimmedBody.length > 0 ? trimmedBody : mediaUrls.length > 0 ? "Media message" : "Message received";

  const result = await db.transaction(async (tx) => {
    if (input.providerMessageId) {
      // Provider retries can arrive together before either transaction inserts.
      // Serialize the same identity before reading it; the transaction releases
      // this lock on commit or rollback, including a crashed API process.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`inbound-message:${input.providerMessageId}`}, 0))`);
      const [existing] = await tx
        .select({
          id: conversationMessages.id,
          threadId: conversationMessages.threadId
        })
        .from(conversationMessages)
        .where(eq(conversationMessages.providerMessageId, input.providerMessageId))
        .limit(1);

      if (existing) {
        const [thread] = await tx
          .select({
            contactId: conversationThreads.contactId,
            leadId: conversationThreads.leadId
          })
          .from(conversationThreads)
          .where(eq(conversationThreads.id, existing.threadId))
          .limit(1);

        return {
          threadId: existing.threadId,
          messageId: existing.id,
          contactId: thread?.contactId ?? "",
          leadId: thread?.leadId ?? null,
          duplicate: true
        };
      }
    }

    let contact: ContactMatch | null = null;
    let resolvedFromAddress = input.fromAddress.trim();
    let senderName = input.senderName ?? null;

    if (channel === "sms" || channel === "call") {
      let normalized;
      try {
        normalized = normalizePhone(resolvedFromAddress);
      } catch {
        throw new Error("invalid_phone");
      }
      contact = await findContactByPhone(tx, normalized.e164, normalized.raw);
      if (!contact) {
        const name = resolveContactName(senderName);
        contact = await createContact({
          db: tx,
          firstName: name.firstName,
          lastName: name.lastName,
          phone: normalized.raw,
          phoneE164: normalized.e164,
          source: channel
        });
      } else {
        contact = await ensureContactPhone(tx, contact, normalized.raw, normalized.e164);
      }
    } else if (channel === "email") {
      const parsed = parseEmailAddress(resolvedFromAddress);
      resolvedFromAddress = parsed.email;
      senderName = senderName ?? parsed.name;
      contact = await findContactByEmail(tx, parsed.email);
      if (!contact) {
        const name = resolveContactName(senderName);
        contact = await createContact({
          db: tx,
          firstName: name.firstName,
          lastName: name.lastName,
          email: parsed.email,
          source: "email"
        });
      } else {
        contact = await ensureContactEmail(tx, contact, parsed.email);
      }
    } else {
      if (channel === "dm") {
        contact = await findContactByExternalAddress(tx, channel, resolvedFromAddress);
        if (!contact) {
          contact = await findContactByDmMessageAddress(tx, resolvedFromAddress);
        }
      }

      const normalizedContactEmail =
        typeof input.contactEmail === "string" && input.contactEmail.trim().length > 0
          ? input.contactEmail.trim().toLowerCase()
          : null;
      const rawContactPhone =
        typeof input.contactPhone === "string" && input.contactPhone.trim().length > 0
          ? input.contactPhone.trim()
          : null;
      let normalizedContactPhone: { raw: string; e164: string } | null = null;
      if (rawContactPhone) {
        try {
          normalizedContactPhone = normalizePhone(rawContactPhone);
        } catch {
          normalizedContactPhone = null;
        }
      }

      if (!contact && normalizedContactEmail) {
        contact = await findContactByEmail(tx, normalizedContactEmail);
      }
      if (!contact && normalizedContactPhone) {
        contact = await findContactByPhone(tx, normalizedContactPhone.e164, normalizedContactPhone.raw);
      }

      const extractedName = extractNameFromText(body, { allowFirstLineFallback: channel !== "dm" });
      if (!senderName && extractedName) {
        senderName = extractedName;
      }
      const extractedEmail = extractEmailFromText(body);
      const extractedPhone = extractPhoneFromText(body);
      const extractedZip = extractUsZipFromText(body);

      if (!contact) {
        const name = resolveContactName(senderName);
        contact = await createContact({
          db: tx,
          firstName: name.firstName,
          lastName: name.lastName,
          email: normalizedContactEmail ?? extractedEmail,
          phone: normalizedContactPhone?.raw ?? extractedPhone?.raw ?? null,
          phoneE164: normalizedContactPhone?.e164 ?? extractedPhone?.e164 ?? null,
          source: "inbound"
        });
      } else {
        if (normalizedContactEmail) {
          contact = await ensureContactEmail(tx, contact, normalizedContactEmail);
        }
        if (normalizedContactPhone) {
          contact = await ensureContactPhone(tx, contact, normalizedContactPhone.raw, normalizedContactPhone.e164);
        }
      }

      if (contact) {
        const updates: Partial<Pick<typeof contacts.$inferInsert, "firstName" | "lastName" | "email" | "phone" | "phoneE164">> =
          {};

        const nameCandidate = channel === "dm" ? senderName ?? extractedName : extractedName ?? senderName;
        if (nameCandidate && isMeaningfulName(nameCandidate)) {
          const shouldRefreshName =
            channel === "dm"
              ? shouldRefreshDmContactName(contact, senderName ?? nameCandidate)
              : contact.firstName === "Unknown" && contact.lastName === "Contact";
          if (shouldRefreshName) {
            const name = resolveContactName(nameCandidate);
            updates.firstName = name.firstName;
            updates.lastName = name.lastName;
          }
        }

        if (extractedEmail && !contact.email) {
          updates.email = extractedEmail;
        }
        if (extractedPhone && !contact.phoneE164 && !contact.phone) {
          updates.phone = extractedPhone.raw;
          updates.phoneE164 = extractedPhone.e164;
        }

        if (Object.keys(updates).length > 0) {
          let updatedContactDisplayName: string | null = null;
          try {
            const [updated] = await tx
              .update(contacts)
              .set({ ...updates, updatedAt: now })
              .where(eq(contacts.id, contact.id))
              .returning({
                id: contacts.id,
                firstName: contacts.firstName,
                lastName: contacts.lastName,
                email: contacts.email,
                phone: contacts.phone,
                phoneE164: contacts.phoneE164
              });
            if (updated) {
              contact = updated;
              if (updates.firstName || updates.lastName) {
                const displayName = [updated.firstName, updated.lastName].filter(Boolean).join(" ").trim();
                updatedContactDisplayName = displayName.length > 0 ? displayName : null;
              }
            }
          } catch {
            // Ignore unique constraint collisions (e.g. email already used).
          }

          if (updatedContactDisplayName && contact) {
            await tx
              .update(conversationParticipants)
              .set({ displayName: updatedContactDisplayName })
              .where(
                and(
                  eq(conversationParticipants.participantType, "contact"),
                  eq(conversationParticipants.contactId, contact.id)
                )
              );
          }
        }

        if (
          extractedZip &&
          (await resolveContactContext(tx, contact.id)).inboxSegment ===
            "residential"
        ) {
          const [pipelineRow] = await tx
            .select({ notes: crmPipeline.notes })
            .from(crmPipeline)
            .where(eq(crmPipeline.contactId, contact.id))
            .limit(1);

          if (!pipelineRow) {
            await tx
              .insert(crmPipeline)
              .values({
                contactId: contact.id,
                stage: "new",
                notes: `ZIP: ${extractedZip}`
              })
              .onConflictDoNothing({ target: crmPipeline.contactId });
          } else if (!pipelineRow.notes || !pipelineRow.notes.includes(extractedZip)) {
            const nextNotes = pipelineRow.notes ? `${pipelineRow.notes}\nZIP: ${extractedZip}` : `ZIP: ${extractedZip}`;
            await tx
              .update(crmPipeline)
              .set({ notes: nextNotes, updatedAt: now })
              .where(eq(crmPipeline.contactId, contact.id));
          }
        }
      }
    }

    if (!contact) {
      throw new Error("contact_missing");
    }

    let requestedContext = input.context;
    let referencedThreadId: string | null = null;
    if (!requestedContext && input.replyToProviderMessageId) {
      const [reply] = await tx
        .select({
          id: conversationThreads.id,
          inboxSegment: conversationThreads.inboxSegment,
          partnerAccountId: conversationThreads.partnerAccountId,
        })
        .from(conversationMessages)
        .innerJoin(
          conversationThreads,
          eq(conversationMessages.threadId, conversationThreads.id),
        )
        .where(
          and(
            eq(
              conversationMessages.providerMessageId,
              input.replyToProviderMessageId,
            ),
            eq(conversationThreads.contactId, contact.id),
            eq(conversationThreads.channel, channel),
            genericInboxThreadScopeCondition(),
          ),
        )
        .limit(1);
      if (reply && reply.inboxSegment !== "unassigned") {
        requestedContext = reply;
        referencedThreadId = reply.id;
      }
    }
    if (channel === "sms") {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`system-outbound:${contact.id}:sms`},0))`,
      );
      // A successful residential promotion establishes reply purpose without
      // moving a commercial or explicitly referenced conversation.
      if (!requestedContext && !referencedThreadId) {
        const [promotionalThread] = await tx.execute<{ thread_id: string }>(
          sql`select m.thread_id from sms_campaign_recipients r join conversation_messages m on m.id=r.message_id join sms_campaigns c on c.id=r.campaign_id join conversation_threads t on t.id=m.thread_id where r.contact_id=${contact.id}::uuid and r.phone=${resolvedFromAddress} and r.is_test=false and r.draft_id is not null and m.delivery_status in ('sent','delivered') and c.sender=${input.toAddress ?? null} and t.staff_scope='general' and t.contact_id=r.contact_id and t.inbox_segment='residential' and t.partner_account_id is null order by r.created_at desc limit 1`,
        );
        if (promotionalThread) {
          referencedThreadId = promotionalThread.thread_id;
          requestedContext = { inboxSegment: "residential", partnerAccountId: null };
        }
      }
    }
    const context = requestedContext
      ? await resolveContactContext(tx, contact.id, requestedContext)
      : await resolveInboundContactContext(tx, contact.id);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${contact.id + channel + context.inboxSegment + context.partnerAccountId}))`,
    );
    const threadFilters = [
      referencedThreadId
        ? eq(conversationThreads.id, referencedThreadId)
        : undefined,
      eq(conversationThreads.contactId, contact.id),
      eq(conversationThreads.channel, channel),
      contextCondition(context),
      genericInboxThreadScopeCondition(),
    ];

    const [existingThread] = await tx
      .select({
        id: conversationThreads.id,
        leadId: conversationThreads.leadId,
        status: conversationThreads.status
      })
      .from(conversationThreads)
      .where(and(...threadFilters))
      .orderBy(desc(conversationThreads.lastMessageAt), desc(conversationThreads.updatedAt))
      .limit(1);

    let threadId = existingThread?.id ?? null;
    let leadId = existingThread?.leadId ?? null;

    if (!threadId) {
      const lead =
        context.inboxSegment === "residential"
          ? await findLatestLeadForContact(tx, contact.id)
          : null;
      leadId = lead?.leadId ?? null;
      const [thread] = await tx
        .insert(conversationThreads)
        .values({
          ...context,
          contactId: contact.id,
          leadId,
          propertyId: lead?.propertyId ?? null,
          status: "open",
          channel,
          subject: input.subject ?? null,
          lastMessagePreview: body.slice(0, 140),
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now
        })
        .returning({ id: conversationThreads.id });
      threadId = thread?.id ?? null;
    } else if (existingThread && existingThread.status !== "open") {
      await tx
        .update(conversationThreads)
        .set({
          status: "open",
          updatedAt: now
        })
        .where(eq(conversationThreads.id, threadId));
    }

    if (!threadId) {
      throw new Error("thread_create_failed");
    }

    const [participant] = await tx
      .select({ id: conversationParticipants.id, externalAddress: conversationParticipants.externalAddress })
      .from(conversationParticipants)
      .where(
        and(
          eq(conversationParticipants.threadId, threadId),
          eq(conversationParticipants.participantType, "contact"),
          eq(conversationParticipants.contactId, contact.id)
        )
      )
      .limit(1);

    let participantId = participant?.id ?? null;
    if (!participantId) {
      const displayName = [contact.firstName, contact.lastName].filter(Boolean).join(" ").trim();
      const [createdParticipant] = await tx
        .insert(conversationParticipants)
        .values({
          threadId,
          participantType: "contact",
          contactId: contact.id,
          externalAddress: resolvedFromAddress,
          displayName: displayName || "Contact",
          createdAt: now
        })
        .returning({ id: conversationParticipants.id });
      participantId = createdParticipant?.id ?? null;
    } else if (!participant?.externalAddress && resolvedFromAddress) {
      await tx
        .update(conversationParticipants)
        .set({ externalAddress: resolvedFromAddress })
        .where(eq(conversationParticipants.id, participantId));
    }

    const [message] = await tx
      .insert(conversationMessages)
      .values({
        threadId,
        participantId,
        direction: "inbound",
        channel,
        subject: input.subject ?? null,
        body,
        mediaUrls,
        toAddress: input.toAddress ?? null,
        fromAddress: resolvedFromAddress,
        deliveryStatus: "delivered",
        provider: input.provider ?? null,
        providerMessageId: input.providerMessageId ?? null,
        receivedAt: now,
        metadata: input.metadata ?? null,
        createdAt: now
      })
      .returning({ id: conversationMessages.id });

    if (!message?.id) {
      throw new Error("message_create_failed");
    }

    if (channel === "sms" && process.env["SMS_CAMPAIGNS_ENABLED"] === "true") {
      await recordCampaignInbound(
        tx,
        resolvedFromAddress,
        contact.id,
        body,
        now,
      );
    }

    await tx
      .update(conversationThreads)
      .set({
        lastMessagePreview: body.slice(0, 140),
        lastMessageAt: now,
        updatedAt: now
      })
      .where(eq(conversationThreads.id, threadId));

    if (leadId) {
      await tx
        .update(leadAutomationStates)
        .set({
          followupState: "stopped",
          followupStep: 0,
          nextFollowupAt: null,
          updatedAt: now
        })
        .where(eq(leadAutomationStates.leadId, leadId));

      await tx
        .delete(outboxEvents)
        .where(
          and(
            eq(outboxEvents.type, "followup.send"),
            isNull(outboxEvents.quarantinedAt),
            sql`(payload->>'leadId') = ${leadId}`
          )
        );
    }

    await tx.insert(messageDeliveryEvents).values({
      messageId: message.id,
      status: "delivered",
      detail: "inbound",
      provider: input.provider ?? null,
      occurredAt: now
    });

    if (input.notifyAutomation !== false) await tx.insert(outboxEvents).values({
      type: "message.received",
      payload: {
        messageId: message.id,
        threadId,
        channel
      },
      createdAt: now
    });

    if (
      isMediaAutoImportEnabled() &&
      mediaUrls.length > 0 &&
      channel !== "email"
    ) {
      await tx.insert(outboxEvents).values({
        type: "appointment_media.import_message",
        payload: {
          messageId: message.id,
          threadId,
          mediaCount: mediaUrls.length
        },
        createdAt: now
      });
    }

    return {
      threadId,
      messageId: message.id,
      contactId: contact.id,
      leadId,
      duplicate: false
    };
  });

  if (!result.duplicate) {
    const [routingContext] = await db
      .select({
        segment: conversationThreads.inboxSegment,
        accountId: conversationThreads.partnerAccountId,
      })
      .from(conversationThreads)
      .where(eq(conversationThreads.id, result.threadId))
      .limit(1);
    await recordAuditEvent({
      actor: { type: "system", label: input.provider ?? "inbound" },
      action: "message.received",
      entityType: "conversation_message",
      entityId: result.messageId,
      meta: {
        threadId: result.threadId,
        inboxSegment: routingContext?.segment ?? "unassigned",
        partnerAccountId: routingContext?.accountId ?? null,
        channel,
        from: input.fromAddress,
        to: input.toAddress ?? null
      }
    });

    try {
      const [context] = await db
        .select({
          segment: conversationThreads.inboxSegment,
          accountId: conversationThreads.partnerAccountId,
        })
        .from(conversationThreads)
        .where(eq(conversationThreads.id, result.threadId))
        .limit(1);
      if (context?.segment === "partners" && context.accountId)
        await stopOutboundCadenceOnInboundReply({
          db,
          contactId: result.contactId,
          now,
          channel,
          accountId: context.accountId,
        });
    } catch {
      // Best-effort; do not fail inbound ingestion.
    }
  }

  return result;
}
