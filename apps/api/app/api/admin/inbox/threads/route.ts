import {
  parseInboxSegment,
  resolveContactContext,
} from "@/lib/commercial-context";
import { getVerifiedRequestActor } from "@/lib/verified-actor-context";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import {
  getDb,
  conversationThreads,
  conversationMessages,
  conversationParticipants,
  contacts,
  properties,
  teamMembers,
  leadAutomationStates,
  leads,
  outboxEvents,
  facebookSalesAutopilotSessions,
  partnerAccounts,
} from "@/db";
import {
  isConversationState,
  type ConversationState,
} from "@/lib/conversation-state";
import {
  getServiceAreaPolicy,
  isPostalCodeAllowed,
  normalizePostalCode,
} from "@/lib/policy";
import { requirePermission } from "@/lib/permissions";
import { requireActiveContactForDirectOutbound } from "@/lib/contact-outbound-safety";
import { buildInboxSnapshotSignature } from "@/lib/inbox-snapshot";
import { genericInboxThreadScopeCondition } from "@/lib/inbox-staff-scope";
import { parseInboxQueue } from "@/lib/inbox-queue";
import {
  activeOutboundProspectCondition,
  parseInboxThreadScope,
} from "@/lib/inbox-outbound-scope";
import {
  TeamMutationFailure,
  teamMutationExceptionResponse,
} from "@/lib/team-mutation";
import { isAdminRequest } from "../../../web/admin";
import { getAuditActorFromRequest, recordAuditEvent } from "@/lib/audit";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 200;

const THREAD_STATUS = ["open", "pending", "closed"] as const;
const CHANNELS = ["sms", "email", "dm", "call", "web"] as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type ThreadStatus = (typeof THREAD_STATUS)[number];
type Channel = (typeof CHANNELS)[number];
type ThreadState = ConversationState;
type InboxView = "attention" | "google" | "all";
type SourceFamily =
  | "Google"
  | "Facebook"
  | "Website"
  | "Missed Call"
  | "Partner"
  | "Outbound"
  | "Other";

function parseLimit(value: string | null): number {
  if (!value) return DEFAULT_LIMIT;
  const parsed = Number(value);
  if (Number.isNaN(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(parsed), MAX_LIMIT);
}

function parseOffset(value: string | null): number {
  if (!value) return 0;
  const parsed = Number(value);
  if (Number.isNaN(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

function normalizeSearch(term: string): string {
  return term.replace(/[%_]/g, "\\$&").replace(/\s+/g, " ").trim();
}

function parseDateBoundary(
  value: string | null,
  boundary: "start" | "end",
): string | null {
  if (!value || !DATE_RE.test(value)) return null;
  const [yearRaw, monthRaw, dayRaw] = value.split("-");
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  )
    return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  if (boundary === "end") {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date.toISOString();
}

function isStatus(value: string | null): value is ThreadStatus {
  return value ? (THREAD_STATUS as readonly string[]).includes(value) : false;
}

function isChannel(value: string | null): value is Channel {
  return value ? (CHANNELS as readonly string[]).includes(value) : false;
}

function parseView(value: string | null): InboxView {
  return value === "attention" || value === "google" || value === "all"
    ? value
    : "all";
}

function classifySourceFamily(input: {
  leadSource?: string | null;
  leadUtmSource?: string | null;
  leadGclid?: string | null;
  leadFbclid?: string | null;
  contactSource?: string | null;
  channel?: string | null;
}): SourceFamily {
  const values = [
    input.leadSource,
    input.leadUtmSource,
    input.contactSource,
    input.leadGclid ? "google" : null,
    input.leadFbclid ? "facebook" : null,
    input.channel === "dm" ? "facebook" : null,
    input.channel === "call" ? "missed_call" : null,
  ]
    .filter(
      (value): value is string =>
        typeof value === "string" && value.trim().length > 0,
    )
    .join(" ")
    .toLowerCase();

  if (values.includes("google") || values.includes("gclid")) return "Google";
  if (
    values.includes("facebook") ||
    values.includes("fbclid") ||
    values.includes("meta")
  )
    return "Facebook";
  if (
    values.includes("missed_call") ||
    values.includes("missed call") ||
    values.includes("inbound_call")
  )
    return "Missed Call";
  if (values.includes("outbound")) return "Outbound";
  if (values.includes("partner")) return "Partner";
  if (
    values.includes("website") ||
    values.includes("public_site") ||
    values.includes("instant_quote") ||
    values.includes("web")
  ) {
    return "Website";
  }
  return "Other";
}

export async function GET(request: NextRequest): Promise<Response> {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const permissionError = await requirePermission(request, "messages.read");
  if (permissionError) return permissionError;

  const { searchParams } = request.nextUrl;
  const parsedScope = parseInboxThreadScope(searchParams.get("scope"));
  if (!parsedScope.ok) {
    return NextResponse.json({ error: "invalid_scope" }, { status: 422 });
  }
  const scope = parsedScope.scope;
  const campaign = searchParams.get("campaign")?.trim() || null;
  if (campaign && (scope !== "outbound" || campaign.length > 160)) {
    return NextResponse.json({ error: "invalid_campaign" }, { status: 422 });
  }
  const outboundSegment =
    scope === "outbound" ? searchParams.get("segment")?.trim() || null : null;
  if (outboundSegment && outboundSegment.length > 160) {
    return NextResponse.json({ error: "invalid_segment" }, { status: 422 });
  }
  const outboundMemberId = searchParams.get("memberId")?.trim() || null;
  if (
    outboundMemberId &&
    (scope !== "outbound" || !UUID_RE.test(outboundMemberId))
  ) {
    return NextResponse.json({ error: "invalid_member_id" }, { status: 422 });
  }
  const segment = parseInboxSegment(searchParams.get("segment"));
  const accountId = searchParams.get("accountId");
  if (accountId && !UUID_RE.test(accountId))
    return NextResponse.json({ error: "invalid_account_id" }, { status: 422 });
  const memberId = getVerifiedRequestActor(request)?.id ?? null;
  const rawSearch = searchParams.get("q");
  const searchTerm = rawSearch ? normalizeSearch(rawSearch) : null;
  const status = isStatus(searchParams.get("status"))
    ? (searchParams.get("status") as ThreadStatus)
    : null;
  const channel = isChannel(searchParams.get("channel"))
    ? (searchParams.get("channel") as Channel)
    : null;
  const contactId = searchParams.get("contactId");
  if (contactId !== null && !UUID_RE.test(contactId)) {
    return NextResponse.json({ error: "invalid_contact_id" }, { status: 422 });
  }
  const view = parseView(searchParams.get("view"));
  const rawQueue = searchParams.get("queue");
  const queue = parseInboxQueue(rawQueue);
  if (rawQueue !== null && !queue) {
    return NextResponse.json({ error: "invalid_queue" }, { status: 422 });
  }
  const limit = parseLimit(searchParams.get("limit"));
  const offset = parseOffset(searchParams.get("offset"));
  const snapshotOnly = searchParams.get("snapshot") === "1";
  const firstMessageFrom = parseDateBoundary(
    searchParams.get("firstMessageFrom"),
    "start",
  );
  const firstMessageTo = parseDateBoundary(
    searchParams.get("firstMessageTo"),
    "end",
  );
  const lastMessageFrom = parseDateBoundary(
    searchParams.get("lastMessageFrom"),
    "start",
  );
  const lastMessageTo = parseDateBoundary(
    searchParams.get("lastMessageTo"),
    "end",
  );

  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();
  const lastInboundForThread = sql<Date | null>`(
    select max(coalesce(cm.received_at, cm.created_at))
    from conversation_messages cm
    where cm.thread_id = ${conversationThreads.id}
      and cm.direction = 'inbound'
      and coalesce(cm.metadata ->> 'draft', 'false') <> 'true'
  )`;
  const firstInboundForThread = sql<Date | null>`(
    select min(coalesce(cm.received_at, cm.created_at))
    from conversation_messages cm
    where cm.thread_id = ${conversationThreads.id}
      and cm.direction = 'inbound'
      and coalesce(cm.metadata ->> 'draft', 'false') <> 'true'
  )`;
  const lastOutboundForThread = sql<Date | null>`(
    select max(coalesce(cm.sent_at, cm.created_at))
    from conversation_messages cm
    where cm.thread_id = ${conversationThreads.id}
      and cm.direction = 'outbound'
      and coalesce(cm.metadata ->> 'draft', 'false') <> 'true'
  )`;
  const lastDirectionForThread = sql<string | null>`(
    select cm.direction::text
    from conversation_messages cm
    where cm.thread_id = ${conversationThreads.id}
      and coalesce(cm.metadata ->> 'draft', 'false') <> 'true'
    order by coalesce(cm.received_at, cm.sent_at, cm.created_at) desc
    limit 1
  )`;
  const mediaCountForThread = sql<number>`(
    select coalesce(sum(cardinality(coalesce(cm.media_urls, array[]::text[]))), 0)
    from conversation_messages cm
    where cm.thread_id = ${conversationThreads.id}
  )`;
  const googleSourceFilter = sql`(
    coalesce(${leads.gclid}, '') <> ''
    or lower(coalesce(${leads.source}, '')) like '%google%'
    or lower(coalesce(${leads.utmSource}, '')) like '%google%'
    or lower(coalesce(${contacts.source}, '')) like '%google%'
  )`;
  const facebookSourceFilter = sql`(
    coalesce(${leads.fbclid}, '') <> ''
    or lower(coalesce(${leads.source}, '')) like '%facebook%'
    or lower(coalesce(${leads.source}, '')) like '%meta%'
    or lower(coalesce(${leads.utmSource}, '')) like '%facebook%'
    or lower(coalesce(${leads.utmSource}, '')) like '%meta%'
    or lower(coalesce(${contacts.source}, '')) like '%facebook%'
    or lower(coalesce(${contacts.source}, '')) like '%meta%'
    or ${conversationThreads.channel} = 'dm'
  )`;
  const activeThreadFilter = sql`${conversationThreads.status} <> 'closed' and coalesce(${contacts.doNotContact}, false) = false`;
  const dueFollowupFilter = sql`(${conversationThreads.staffFollowUpAt} is not null and ${conversationThreads.staffFollowUpAt} <= ${nowIso}::timestamptz)`;
  const actionableInboundFilter = sql`coalesce((select lower(trim(cm.body)) from conversation_messages cm where cm.thread_id=${conversationThreads.id} and cm.direction='inbound' order by cm.created_at desc, cm.id desc limit 1), '') not in ('stop','unsubscribe','cancel','end','quit','stopall')`;
  const inboundNeedsReplyFilter = sql`(
    ${lastInboundForThread} is not null
    and ${lastInboundForThread} > coalesce(
      greatest(${lastOutboundForThread}, ${conversationThreads.attentionHandledAt}),
      '-infinity'::timestamptz
    )
  )`;
  const newUnrepliedLeadFilter = sql`(
    ${conversationThreads.inboxSegment} = 'residential' and ${conversationThreads.leadId} is not null
    and ${lastOutboundForThread} is null
    and ${conversationThreads.attentionHandledAt} is null
  )`;
  const needsReplyQueueFilter = sql`(${activeThreadFilter} and ${actionableInboundFilter} and (${inboundNeedsReplyFilter} or ${newUnrepliedLeadFilter} or ${dueFollowupFilter}))`;
  const waitingQueueFilter = sql`(${activeThreadFilter} and ${conversationThreads.staffFollowUpAt} is not null)`;
  const failedQueueFilter = sql`exists (
    select 1
    from conversation_messages failed_cm
    where failed_cm.thread_id = ${conversationThreads.id}
      and failed_cm.direction = 'outbound'
      and failed_cm.delivery_status = 'failed'
      and coalesce(failed_cm.metadata ->> 'draft', 'false') <> 'true'
      and failed_cm.created_at > coalesce(${conversationThreads.attentionHandledAt}, '-infinity'::timestamptz)
  )`;
  const attentionFilter = sql`(${activeThreadFilter} and (${inboundNeedsReplyFilter} or ${newUnrepliedLeadFilter} or ${dueFollowupFilter}))`;
  const priorityScoreSql = sql<number>`case
    when coalesce(${contacts.doNotContact}, false) then -100
    when ${conversationThreads.status} = 'closed' then -80
    when ${googleSourceFilter} and (${inboundNeedsReplyFilter} or ${newUnrepliedLeadFilter}) then 110
    when ${inboundNeedsReplyFilter} then 105
    when ${newUnrepliedLeadFilter} then 95
    when ${dueFollowupFilter} then 60
    when ${googleSourceFilter} then 70
    when ${mediaCountForThread} > 0 then 35
    when ${facebookSourceFilter} then 15
    else 25
  end`;
  const attentionSortBucketSql = sql<number>`case
    when ${inboundNeedsReplyFilter} then 0
    when ${newUnrepliedLeadFilter} then 1
    when ${dueFollowupFilter} then 2
    else 3
  end`;

  // Badge counts are facets over the stable base filters (channel, search,
  // dates, contact, and source). They intentionally exclude both the selected
  // queue and the transitional legacy status so staff can see the true totals
  // available when switching queues.
  const outboundProspectFilter =
    scope === "outbound"
      ? and(
          activeOutboundProspectCondition({
            campaign,
            segment: outboundSegment,
            memberId: outboundMemberId,
          }),
          eq(conversationThreads.inboxSegment, "partners"),
          eq(conversationThreads.partnerAccountId, partnerAccounts.id),
        )
      : undefined;
  const scopeFilters: Array<SQL | undefined> = [
    genericInboxThreadScopeCondition(),
    outboundProspectFilter,
    scope === "outbound"
      ? undefined
      : scope === "customers"
        ? and(
            eq(conversationThreads.conversationKind, "contact"),
            inArray(conversationThreads.inboxSegment, [
              "residential",
              "partners",
            ]),
          )
        : eq(conversationThreads.inboxSegment, segment),
    scope === null && segment === "unassigned"
      ? sql`exists(select 1 from conversation_messages m where m.thread_id=${conversationThreads.id} and coalesce(m.metadata->>'draft','false')<>'true')`
      : undefined,
    accountId ? eq(conversationThreads.partnerAccountId, accountId) : undefined,
  ];
  const baseFilters: Array<SQL | undefined> = [...scopeFilters];

  if (channel) {
    baseFilters.push(eq(conversationThreads.channel, channel));
  }
  if (searchTerm) {
    const likePattern = `%${searchTerm.replace(/\s+/g, "%")}%`;
    baseFilters.push(
      or(
        ilike(contacts.firstName, likePattern),
        ilike(contacts.lastName, likePattern),
        ilike(contacts.company, likePattern),
        sql`exists(select 1 from partner_accounts a where a.id=${conversationThreads.partnerAccountId} and a.name ilike ${likePattern})`,
        ilike(contacts.email, likePattern),
        ilike(contacts.phone, likePattern),
        ilike(contacts.phoneE164, likePattern),
        ilike(contacts.source, likePattern),
        ilike(leads.source, likePattern),
        ilike(leads.utmSource, likePattern),
        ilike(leads.utmMedium, likePattern),
        ilike(leads.utmCampaign, likePattern),
        ilike(leads.utmTerm, likePattern),
        ilike(leads.utmContent, likePattern),
        ilike(leads.notes, likePattern),
        ilike(properties.addressLine1, likePattern),
        ilike(properties.addressLine2, likePattern),
        ilike(properties.city, likePattern),
        ilike(properties.postalCode, likePattern),
        ilike(conversationThreads.subject, likePattern),
        ilike(conversationThreads.lastMessagePreview, likePattern),
        sql`exists (
          select 1
          from conversation_messages cm
          where cm.thread_id = ${conversationThreads.id}
            and coalesce(cm.metadata ->> 'draft', 'false') <> 'true'
            and (
              cm.body ilike ${likePattern}
              or cm.subject ilike ${likePattern}
              or cm.from_address ilike ${likePattern}
              or cm.to_address ilike ${likePattern}
            )
        )`,
      ),
    );
  }
  if (firstMessageFrom) {
    baseFilters.push(
      sql`${firstInboundForThread} >= ${firstMessageFrom}::timestamptz`,
    );
  }
  if (firstMessageTo) {
    baseFilters.push(
      sql`${firstInboundForThread} < ${firstMessageTo}::timestamptz`,
    );
  }
  if (lastMessageFrom) {
    baseFilters.push(
      sql`${lastInboundForThread} >= ${lastMessageFrom}::timestamptz`,
    );
  }
  if (lastMessageTo) {
    baseFilters.push(
      sql`${lastInboundForThread} < ${lastMessageTo}::timestamptz`,
    );
  }
  if (typeof contactId === "string" && UUID_RE.test(contactId)) {
    baseFilters.push(eq(conversationThreads.contactId, contactId));
  }
  if (view === "google" && !searchTerm) {
    baseFilters.push(sql`${activeThreadFilter} and ${googleSourceFilter}`);
  }

  const filters = [...baseFilters];
  if (status) {
    filters.push(eq(conversationThreads.status, status));
  }
  if (queue) {
    if (queue === "needs_reply")
      filters.push(
        scope === "customers"
          ? sql`(${needsReplyQueueFilter} or (${activeThreadFilter} and ${failedQueueFilter}))`
          : needsReplyQueueFilter,
      );
    if (queue === "waiting") filters.push(waitingQueueFilter);
    if (queue === "failed") filters.push(failedQueueFilter);
    if (queue === "archived")
      filters.push(eq(conversationThreads.status, "closed"));
  } else {
    // Keep old links working during the canonical queue-URL migration.
    if (view === "attention" && !searchTerm) {
      filters.push(attentionFilter);
    }
  }

  const baseWhereClause = baseFilters.length ? and(...baseFilters) : undefined;
  const whereClause = filters.length ? and(...filters) : undefined;
  const inboundLatest = db
    .select({
      threadId: conversationMessages.threadId,
      lastInboundAt:
        sql<Date | null>`max(coalesce(${conversationMessages.receivedAt}, ${conversationMessages.createdAt}))`.as(
          "lastInboundAt",
        ),
    })
    .from(conversationMessages)
    .where(eq(conversationMessages.direction, "inbound"))
    .groupBy(conversationMessages.threadId)
    .as("inboundLatest");

  const outboundLatest = db
    .select({
      threadId: conversationMessages.threadId,
      lastOutboundAt:
        sql<Date | null>`max(coalesce(${conversationMessages.sentAt}, ${conversationMessages.createdAt}))`.as(
          "lastOutboundAt",
        ),
    })
    .from(conversationMessages)
    .where(eq(conversationMessages.direction, "outbound"))
    .groupBy(conversationMessages.threadId)
    .as("outboundLatest");

  const activityLatest = db
    .select({
      threadId: conversationMessages.threadId,
      lastActivityAt:
        sql<Date | null>`max(coalesce(${conversationMessages.receivedAt}, ${conversationMessages.sentAt}, ${conversationMessages.createdAt}))`.as(
          "lastActivityAt",
        ),
    })
    .from(conversationMessages)
    .where(
      sql`coalesce(${conversationMessages.metadata} ->> 'draft', 'false') <> 'true'`,
    )
    .groupBy(conversationMessages.threadId)
    .as("activityLatest");

  const totalQuery = db
    .select({ count: sql<number>`count(*)` })
    .from(conversationThreads)
    .leftJoin(contacts, eq(conversationThreads.contactId, contacts.id))
    .leftJoin(
      partnerAccounts,
      eq(contacts.partnerAccountId, partnerAccounts.id),
    )
    .leftJoin(leads, eq(conversationThreads.leadId, leads.id))
    .leftJoin(properties, eq(conversationThreads.propertyId, properties.id))
    .leftJoin(
      leadAutomationStates,
      and(
        eq(leadAutomationStates.leadId, conversationThreads.leadId),
        sql`${leadAutomationStates.channel}::text = ${conversationThreads.channel}::text`,
      ),
    );
  const totalResultPromise = whereClause
    ? totalQuery.where(whereClause)
    : totalQuery;
  const queueCountsQuery = db
    .select({
      needsReply: sql<number>`(count(*) filter (where ${scope === "customers" ? sql`(${needsReplyQueueFilter} or (${activeThreadFilter} and ${failedQueueFilter}))` : needsReplyQueueFilter}))::int`,
      waiting: sql<number>`(count(*) filter (where ${waitingQueueFilter}))::int`,
      failed: sql<number>`(count(*) filter (where ${failedQueueFilter}))::int`,
      all: sql<number>`count(*)::int`,
    })
    .from(conversationThreads)
    .leftJoin(contacts, eq(conversationThreads.contactId, contacts.id))
    .leftJoin(
      partnerAccounts,
      eq(contacts.partnerAccountId, partnerAccounts.id),
    )
    .leftJoin(leads, eq(conversationThreads.leadId, leads.id))
    .leftJoin(properties, eq(conversationThreads.propertyId, properties.id))
    .leftJoin(
      leadAutomationStates,
      and(
        eq(leadAutomationStates.leadId, conversationThreads.leadId),
        sql`${leadAutomationStates.channel}::text = ${conversationThreads.channel}::text`,
      ),
    );
  const queueCountsResultPromise = baseWhereClause
    ? queueCountsQuery.where(baseWhereClause)
    : queueCountsQuery;

  const rowsQuery = db
    .select({
      id: conversationThreads.id,
      inboxSegment: conversationThreads.inboxSegment,
      conversationKind: conversationThreads.conversationKind,
      partnerAccountId: conversationThreads.partnerAccountId,
      companyName: sql<
        string | null
      >`(select a.name from partner_accounts a where a.id=${conversationThreads.partnerAccountId})`,
      personalFollowUp: sql<boolean>`exists(select 1 from company_follow_ups f where f.account_id=${conversationThreads.partnerAccountId} and f.member_id=${memberId}::uuid)`,
      status: conversationThreads.status,
      state: conversationThreads.state,
      channel: conversationThreads.channel,
      subject: conversationThreads.subject,
      lastActivityAt: activityLatest.lastActivityAt,
      resolvedLastMessagePreview: sql<string | null>`coalesce(
        ${conversationThreads.lastMessagePreview},
        (
          select coalesce(cm.body, 'Media message')
          from conversation_messages cm
          where cm.thread_id = ${conversationThreads.id}
          order by coalesce(cm.received_at, cm.sent_at, cm.created_at) desc
          limit 1
        )
      )`,
      updatedAt: conversationThreads.updatedAt,
      stateUpdatedAt: conversationThreads.stateUpdatedAt,
      attentionHandledAt: conversationThreads.attentionHandledAt,
      staffFollowUpAt: conversationThreads.staffFollowUpAt,
      closedReason: conversationThreads.closedReason,
      closedAt: conversationThreads.closedAt,
      contactId: conversationThreads.contactId,
      leadId: sql<
        string | null
      >`case when ${conversationThreads.inboxSegment}='residential' then ${conversationThreads.leadId} else null end`,
      propertyId: sql<
        string | null
      >`case when ${conversationThreads.inboxSegment}='residential' or ${conversationThreads.conversationKind}='portal_job' then ${conversationThreads.propertyId} else null end`,
      assignedTo: conversationThreads.assignedTo,
      contactIsGeneral: sql<boolean>`exists(select 1 from contact_contexts cc where cc.contact_id=${conversationThreads.contactId} and cc.partner_account_id=${conversationThreads.partnerAccountId} and cc.is_general_contact)`,
      contactFirstName: contacts.firstName,
      contactLastName: contacts.lastName,
      contactEmail: contacts.email,
      contactPhone: contacts.phone,
      contactPhoneE164: contacts.phoneE164,
      contactSource: contacts.source,
      doNotContact: contacts.doNotContact,
      contactUpdatedAt: contacts.updatedAt,
      prospectAccountId: partnerAccounts.id,
      prospectCompany: partnerAccounts.name,
      prospectCampaign: partnerAccounts.sourceCampaign,
      prospectSegment: partnerAccounts.segment,
      propertyAddressLine1: properties.addressLine1,
      propertyAddressLine2: properties.addressLine2,
      propertyCity: properties.city,
      propertyState: properties.state,
      propertyPostalCode: properties.postalCode,
      propertyUpdatedAt: properties.updatedAt,
      assignedName: teamMembers.name,
      assignedMemberUpdatedAt: teamMembers.updatedAt,
      leadSource: leads.source,
      leadUtmSource: leads.utmSource,
      leadGclid: leads.gclid,
      leadFbclid: leads.fbclid,
      followupState: leadAutomationStates.followupState,
      followupStep: leadAutomationStates.followupStep,
      nextFollowupAt: leadAutomationStates.nextFollowupAt,
      followupPaused: leadAutomationStates.paused,
      followupDnc: leadAutomationStates.dnc,
      firstInboundAt: sql<Date | null>`(
        select min(coalesce(cm.received_at, cm.created_at))
        from conversation_messages cm
        where cm.thread_id = ${conversationThreads.id}
          and cm.direction = 'inbound'
          and coalesce(cm.metadata ->> 'draft', 'false') <> 'true'
      )`,
      lastInboundAt: inboundLatest.lastInboundAt,
      lastOutboundAt: outboundLatest.lastOutboundAt,
      lastDirection: lastDirectionForThread,
      mediaCount: mediaCountForThread,
      priorityScore: priorityScoreSql,
    })
    .from(conversationThreads)
    .leftJoin(contacts, eq(conversationThreads.contactId, contacts.id))
    .leftJoin(
      partnerAccounts,
      eq(contacts.partnerAccountId, partnerAccounts.id),
    )
    .leftJoin(leads, eq(conversationThreads.leadId, leads.id))
    .leftJoin(properties, eq(conversationThreads.propertyId, properties.id))
    .leftJoin(
      leadAutomationStates,
      and(
        eq(leadAutomationStates.leadId, conversationThreads.leadId),
        sql`${leadAutomationStates.channel}::text = ${conversationThreads.channel}::text`,
      ),
    )
    .leftJoin(teamMembers, eq(conversationThreads.assignedTo, teamMembers.id))
    .leftJoin(inboundLatest, eq(inboundLatest.threadId, conversationThreads.id))
    .leftJoin(
      outboundLatest,
      eq(outboundLatest.threadId, conversationThreads.id),
    )
    .leftJoin(
      activityLatest,
      eq(activityLatest.threadId, conversationThreads.id),
    );

  const filteredRowsQuery = whereClause
    ? rowsQuery.where(whereClause)
    : rowsQuery;
  const sortedRowsQuery =
    (queue === "needs_reply" || (!queue && view === "attention")) && !searchTerm
      ? filteredRowsQuery.orderBy(
          sql`${attentionSortBucketSql} asc`,
          sql`${activityLatest.lastActivityAt} desc nulls last`,
          sql`${priorityScoreSql} desc`,
          desc(conversationThreads.updatedAt),
        )
      : filteredRowsQuery.orderBy(
          sql`${activityLatest.lastActivityAt} desc nulls last`,
          desc(conversationThreads.updatedAt),
        );

  const [totalResult, rows, queueCountsResult] = await Promise.all([
    totalResultPromise,
    sortedRowsQuery.limit(limit).offset(offset),
    queueCountsResultPromise,
  ]);
  const total = Number(totalResult[0]?.count ?? 0);
  const queueCountsRow = queueCountsResult[0];
  const queueCounts = {
    needsReply: Number(queueCountsRow?.needsReply ?? 0),
    waiting: Number(queueCountsRow?.waiting ?? 0),
    failed: Number(queueCountsRow?.failed ?? 0),
    all: Number(queueCountsRow?.all ?? 0),
  };

  const threadIds = rows.map((row) => row.id);
  const [messageCounts, failedMessageSnapshotRows] = await Promise.all([
    threadIds.length > 0
      ? db
          .select({
            threadId: conversationMessages.threadId,
            count: sql<number>`count(*)::int`,
            queuedCount: sql<number>`(count(*) filter (where ${conversationMessages.deliveryStatus} = 'queued'))::int`,
            sentCount: sql<number>`(count(*) filter (where ${conversationMessages.deliveryStatus} = 'sent'))::int`,
            deliveredCount: sql<number>`(count(*) filter (where ${conversationMessages.deliveryStatus} = 'delivered'))::int`,
            failedCount: sql<number>`(count(*) filter (where ${conversationMessages.deliveryStatus} = 'failed' and ${conversationMessages.direction} = 'outbound' and coalesce(${conversationMessages.metadata} ->> 'draft', 'false') <> 'true' and ${conversationMessages.createdAt} > coalesce((select t.attention_handled_at from conversation_threads t where t.id=${conversationMessages.threadId}), '-infinity'::timestamptz)))::int`,
          })
          .from(conversationMessages)
          .where(inArray(conversationMessages.threadId, threadIds))
          .groupBy(conversationMessages.threadId)
      : Promise.resolve([]),
    db
      .select({
        count: sql<number>`count(*)::int`,
        lastFailedAt: sql<Date | null>`max(${conversationMessages.createdAt})`,
      })
      .from(conversationMessages)
      .innerJoin(
        conversationThreads,
        eq(conversationMessages.threadId, conversationThreads.id),
      )
      .leftJoin(contacts, eq(conversationThreads.contactId, contacts.id))
      .leftJoin(
        partnerAccounts,
        eq(contacts.partnerAccountId, partnerAccounts.id),
      )
      .where(
        and(
          eq(conversationMessages.deliveryStatus, "failed"),
          eq(conversationMessages.direction, "outbound"),
          genericInboxThreadScopeCondition(),
          outboundProspectFilter,
          scope === "outbound"
            ? undefined
            : scope === "customers"
              ? and(
                  eq(conversationThreads.conversationKind, "contact"),
                  inArray(conversationThreads.inboxSegment, [
                    "residential",
                    "partners",
                  ]),
                )
              : eq(conversationThreads.inboxSegment, segment),
          sql`${conversationMessages.createdAt} > coalesce(${conversationThreads.attentionHandledAt}, '-infinity'::timestamptz)`,
          sql`coalesce(${conversationMessages.metadata} ->> 'draft', 'false') <> 'true'`,
        ),
      ),
  ]);

  const messageCountMap = new Map<string, number>();
  const messageDeliveryCountMap = new Map<
    string,
    { queued: number; sent: number; delivered: number; failed: number }
  >();
  for (const row of messageCounts) {
    messageCountMap.set(row.threadId, Number(row.count));
    messageDeliveryCountMap.set(row.threadId, {
      queued: Number(row.queuedCount ?? 0),
      sent: Number(row.sentCount ?? 0),
      delivered: Number(row.deliveredCount ?? 0),
      failed: Number(row.failedCount ?? 0),
    });
  }

  const nextOffset = offset + rows.length;
  const failedMessageSnapshot = failedMessageSnapshotRows[0];
  const [segmentSummary] = await db
    .select({
      residential: sql<number>`count(*) filter (where ${conversationThreads.inboxSegment}='residential' and ${needsReplyQueueFilter})::int`,
      partners: sql<number>`count(*) filter (where ${conversationThreads.inboxSegment}='partners' and ${needsReplyQueueFilter})::int`,
      unassigned: sql<number>`count(*) filter (where ${conversationThreads.inboxSegment}='unassigned' and exists(select 1 from conversation_messages m where m.thread_id=${conversationThreads.id} and coalesce(m.metadata->>'draft','false')<>'true'))::int`,
    })
    .from(conversationThreads)
    .leftJoin(contacts, eq(conversationThreads.contactId, contacts.id))
    .where(genericInboxThreadScopeCondition());
  const snapshotRevision = {
    segment,
    memberId,
    segmentSummary,
    queue: queue ?? null,
    queueCounts,
    segmentCounts: segmentSummary,
    total,
    limit,
    offset,
    globalFailedMessageCount: Number(failedMessageSnapshot?.count ?? 0),
    globalLastFailedAt: failedMessageSnapshot?.lastFailedAt ?? null,
    threads: rows.map((row) => ({
      id: row.id,
      inboxSegment: row.inboxSegment,
      conversationKind: row.conversationKind,
      partnerAccountId: row.partnerAccountId,
      companyName: row.companyName,
      personalFollowUp: row.personalFollowUp,
      status: row.status,
      state: row.state,
      channel: row.channel,
      lastActivityAt: row.lastActivityAt,
      updatedAt: row.updatedAt,
      stateUpdatedAt: row.stateUpdatedAt,
      attentionHandledAt: row.attentionHandledAt,
      closedReason: row.closedReason,
      closedAt: row.closedAt,
      assignedTo: row.assignedTo,
      assignedMemberUpdatedAt: row.assignedMemberUpdatedAt,
      contactId: row.contactId,
      contactUpdatedAt: row.contactUpdatedAt,
      propertyId: row.propertyId,
      propertyUpdatedAt: row.propertyUpdatedAt,
      followup: [
        row.followupState,
        row.followupStep,
        row.nextFollowupAt,
        row.followupPaused,
        row.followupDnc,
      ],
      firstInboundAt: row.firstInboundAt,
      lastInboundAt: row.lastInboundAt,
      lastOutboundAt: row.lastOutboundAt,
      lastDirection: row.lastDirection,
      mediaCount: row.mediaCount,
      priorityScore: row.priorityScore,
      messageCount: messageCountMap.get(row.id) ?? 0,
      deliveryCounts: messageDeliveryCountMap.get(row.id) ?? {
        queued: 0,
        sent: 0,
        delivered: 0,
        failed: 0,
      },
    })),
  };
  const snapshot = {
    signature: buildInboxSnapshotSignature(snapshotRevision),
    total,
    limit,
    offset,
    nextOffset: nextOffset < total ? nextOffset : null,
  };

  if (snapshotOnly) {
    return NextResponse.json({ ok: true, snapshot });
  }

  const [serviceArea, facebookSessions] = await Promise.all([
    getServiceAreaPolicy(db),
    threadIds.length > 0
      ? db
          .select({
            threadId: facebookSalesAutopilotSessions.threadId,
            stage: facebookSalesAutopilotSessions.stage,
            autonomyMode: facebookSalesAutopilotSessions.autonomyMode,
            lastDecision: facebookSalesAutopilotSessions.lastDecision,
            lastDecisionReason:
              facebookSalesAutopilotSessions.lastDecisionReason,
            lastHumanReviewReason:
              facebookSalesAutopilotSessions.lastHumanReviewReason,
            quoteLowCents: facebookSalesAutopilotSessions.quoteLowCents,
            quoteHighCents: facebookSalesAutopilotSessions.quoteHighCents,
            updatedAt: facebookSalesAutopilotSessions.updatedAt,
          })
          .from(facebookSalesAutopilotSessions)
          .where(inArray(facebookSalesAutopilotSessions.threadId, threadIds))
      : Promise.resolve([]),
  ]);

  const facebookSessionMap = new Map<
    string,
    (typeof facebookSessions)[number]
  >();
  for (const session of facebookSessions) {
    facebookSessionMap.set(session.threadId, session);
  }

  const normalizeIsoTimestamp = (value: unknown): string | null => {
    if (value instanceof Date) return value.toISOString();
    if (
      value &&
      typeof (value as { toISOString?: unknown }).toISOString === "function"
    ) {
      try {
        return (value as { toISOString: () => string }).toISOString();
      } catch {
        // ignore
      }
    }
    if (typeof value === "string") {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
    }
    return null;
  };

  const threads = rows.map((row) => {
    const contactName = row.contactIsGeneral
      ? "General contact"
      : [row.contactFirstName, row.contactLastName]
          .filter(Boolean)
          .join(" ")
          .trim();
    const normalizedPostalCode = normalizePostalCode(
      row.propertyPostalCode ?? null,
    );
    const outOfArea =
      normalizedPostalCode !== null
        ? !isPostalCodeAllowed(normalizedPostalCode, serviceArea)
        : null;
    const lastActivityIso = normalizeIsoTimestamp(
      row.lastActivityAt as unknown,
    );
    const firstInboundIso = normalizeIsoTimestamp(
      row.firstInboundAt as unknown,
    );
    const lastInboundIso = normalizeIsoTimestamp(row.lastInboundAt as unknown);
    const lastOutboundIso = normalizeIsoTimestamp(
      row.lastOutboundAt as unknown,
    );
    const updatedAtIso = normalizeIsoTimestamp(row.updatedAt as unknown);
    const stateUpdatedAtIso = normalizeIsoTimestamp(
      row.stateUpdatedAt as unknown,
    );
    const attentionHandledIso = normalizeIsoTimestamp(
      row.attentionHandledAt as unknown,
    );
    const closedAtIso = normalizeIsoTimestamp(row.closedAt as unknown);
    const nextFollowupIso = normalizeIsoTimestamp(
      row.staffFollowUpAt as unknown,
    );
    const sourceFamily = classifySourceFamily({
      leadSource: row.leadSource,
      leadUtmSource: row.leadUtmSource,
      leadGclid: row.leadGclid,
      leadFbclid: row.leadFbclid,
      contactSource: row.contactSource,
      channel: row.channel,
    });
    const facebookSession = facebookSessionMap.get(row.id);
    const lastInboundMs = lastInboundIso ? Date.parse(lastInboundIso) : NaN;
    const lastOutboundMs = lastOutboundIso ? Date.parse(lastOutboundIso) : NaN;
    const handledMs = attentionHandledIso
      ? Date.parse(attentionHandledIso)
      : NaN;
    const nextFollowupMs = nextFollowupIso ? Date.parse(nextFollowupIso) : NaN;
    const doNotContact = row.doNotContact === true;
    const isClosed = row.status === "closed";
    const followupDue =
      Number.isFinite(nextFollowupMs) && nextFollowupMs <= now.getTime();
    const needsReply =
      Number.isFinite(lastInboundMs) &&
      lastInboundMs >
        Math.max(
          Number.isFinite(lastOutboundMs) ? lastOutboundMs : -Infinity,
          Number.isFinite(handledMs) ? handledMs : -Infinity,
        );
    const newUnrepliedLead =
      Boolean(row.leadId) &&
      !Number.isFinite(lastOutboundMs) &&
      !Number.isFinite(handledMs);
    const needsAttention =
      !isClosed &&
      !doNotContact &&
      (followupDue || needsReply || newUnrepliedLead);
    const attentionReason = doNotContact
      ? "dnc"
      : isClosed
        ? (row.closedReason ?? "closed")
        : followupDue
          ? "follow_up_due"
          : needsReply
            ? "needs_reply"
            : newUnrepliedLead
              ? "new_lead"
              : row.lastDirection === "outbound"
                ? "waiting"
                : null;
    const waitingSince = followupDue
      ? nextFollowupIso
      : needsReply || newUnrepliedLead
        ? (lastInboundIso ?? updatedAtIso)
        : null;
    return {
      id: row.id,
      inboxSegment: row.inboxSegment,
      conversationKind: row.conversationKind,
      partnerAccountId: row.partnerAccountId,
      companyName: row.companyName,
      personalFollowUp: row.personalFollowUp,
      status: row.status,
      state: row.state,
      channel: row.channel,
      subject: row.subject ?? null,
      sourceFamily,
      lastMessagePreview: row.resolvedLastMessagePreview ?? null,
      lastMessageAt: lastActivityIso,
      updatedAt: updatedAtIso,
      stateUpdatedAt: stateUpdatedAtIso,
      firstInboundAt: firstInboundIso,
      lastInboundAt: lastInboundIso,
      lastOutboundAt: lastOutboundIso,
      attentionHandledAt: attentionHandledIso,
      staffFollowUpAt: row.staffFollowUpAt?.toISOString() ?? null,
      waitingSince,
      attentionReason,
      needsAttention,
      priorityScore: Number(row.priorityScore ?? 0),
      closedReason: row.closedReason ?? null,
      closedAt: closedAtIso,
      doNotContact,
      mediaCount: Number(row.mediaCount ?? 0),
      contact: row.contactId
        ? {
            id: row.contactId,
            name: contactName || "Contact",
            email: row.contactEmail ?? null,
            phone: row.contactPhoneE164 ?? row.contactPhone ?? null,
          }
        : null,
      prospect:
        scope === "outbound" && row.prospectAccountId
          ? {
              accountId: row.prospectAccountId,
              company: row.prospectCompany ?? "Prospect company",
              campaign: row.prospectCampaign ?? null,
              segment: row.prospectSegment ?? null,
            }
          : null,
      property: row.propertyId
        ? {
            id: row.propertyId,
            addressLine1: row.propertyAddressLine1 ?? "",
            addressLine2: row.propertyAddressLine2 ?? null,
            city: row.propertyCity ?? "",
            state: row.propertyState ?? "",
            postalCode: row.propertyPostalCode ?? "",
            outOfArea,
          }
        : null,
      leadId: row.leadId ?? null,
      assignedTo: row.assignedTo
        ? {
            id: row.assignedTo,
            name: row.assignedName ?? "Assigned",
          }
        : null,
      messageCount: messageCountMap.get(row.id) ?? 0,
      failedMessageCount: messageDeliveryCountMap.get(row.id)?.failed ?? 0,
      followup: row.leadId
        ? {
            state: row.followupState ?? null,
            step:
              typeof row.followupStep === "number" ? row.followupStep : null,
            nextAt: nextFollowupIso,
          }
        : null,
      facebookSales: facebookSession
        ? {
            stage: facebookSession.stage,
            autonomyMode: facebookSession.autonomyMode,
            lastDecision: facebookSession.lastDecision ?? null,
            lastDecisionReason: facebookSession.lastDecisionReason ?? null,
            lastHumanReviewReason:
              facebookSession.lastHumanReviewReason ?? null,
            quoteLowCents: facebookSession.quoteLowCents ?? null,
            quoteHighCents: facebookSession.quoteHighCents ?? null,
            updatedAt: normalizeIsoTimestamp(facebookSession.updatedAt),
          }
        : null,
    };
  });

  return NextResponse.json({
    threads,
    scope,
    queue: queue ?? null,
    queueCounts,
    segmentCounts: segmentSummary,
    snapshot,
    pagination: {
      limit,
      offset,
      total,
      nextOffset: nextOffset < total ? nextOffset : null,
    },
  });
}

export async function POST(request: NextRequest): Promise<Response> {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const permissionError = await requirePermission(request, "messages.send");
  if (permissionError) return permissionError;

  const payload = (await request.json().catch(() => null)) as {
    contactId?: string;
    segment?: string;
    accountId?: string;
    leadId?: string;
    propertyId?: string;
    status?: string;
    state?: string;
    channel?: string;
    subject?: string;
    message?: string;
    direction?: string;
  } | null;

  if (!payload || typeof payload !== "object") {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }

  const status = isStatus(payload.status ?? null)
    ? (payload.status as ThreadStatus)
    : "open";
  const channel = isChannel(payload.channel ?? null)
    ? (payload.channel as Channel)
    : "sms";
  if (payload.state && !isConversationState(payload.state)) {
    return NextResponse.json({ error: "invalid_state" }, { status: 400 });
  }
  const state = isConversationState(payload.state ?? null)
    ? (payload.state as ThreadState)
    : "new";

  let contactId =
    typeof payload.contactId === "string" ? payload.contactId.trim() : "";
  const leadId =
    typeof payload.leadId === "string" ? payload.leadId.trim() : "";
  let propertyId =
    typeof payload.propertyId === "string" ? payload.propertyId.trim() : "";

  if (!contactId && !leadId) {
    return NextResponse.json(
      { error: "contact_or_lead_required" },
      { status: 400 },
    );
  }

  const subject =
    typeof payload.subject === "string" && payload.subject.trim().length > 0
      ? payload.subject.trim()
      : null;
  const messageBody =
    typeof payload.message === "string" ? payload.message.trim() : "";
  const direction =
    payload.direction === "inbound" || payload.direction === "internal"
      ? payload.direction
      : "outbound";

  const actor = getAuditActorFromRequest(request);
  const db = getDb();

  let result: {
    thread: typeof conversationThreads.$inferSelect;
    message: typeof conversationMessages.$inferSelect | null;
  };
  try {
    result = await db.transaction(async (tx) => {
      let contactRecord =
        contactId.length > 0
          ? await tx
              .select({
                id: contacts.id,
                firstName: contacts.firstName,
                lastName: contacts.lastName,
                email: contacts.email,
                phone: contacts.phone,
                phoneE164: contacts.phoneE164,
              })
              .from(contacts)
              .where(eq(contacts.id, contactId))
              .limit(1)
              .then((rows) => rows[0])
          : undefined;

      if (!contactRecord && leadId) {
        const [leadRow] = await tx
          .select({
            contactId: leads.contactId,
            propertyId: leads.propertyId,
          })
          .from(leads)
          .where(eq(leads.id, leadId))
          .limit(1);
        if (leadRow?.contactId) {
          contactId = leadRow.contactId;
          propertyId = propertyId || leadRow.propertyId || "";
          contactRecord = await tx
            .select({
              id: contacts.id,
              firstName: contacts.firstName,
              lastName: contacts.lastName,
              email: contacts.email,
              phone: contacts.phone,
              phoneE164: contacts.phoneE164,
            })
            .from(contacts)
            .where(eq(contacts.id, leadRow.contactId))
            .limit(1)
            .then((rows) => rows[0]);
        }
      }

      if (!contactId) {
        throw new Error("contact_not_found");
      }
      if (direction === "outbound" && messageBody.length > 0) {
        await requireActiveContactForDirectOutbound(tx, contactId);
      }

      const context = await resolveContactContext(
        tx,
        contactId,
        payload.segment
          ? {
              inboxSegment: parseInboxSegment(payload.segment),
              partnerAccountId: payload.accountId ?? null,
            }
          : undefined,
      );
      if (context.inboxSegment === "unassigned")
        throw new Error("Choose a residential or company conversation first.");
      const now = new Date();
      const [thread] = await tx
        .insert(conversationThreads)
        .values({
          ...context,
          leadId:
            context.inboxSegment === "residential" ? leadId || null : null,
          contactId,
          propertyId: propertyId || null,
          staffScope: "general",
          status,
          state,
          channel,
          subject,
          stateUpdatedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      if (!thread) {
        throw new Error("thread_create_failed");
      }

      let contactParticipantId: string | null = null;
      if (contactRecord?.id) {
        const displayName = [contactRecord.firstName, contactRecord.lastName]
          .filter(Boolean)
          .join(" ")
          .trim();
        const externalAddress =
          channel === "email"
            ? contactRecord.email
            : (contactRecord.phoneE164 ?? contactRecord.phone ?? null);

        const [participant] = await tx
          .insert(conversationParticipants)
          .values({
            threadId: thread.id,
            participantType: "contact",
            contactId: contactRecord.id,
            externalAddress,
            displayName: displayName || "Contact",
            createdAt: new Date(),
          })
          .returning();

        contactParticipantId = participant?.id ?? null;
      }

      let messageRecord: typeof conversationMessages.$inferSelect | null = null;

      if (messageBody.length > 0) {
        let participantId = contactParticipantId;
        if (direction !== "inbound") {
          const [teamParticipant] = await tx
            .insert(conversationParticipants)
            .values({
              threadId: thread.id,
              participantType: "team",
              teamMemberId: actor.id ?? null,
              displayName: actor.label ?? "Team Console",
              createdAt: new Date(),
            })
            .returning();
          participantId = teamParticipant?.id ?? null;
        }

        const now = new Date();
        const deliveryStatus =
          direction === "inbound"
            ? "delivered"
            : direction === "internal"
              ? "sent"
              : "queued";

        const [message] = await tx
          .insert(conversationMessages)
          .values({
            threadId: thread.id,
            participantId,
            direction,
            channel,
            subject,
            body: messageBody,
            deliveryStatus,
            sentAt: deliveryStatus === "sent" ? now : null,
            receivedAt: direction === "inbound" ? now : null,
            createdAt: now,
          })
          .returning();

        messageRecord = message ?? null;

        await tx
          .update(conversationThreads)
          .set({
            lastMessagePreview: messageBody.slice(0, 140),
            lastMessageAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(conversationThreads.id, thread.id),
              genericInboxThreadScopeCondition(),
            ),
          );

        if (direction === "outbound") {
          await tx.insert(outboxEvents).values({
            type: "message.send",
            payload: {
              messageId: message?.id ?? null,
            },
            createdAt: now,
          });
        }
      }

      return { thread, message: messageRecord };
    });
  } catch (error) {
    if (error instanceof TeamMutationFailure) {
      return teamMutationExceptionResponse(error);
    }
    const message =
      error instanceof Error ? error.message : "thread_create_failed";
    const status = message === "contact_not_found" ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }

  await recordAuditEvent({
    actor,
    action: "thread.created",
    entityType: "conversation_thread",
    entityId: result.thread.id,
    meta: {
      channel: result.thread.channel,
      status: result.thread.status,
      state: result.thread.state,
    },
  });

  if (result.message) {
    await recordAuditEvent({
      actor,
      action: direction === "inbound" ? "message.received" : "message.queued",
      entityType: "conversation_message",
      entityId: result.message.id,
      meta: { threadId: result.thread.id, channel },
    });
  }

  return NextResponse.json({
    thread: {
      id: result.thread.id,
      status: result.thread.status,
      state: result.thread.state,
      channel: result.thread.channel,
      subject: result.thread.subject ?? null,
      stateUpdatedAt: result.thread.stateUpdatedAt
        ? result.thread.stateUpdatedAt.toISOString()
        : null,
      leadId: result.thread.leadId ?? null,
      contactId: result.thread.contactId ?? null,
      propertyId: result.thread.propertyId ?? null,
    },
  });
}
