import { getVerifiedRequestActor } from "@/lib/verified-actor-context";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { and, asc, desc, eq, gt, inArray, lt, lte, or, sql } from "drizzle-orm";
import {
  getDb,
  conversationThreads,
  conversationMessages,
  conversationParticipants,
  contacts,
  crmPipeline,
  leadAutomationStates,
  properties,
  teamMembers,
  messageDeliveryEvents,
  partnerAccounts,
} from "@/db";
import {
  canTransitionConversationState,
  isConversationState,
  type ConversationState,
} from "@/lib/conversation-state";
import {
  getServiceAreaPolicy,
  isPostalCodeAllowed,
  normalizePostalCode,
} from "@/lib/policy";
import { requirePermission } from "@/lib/permissions";
import { isAdminRequest } from "../../../../web/admin";
import { getAuditActorFromRequest, recordAuditEvent } from "@/lib/audit";
import {
  buildInboxThreadMessagePageMetadata,
  parseInboxThreadId,
  parseInboxThreadMessageQuery,
  type InboxThreadMessageKey,
} from "@/lib/inbox-thread-message-pagination";
import { genericInboxThreadScopeCondition } from "@/lib/inbox-staff-scope";
import {
  activeOutboundProspectCondition,
  parseInboxThreadScope,
} from "@/lib/inbox-outbound-scope";

const THREAD_STATUS = ["open", "pending", "closed"] as const;
const CLOSE_REASONS = ["lost", "do_not_contact", "closed", "spam"] as const;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type ThreadStatus = (typeof THREAD_STATUS)[number];
type ThreadState = ConversationState;
type CloseReason = (typeof CLOSE_REASONS)[number];

function isStatus(value: string | null): value is ThreadStatus {
  return value ? (THREAD_STATUS as readonly string[]).includes(value) : false;
}

function isCloseReason(value: string | null): value is CloseReason {
  return value ? (CLOSE_REASONS as readonly string[]).includes(value) : false;
}

function invalidMessagePage(field: string, message: string): NextResponse {
  return NextResponse.json(
    { error: "invalid_message_pagination", field, message },
    { status: 422, headers: { "Cache-Control": "no-store" } },
  );
}

function staleMessagePage(): NextResponse {
  return NextResponse.json(
    {
      error: "stale_message_cursor",
      message:
        "That conversation page changed while it was open. Return to the newest messages and try again.",
      retryable: true,
    },
    { status: 409, headers: { "Cache-Control": "no-store" } },
  );
}

function messageCreatedAtBefore(timestamp: string) {
  return sql<boolean>`${conversationMessages.createdAt} < ${timestamp}::timestamptz`;
}

function messageCreatedAtAfter(timestamp: string) {
  return sql<boolean>`${conversationMessages.createdAt} > ${timestamp}::timestamptz`;
}

function messageCreatedAtEquals(timestamp: string) {
  return sql<boolean>`${conversationMessages.createdAt} = ${timestamp}::timestamptz`;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ threadId: string }> },
): Promise<Response> {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const permissionError = await requirePermission(request, "messages.read");
  if (permissionError) return permissionError;

  const { threadId: rawThreadId } = await context.params;
  const parsedThreadId = parseInboxThreadId(rawThreadId);
  if (!parsedThreadId.ok) {
    return NextResponse.json(
      {
        error: parsedThreadId.error,
        field: "threadId",
        message: parsedThreadId.message,
      },
      {
        status: parsedThreadId.status,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  const { threadId } = parsedThreadId;

  const parsedScope = parseInboxThreadScope(
    request.nextUrl.searchParams.get("scope"),
  );
  if (!parsedScope.ok) {
    return NextResponse.json({ error: "invalid_scope" }, { status: 422 });
  }
  const campaign = request.nextUrl.searchParams.get("campaign")?.trim() || null;
  if (campaign && (parsedScope.scope !== "outbound" || campaign.length > 160)) {
    return NextResponse.json({ error: "invalid_campaign" }, { status: 422 });
  }
  const segment = request.nextUrl.searchParams.get("segment")?.trim() || null;
  if (segment && (parsedScope.scope !== "outbound" || segment.length > 160)) {
    return NextResponse.json({ error: "invalid_segment" }, { status: 422 });
  }
  const outboundMemberId =
    request.nextUrl.searchParams.get("memberId")?.trim() || null;
  if (
    outboundMemberId &&
    (parsedScope.scope !== "outbound" || !UUID_RE.test(outboundMemberId))
  ) {
    return NextResponse.json({ error: "invalid_member_id" }, { status: 422 });
  }
  const messageSearchParams = new URLSearchParams(request.nextUrl.searchParams);
  messageSearchParams.delete("scope");
  messageSearchParams.delete("campaign");
  messageSearchParams.delete("segment");
  messageSearchParams.delete("memberId");
  const parsedMessageQuery = parseInboxThreadMessageQuery(
    messageSearchParams,
    threadId,
  );
  if (!parsedMessageQuery.ok) {
    return invalidMessagePage(
      parsedMessageQuery.field,
      parsedMessageQuery.message,
    );
  }
  const { limit: messageLimit, cursor: messageCursor } =
    parsedMessageQuery.query;

  const db = getDb();
  const [threadRow] = await db
    .select({
      id: conversationThreads.id,
      inboxSegment: conversationThreads.inboxSegment,
      conversationKind: conversationThreads.conversationKind,
      companyName: sql<
        string | null
      >`(select a.name from partner_accounts a where a.id=${conversationThreads.partnerAccountId})`,
      personalFollowUp: sql<boolean>`exists(select 1 from company_follow_ups f where f.account_id=${conversationThreads.partnerAccountId} and f.member_id=${getVerifiedRequestActor(request)?.id ?? null}::uuid)`,
      partnerAccountId: conversationThreads.partnerAccountId,
      partnerBookingId: conversationThreads.partnerBookingId,
      portalVisible: conversationThreads.portalVisible,
      status: conversationThreads.status,
      state: conversationThreads.state,
      channel: conversationThreads.channel,
      subject: conversationThreads.subject,
      lastMessagePreview: conversationThreads.lastMessagePreview,
      lastMessageAt: conversationThreads.lastMessageAt,
      updatedAt: conversationThreads.updatedAt,
      createdAt: conversationThreads.createdAt,
      stateUpdatedAt: conversationThreads.stateUpdatedAt,
      attentionHandledAt: conversationThreads.attentionHandledAt,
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
      doNotContact: contacts.doNotContact,
      doNotContactReason: contacts.doNotContactReason,
      prospectAccountId: partnerAccounts.id,
      prospectCompany: partnerAccounts.name,
      prospectCampaign: partnerAccounts.sourceCampaign,
      prospectSegment: partnerAccounts.segment,
      propertyAddressLine1: properties.addressLine1,
      propertyAddressLine2: properties.addressLine2,
      propertyCity: properties.city,
      propertyState: properties.state,
      propertyPostalCode: properties.postalCode,
      assignedName: teamMembers.name,
      lastInboundAt: sql<Date | null>`(
        select max(coalesce(cm.received_at, cm.created_at))
        from conversation_messages cm
        where cm.thread_id = ${conversationThreads.id} and cm.direction = 'inbound'
      )`,
    })
    .from(conversationThreads)
    .leftJoin(contacts, eq(conversationThreads.contactId, contacts.id))
    .leftJoin(
      partnerAccounts,
      eq(contacts.partnerAccountId, partnerAccounts.id),
    )
    .leftJoin(properties, eq(conversationThreads.propertyId, properties.id))
    .leftJoin(teamMembers, eq(conversationThreads.assignedTo, teamMembers.id))
    .where(
      and(
        eq(conversationThreads.id, threadId),
        genericInboxThreadScopeCondition(),
        parsedScope.scope === "outbound"
          ? and(
              activeOutboundProspectCondition({
                campaign,
                segment,
                memberId: outboundMemberId,
              }),
              eq(conversationThreads.inboxSegment, "partners"),
              eq(conversationThreads.partnerAccountId, partnerAccounts.id),
            )
          : undefined,
      ),
    )
    .limit(1);

  if (!threadRow) {
    return NextResponse.json({ error: "thread_not_found" }, { status: 404 });
  }

  const serviceArea = await getServiceAreaPolicy(db);
  const normalizedPostalCode = normalizePostalCode(
    threadRow.propertyPostalCode ?? null,
  );
  const outOfArea =
    normalizedPostalCode !== null
      ? !isPostalCodeAllowed(normalizedPostalCode, serviceArea)
      : null;

  const participantRows = await db
    .select({
      id: conversationParticipants.id,
      participantType: conversationParticipants.participantType,
      contactId: conversationParticipants.contactId,
      teamMemberId: conversationParticipants.teamMemberId,
      displayName: conversationParticipants.displayName,
      externalAddress: conversationParticipants.externalAddress,
      createdAt: conversationParticipants.createdAt,
      teamMemberName: teamMembers.name,
      contactFirstName: contacts.firstName,
      contactLastName: contacts.lastName,
      contactEmail: contacts.email,
      contactPhone: contacts.phone,
      contactPhoneE164: contacts.phoneE164,
    })
    .from(conversationParticipants)
    .leftJoin(
      teamMembers,
      eq(conversationParticipants.teamMemberId, teamMembers.id),
    )
    .leftJoin(contacts, eq(conversationParticipants.contactId, contacts.id))
    .where(eq(conversationParticipants.threadId, threadId));

  const participants = participantRows.map((row) => ({
    id: row.id,
    type: row.participantType,
    displayName: row.displayName ?? row.teamMemberName ?? null,
    externalAddress: row.externalAddress ?? null,
    contact: row.contactId
      ? {
          id: row.contactId,
          name:
            [row.contactFirstName, row.contactLastName]
              .filter(Boolean)
              .join(" ")
              .trim() || "Contact",
          email: row.contactEmail ?? null,
          phone: row.contactPhoneE164 ?? row.contactPhone ?? null,
        }
      : null,
    teamMember: row.teamMemberId
      ? {
          id: row.teamMemberId,
          name: row.teamMemberName ?? "Team",
        }
      : null,
    createdAt: row.createdAt.toISOString(),
  }));

  const snapshotCondition = messageCursor
    ? or(
        messageCreatedAtBefore(messageCursor.snapshotCreatedAt),
        and(
          messageCreatedAtEquals(messageCursor.snapshotCreatedAt),
          lte(conversationMessages.id, messageCursor.snapshotId),
        ),
      )
    : undefined;
  const anchorCondition = messageCursor
    ? messageCursor.direction === "older"
      ? or(
          messageCreatedAtBefore(messageCursor.anchorCreatedAt),
          and(
            messageCreatedAtEquals(messageCursor.anchorCreatedAt),
            lt(conversationMessages.id, messageCursor.anchorId),
          ),
        )
      : or(
          messageCreatedAtAfter(messageCursor.anchorCreatedAt),
          and(
            messageCreatedAtEquals(messageCursor.anchorCreatedAt),
            gt(conversationMessages.id, messageCursor.anchorId),
          ),
        )
    : undefined;

  const fetchedMessageRows = await db
    .select({
      id: conversationMessages.id,
      threadId: conversationMessages.threadId,
      participantId: conversationMessages.participantId,
      direction: conversationMessages.direction,
      channel: conversationMessages.channel,
      subject: conversationMessages.subject,
      body: conversationMessages.body,
      mediaUrls: conversationMessages.mediaUrls,
      toAddress: conversationMessages.toAddress,
      fromAddress: conversationMessages.fromAddress,
      deliveryStatus: conversationMessages.deliveryStatus,
      provider: conversationMessages.provider,
      providerMessageId: conversationMessages.providerMessageId,
      sentAt: conversationMessages.sentAt,
      receivedAt: conversationMessages.receivedAt,
      metadata: conversationMessages.metadata,
      createdAtKey: sql<string>`to_char(
        ${conversationMessages.createdAt} AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
      )`.as("message_created_at_key"),
      participantType: conversationParticipants.participantType,
      participantName: conversationParticipants.displayName,
      participantTeamName: teamMembers.name,
      participantContactFirstName: contacts.firstName,
      participantContactLastName: contacts.lastName,
    })
    .from(conversationMessages)
    .leftJoin(
      conversationParticipants,
      eq(conversationMessages.participantId, conversationParticipants.id),
    )
    .leftJoin(
      teamMembers,
      eq(conversationParticipants.teamMemberId, teamMembers.id),
    )
    .leftJoin(contacts, eq(conversationParticipants.contactId, contacts.id))
    .where(
      and(
        eq(conversationMessages.threadId, threadId),
        snapshotCondition,
        anchorCondition,
      ),
    )
    .orderBy(
      ...(messageCursor?.direction === "newer"
        ? [asc(conversationMessages.createdAt), asc(conversationMessages.id)]
        : [
            desc(conversationMessages.createdAt),
            desc(conversationMessages.id),
          ]),
    )
    .limit(messageLimit + 1);

  const hasExtraInRequestedDirection = fetchedMessageRows.length > messageLimit;
  const requestedMessageRows = hasExtraInRequestedDirection
    ? fetchedMessageRows.slice(0, messageLimit)
    : fetchedMessageRows;
  const visibleMessageRows =
    messageCursor?.direction === "newer"
      ? requestedMessageRows
      : [...requestedMessageRows].reverse();

  if (messageCursor && visibleMessageRows.length === 0) {
    return staleMessagePage();
  }

  const snapshot: InboxThreadMessageKey | null = messageCursor
    ? {
        createdAt: messageCursor.snapshotCreatedAt,
        id: messageCursor.snapshotId,
      }
    : fetchedMessageRows[0]
      ? {
          createdAt: fetchedMessageRows[0].createdAtKey,
          id: fetchedMessageRows[0].id,
        }
      : null;
  let hasOlder =
    messageCursor?.direction === "newer" ? false : hasExtraInRequestedDirection;
  let hasNewer =
    messageCursor?.direction === "newer" ? hasExtraInRequestedDirection : false;

  if (messageCursor && snapshot && visibleMessageRows.length > 0) {
    if (messageCursor.direction === "older") {
      const newestVisible = visibleMessageRows.at(-1)!;
      const [newerRow] = await db
        .select({ id: conversationMessages.id })
        .from(conversationMessages)
        .where(
          and(
            eq(conversationMessages.threadId, threadId),
            snapshotCondition,
            or(
              messageCreatedAtAfter(newestVisible.createdAtKey),
              and(
                messageCreatedAtEquals(newestVisible.createdAtKey),
                gt(conversationMessages.id, newestVisible.id),
              ),
            ),
          ),
        )
        .limit(1);
      hasNewer = Boolean(newerRow);
    } else {
      const oldestVisible = visibleMessageRows[0]!;
      const [olderRow] = await db
        .select({ id: conversationMessages.id })
        .from(conversationMessages)
        .where(
          and(
            eq(conversationMessages.threadId, threadId),
            snapshotCondition,
            or(
              messageCreatedAtBefore(oldestVisible.createdAtKey),
              and(
                messageCreatedAtEquals(oldestVisible.createdAtKey),
                lt(conversationMessages.id, oldestVisible.id),
              ),
            ),
          ),
        )
        .limit(1);
      hasOlder = Boolean(olderRow);
    }
  }

  const messagePage = buildInboxThreadMessagePageMetadata({
    threadId,
    limit: messageLimit,
    visible: visibleMessageRows.map((row) => ({
      createdAt: row.createdAtKey,
      id: row.id,
    })),
    snapshot,
    position: messageCursor ? "history" : "newest",
    hasOlder,
    hasNewer,
  });

  const messageIds = visibleMessageRows.map((row) => row.id);
  const deliveryRows =
    messageIds.length > 0
      ? await db
          .select({
            id: messageDeliveryEvents.id,
            messageId: messageDeliveryEvents.messageId,
            status: messageDeliveryEvents.status,
            detail: messageDeliveryEvents.detail,
            provider: messageDeliveryEvents.provider,
            occurredAt: messageDeliveryEvents.occurredAt,
          })
          .from(messageDeliveryEvents)
          .where(inArray(messageDeliveryEvents.messageId, messageIds))
          .orderBy(
            asc(messageDeliveryEvents.occurredAt),
            asc(messageDeliveryEvents.id),
          )
      : [];

  const deliveryMap = new Map<string, typeof deliveryRows>();
  for (const event of deliveryRows) {
    if (!deliveryMap.has(event.messageId)) {
      deliveryMap.set(event.messageId, []);
    }
    deliveryMap.get(event.messageId)!.push(event);
  }

  const messages = visibleMessageRows.map((row) => {
    const participantName =
      row.participantName ??
      row.participantTeamName ??
      [row.participantContactFirstName, row.participantContactLastName]
        .filter(Boolean)
        .join(" ")
        .trim();
    return {
      id: row.id,
      threadId: row.threadId,
      participantId: row.participantId ?? null,
      participantType: row.participantType ?? null,
      participantName: participantName || null,
      direction: row.direction,
      channel: row.channel,
      subject: row.subject ?? null,
      body: row.body,
      mediaUrls: row.mediaUrls ?? [],
      toAddress: row.toAddress ?? null,
      fromAddress: row.fromAddress ?? null,
      deliveryStatus: row.deliveryStatus,
      provider: row.provider ?? null,
      providerMessageId: row.providerMessageId ?? null,
      sentAt: row.sentAt ? row.sentAt.toISOString() : null,
      receivedAt: row.receivedAt ? row.receivedAt.toISOString() : null,
      metadata: row.metadata ?? null,
      createdAt: row.createdAtKey,
      deliveryEvents:
        deliveryMap.get(row.id)?.map((event) => ({
          id: event.id,
          status: event.status,
          detail: event.detail ?? null,
          provider: event.provider ?? null,
          occurredAt: event.occurredAt.toISOString(),
        })) ?? [],
    };
  });

  const contactName = threadRow.contactIsGeneral
    ? "General contact"
    : [threadRow.contactFirstName, threadRow.contactLastName]
        .filter(Boolean)
        .join(" ")
        .trim();
  const rawLastInbound = threadRow.lastInboundAt as unknown;
  const lastInboundIso =
    rawLastInbound instanceof Date
      ? rawLastInbound.toISOString()
      : typeof rawLastInbound === "string"
        ? rawLastInbound
        : null;

  return NextResponse.json(
    {
      ok: true,
      thread: {
        id: threadRow.id,
        inboxSegment: threadRow.inboxSegment,
        conversationKind: threadRow.conversationKind,
        partnerAccountId: threadRow.partnerAccountId,
        companyName: threadRow.companyName,
        personalFollowUp: threadRow.personalFollowUp,
        partnerJob:
          threadRow.portalVisible &&
          threadRow.partnerAccountId &&
          threadRow.partnerBookingId
            ? {
                accountId: threadRow.partnerAccountId,
                jobId: threadRow.partnerBookingId,
              }
            : null,
        prospect:
          parsedScope.scope === "outbound" && threadRow.prospectAccountId
            ? {
                accountId: threadRow.prospectAccountId,
                company: threadRow.prospectCompany ?? "Prospect company",
                campaign: threadRow.prospectCampaign ?? null,
                segment: threadRow.prospectSegment ?? null,
              }
            : null,
        status: threadRow.status,
        state: threadRow.state,
        channel: threadRow.channel,
        subject: threadRow.subject ?? null,
        lastMessagePreview: threadRow.lastMessagePreview ?? null,
        lastMessageAt: threadRow.lastMessageAt
          ? threadRow.lastMessageAt.toISOString()
          : null,
        updatedAt: threadRow.updatedAt
          ? threadRow.updatedAt.toISOString()
          : null,
        createdAt: threadRow.createdAt.toISOString(),
        lastInboundAt: lastInboundIso,
        stateUpdatedAt: threadRow.stateUpdatedAt
          ? threadRow.stateUpdatedAt.toISOString()
          : null,
        attentionHandledAt: threadRow.attentionHandledAt
          ? threadRow.attentionHandledAt.toISOString()
          : null,
        closedReason: threadRow.closedReason ?? null,
        closedAt: threadRow.closedAt ? threadRow.closedAt.toISOString() : null,
        doNotContact: threadRow.doNotContact === true,
        doNotContactReason: threadRow.doNotContactReason ?? null,
        contact: threadRow.contactId
          ? {
              id: threadRow.contactId,
              name: contactName || "Contact",
              email: threadRow.contactEmail ?? null,
              phone:
                threadRow.contactPhoneE164 ?? threadRow.contactPhone ?? null,
            }
          : null,
        property: threadRow.propertyId
          ? {
              id: threadRow.propertyId,
              addressLine1: threadRow.propertyAddressLine1 ?? "",
              addressLine2: threadRow.propertyAddressLine2 ?? null,
              city: threadRow.propertyCity ?? "",
              state: threadRow.propertyState ?? "",
              postalCode: threadRow.propertyPostalCode ?? "",
              outOfArea,
            }
          : null,
        leadId: threadRow.leadId ?? null,
        assignedTo: threadRow.assignedTo
          ? {
              id: threadRow.assignedTo,
              name: threadRow.assignedName ?? "Assigned",
            }
          : null,
      },
      participants,
      messages,
      messagePage,
    },
    {
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ threadId: string }> },
): Promise<Response> {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const permissionError = await requirePermission(request, "messages.write");
  if (permissionError) return permissionError;

  const { threadId: rawThreadId } = await context.params;
  const parsedThreadId = parseInboxThreadId(rawThreadId);
  if (!parsedThreadId.ok) {
    return NextResponse.json(
      {
        error: parsedThreadId.error,
        field: "threadId",
        message: parsedThreadId.message,
      },
      {
        status: parsedThreadId.status,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  const { threadId } = parsedThreadId;

  const payload = (await request.json().catch(() => null)) as {
    action?: string;
    followUpAt?: string | null;
    status?: string;
    assignedTo?: string | null;
    subject?: string | null;
    state?: string;
    allowBackward?: boolean;
    closeReason?: string;
    doNotContact?: boolean;
    doNotContactReason?: string | null;
  } | null;

  if (!payload || typeof payload !== "object") {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }

  const db = getDb();
  const actor = getAuditActorFromRequest(request);
  const now = new Date();
  const [existingThread] = await db
    .select({
      state: conversationThreads.state,
      contactId: conversationThreads.contactId,
      leadId: conversationThreads.leadId,
    })
    .from(conversationThreads)
    .where(
      and(
        eq(conversationThreads.id, threadId),
        genericInboxThreadScopeCondition(),
      ),
    )
    .limit(1);

  if (!existingThread) {
    return NextResponse.json({ error: "thread_not_found" }, { status: 404 });
  }

  const updates: Record<string, unknown> = {};
  if (payload.action === "mark_handled") {
    updates["staffFollowUpAt"] = null;
    updates["attentionHandledAt"] = now;
    updates["attentionHandledBy"] = actor.id ?? null;
  }
  if (payload.action === "set_follow_up") {
    const date =
      typeof payload.followUpAt === "string"
        ? new Date(payload.followUpAt)
        : null;
    if (!date || !Number.isFinite(date.getTime()) || date <= now)
      return NextResponse.json(
        {
          error: "invalid_follow_up",
          message: "Choose a future follow-up time.",
        },
        { status: 422 },
      );
    updates["staffFollowUpAt"] = date;
    updates["attentionHandledAt"] = now;
    updates["attentionHandledBy"] = actor.id ?? null;
    updates["status"] = "open";
  }
  if (typeof payload.status === "string" && isStatus(payload.status)) {
    updates["status"] = payload.status;
    if (payload.status === "open") {
      updates["closedReason"] = null;
      updates["closedAt"] = null;
      updates["closedBy"] = null;
    }
  }
  if (typeof payload.assignedTo === "string") {
    updates["assignedTo"] =
      payload.assignedTo.trim().length > 0 ? payload.assignedTo.trim() : null;
  } else if (payload.assignedTo === null) {
    updates["assignedTo"] = null;
  }
  if (typeof payload.subject === "string") {
    updates["subject"] =
      payload.subject.trim().length > 0 ? payload.subject.trim() : null;
  } else if (payload.subject === null) {
    updates["subject"] = null;
  }

  let currentState: ThreadState | null = null;
  if (typeof payload.state === "string") {
    if (!isConversationState(payload.state)) {
      return NextResponse.json({ error: "invalid_state" }, { status: 400 });
    }

    currentState = existingThread.state;
    const nextState = payload.state;
    const allowBackward = payload.allowBackward === true;

    if (
      !canTransitionConversationState(currentState, nextState, {
        allowBackward,
      })
    ) {
      return NextResponse.json(
        { error: "invalid_state_transition" },
        { status: 400 },
      );
    }

    if (nextState !== currentState) {
      updates["state"] = nextState;
      updates["stateUpdatedAt"] = now;
    }
  }

  const requestedCloseReason = isCloseReason(payload.closeReason ?? null)
    ? (payload.closeReason as CloseReason)
    : payload.doNotContact === true
      ? "do_not_contact"
      : payload.status === "closed"
        ? "closed"
        : null;
  if (requestedCloseReason) {
    updates["staffFollowUpAt"] = null;
    updates["status"] = "closed";
    updates["closedReason"] = requestedCloseReason;
    updates["closedAt"] = now;
    updates["closedBy"] = actor.id ?? null;
    updates["attentionHandledAt"] = now;
    updates["attentionHandledBy"] = actor.id ?? null;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "no_updates" }, { status: 400 });
  }

  updates["updatedAt"] = now;

  const thread = await db.transaction(async (tx) => {
    if (requestedCloseReason === "do_not_contact" && existingThread.contactId) {
      // Match the final provider-dispatch lock order so a DNC choice committed
      // before dispatch begins is authoritative for every queued message.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${existingThread.contactId}, 0))`,
      );
    }
    const [updatedThread] = await tx
      .update(conversationThreads)
      .set(updates)
      .where(
        and(
          eq(conversationThreads.id, threadId),
          genericInboxThreadScopeCondition(),
        ),
      )
      .returning();

    if (!updatedThread) return null;

    if (requestedCloseReason === "lost" && existingThread.contactId) {
      await tx
        .insert(crmPipeline)
        .values({
          contactId: existingThread.contactId,
          stage: "lost",
          notes: "Closed from mobile inbox as lost.",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: crmPipeline.contactId,
          set: {
            stage: "lost",
            notes: "Closed from mobile inbox as lost.",
            updatedAt: now,
          },
        });
    }

    if (requestedCloseReason === "do_not_contact" && existingThread.contactId) {
      await tx
        .update(contacts)
        .set({
          doNotContact: true,
          doNotContactAt: now,
          doNotContactBy: actor.id ?? null,
          doNotContactReason:
            typeof payload.doNotContactReason === "string" &&
            payload.doNotContactReason.trim().length > 0
              ? payload.doNotContactReason.trim()
              : "Marked Do Not Contact from mobile inbox.",
          updatedAt: now,
        })
        .where(eq(contacts.id, existingThread.contactId));
    }

    if (requestedCloseReason === "do_not_contact" && existingThread.leadId) {
      await tx
        .update(leadAutomationStates)
        .set({
          paused: true,
          dnc: true,
          followupState: "stopped",
          nextFollowupAt: null,
          pausedAt: now,
          pausedBy: actor.id ?? null,
          updatedAt: now,
        })
        .where(eq(leadAutomationStates.leadId, existingThread.leadId));
    }

    return updatedThread;
  });

  if (!thread) {
    return NextResponse.json({ error: "thread_not_found" }, { status: 404 });
  }

  await recordAuditEvent({
    actor,
    action: "thread.updated",
    entityType: "conversation_thread",
    entityId: threadId,
    meta: {
      updates,
      previousState: currentState,
      closeReason: requestedCloseReason,
    },
  });

  return NextResponse.json({ ok: true });
}
