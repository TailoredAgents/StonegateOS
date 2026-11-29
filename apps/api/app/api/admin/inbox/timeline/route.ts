import { getVerifiedRequestActor } from "@/lib/verified-actor-context";
import { contextCondition, parseInboxSegment } from "@/lib/commercial-context";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  contacts,
  conversationMessages,
  conversationParticipants,
  conversationThreads,
  getDb,
  partnerAccounts,
} from "@/db";
import { buildInboxSnapshotSignature } from "@/lib/inbox-snapshot";
import { genericInboxThreadScopeCondition } from "@/lib/inbox-staff-scope";
import { toInboxIso } from "@/lib/inbox-timestamp";
import { requirePermission } from "@/lib/permissions";
import { isAdminRequest } from "../../../web/admin";
import {
  activeOutboundProspectCondition,
  parseInboxThreadScope,
} from "@/lib/inbox-outbound-scope";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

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
  const campaign = searchParams.get("campaign")?.trim() || null;
  if (campaign && (parsedScope.scope !== "outbound" || campaign.length > 160)) {
    return NextResponse.json({ error: "invalid_campaign" }, { status: 422 });
  }
  const outboundSegment =
    parsedScope.scope === "outbound"
      ? searchParams.get("segment")?.trim() || null
      : null;
  if (outboundSegment && outboundSegment.length > 160) {
    return NextResponse.json({ error: "invalid_segment" }, { status: 422 });
  }
  const outboundMemberId = searchParams.get("memberId")?.trim() || null;
  if (
    outboundMemberId &&
    (parsedScope.scope !== "outbound" || !UUID_RE.test(outboundMemberId))
  ) {
    return NextResponse.json({ error: "invalid_member_id" }, { status: 422 });
  }
  const segment = parseInboxSegment(searchParams.get("segment"));
  const accountId = searchParams.get("accountId");
  if (accountId && !/^[0-9a-f-]{36}$/i.test(accountId))
    return NextResponse.json({ error: "invalid_account_id" }, { status: 422 });
  const contactId = (searchParams.get("contactId") ?? "").trim();
  if (!contactId) {
    return NextResponse.json({ error: "contact_id_required" }, { status: 400 });
  }

  const limitRaw = searchParams.get("limit");
  const limit = limitRaw
    ? Math.min(Math.max(Number(limitRaw) || 200, 1), 500)
    : 200;
  const snapshotOnly = searchParams.get("snapshot") === "1";

  const db = getDb();
  const [contactRow] = await db
    .select({
      id: contacts.id,
      partnerAccountId: contacts.partnerAccountId,
      firstName: contacts.firstName,
      lastName: contacts.lastName,
      email: contacts.email,
      phone: contacts.phone,
      phoneE164: contacts.phoneE164,
    })
    .from(contacts)
    .leftJoin(
      partnerAccounts,
      eq(contacts.partnerAccountId, partnerAccounts.id),
    )
    .where(
      and(
        eq(contacts.id, contactId),
        parsedScope.scope === "outbound"
          ? activeOutboundProspectCondition({
              campaign,
              segment: outboundSegment,
              memberId: outboundMemberId,
            })
          : undefined,
      ),
    )
    .limit(1);

  if (!contactRow?.id) {
    return NextResponse.json({ error: "contact_not_found" }, { status: 404 });
  }
  const scope = contextCondition({
    inboxSegment: parsedScope.scope === "outbound" ? "partners" : segment,
    partnerAccountId:
      parsedScope.scope === "outbound"
        ? contactRow.partnerAccountId
        : accountId,
  });

  const messageActivityAt = sql<Date | string>`coalesce(
    ${conversationMessages.receivedAt},
    ${conversationMessages.sentAt},
    ${conversationMessages.createdAt}
  )`;
  const snapshotAggregatePromise = db
    .select({
      messageCount: sql<number>`count(*)::int`,
      queuedCount: sql<number>`(count(*) filter (where ${conversationMessages.deliveryStatus} = 'queued'))::int`,
      sentCount: sql<number>`(count(*) filter (where ${conversationMessages.deliveryStatus} = 'sent'))::int`,
      deliveredCount: sql<number>`(count(*) filter (where ${conversationMessages.deliveryStatus} = 'delivered'))::int`,
      failedCount: sql<number>`(count(*) filter (where ${conversationMessages.deliveryStatus} = 'failed'))::int`,
    })
    .from(conversationMessages)
    .innerJoin(
      conversationThreads,
      and(
        eq(conversationMessages.threadId, conversationThreads.id),
        eq(conversationThreads.contactId, contactId),
        genericInboxThreadScopeCondition(),
        scope,
      ),
    );
  const latestMessagePromise = db
    .select({
      id: conversationMessages.id,
      activityAt: messageActivityAt,
    })
    .from(conversationMessages)
    .innerJoin(
      conversationThreads,
      and(
        eq(conversationMessages.threadId, conversationThreads.id),
        eq(conversationThreads.contactId, contactId),
        genericInboxThreadScopeCondition(),
        scope,
      ),
    )
    .orderBy(desc(messageActivityAt), desc(conversationMessages.id))
    .limit(1);

  const createSnapshot = (
    aggregate:
      | {
          messageCount: number;
          queuedCount: number;
          sentCount: number;
          deliveredCount: number;
          failedCount: number;
        }
      | undefined,
    latestMessage: { id: string; activityAt: Date | string } | null,
  ) => {
    const snapshotRevision = {
      contactId,
      segment,
      accountId,
      employeeId: getVerifiedRequestActor(request)?.id ?? null,
      messageCount: Number(aggregate?.messageCount ?? 0),
      deliveryCounts: {
        queued: Number(aggregate?.queuedCount ?? 0),
        sent: Number(aggregate?.sentCount ?? 0),
        delivered: Number(aggregate?.deliveredCount ?? 0),
        failed: Number(aggregate?.failedCount ?? 0),
      },
      lastMessageId: latestMessage?.id ?? null,
      lastMessageAt: toInboxIso(latestMessage?.activityAt),
    };
    return {
      ...snapshotRevision,
      signature: buildInboxSnapshotSignature(snapshotRevision),
    };
  };

  if (snapshotOnly) {
    const [snapshotAggregateRows, latestMessageRows] = await Promise.all([
      snapshotAggregatePromise,
      latestMessagePromise,
    ]);
    return NextResponse.json({
      ok: true,
      snapshot: createSnapshot(
        snapshotAggregateRows[0],
        latestMessageRows[0] ?? null,
      ),
    });
  }

  const threadsPromise = db
    .select({
      id: conversationThreads.id,
      status: conversationThreads.status,
      state: conversationThreads.state,
      channel: conversationThreads.channel,
      subject: conversationThreads.subject,
      lastMessageAt: conversationThreads.lastMessageAt,
      stateUpdatedAt: conversationThreads.stateUpdatedAt,
      lastInboundAt: sql<Date | string | null>`(
        select max(coalesce(cm.received_at, cm.created_at))
        from conversation_messages cm
        where cm.thread_id = ${conversationThreads.id} and cm.direction = 'inbound'
      )`,
    })
    .from(conversationThreads)
    .where(
      and(
        eq(conversationThreads.contactId, contactId),
        genericInboxThreadScopeCondition(),
        scope,
      ),
    )
    .orderBy(
      desc(conversationThreads.lastMessageAt),
      desc(conversationThreads.updatedAt),
    );

  const messageRowsPromise = db
    .select({
      id: conversationMessages.id,
      threadId: conversationMessages.threadId,
      direction: conversationMessages.direction,
      channel: conversationMessages.channel,
      subject: conversationMessages.subject,
      body: conversationMessages.body,
      mediaUrls: conversationMessages.mediaUrls,
      deliveryStatus: conversationMessages.deliveryStatus,
      participantName: conversationParticipants.displayName,
      createdAt: conversationMessages.createdAt,
      sentAt: conversationMessages.sentAt,
      receivedAt: conversationMessages.receivedAt,
      metadata: conversationMessages.metadata,
    })
    .from(conversationMessages)
    .innerJoin(
      conversationThreads,
      and(
        eq(conversationMessages.threadId, conversationThreads.id),
        eq(conversationThreads.contactId, contactId),
        genericInboxThreadScopeCondition(),
        scope,
      ),
    )
    .leftJoin(
      conversationParticipants,
      eq(conversationMessages.participantId, conversationParticipants.id),
    )
    .orderBy(desc(messageActivityAt))
    .limit(limit);

  const [snapshotAggregateRows, latestMessageRows, threads, messageRows] =
    await Promise.all([
      snapshotAggregatePromise,
      latestMessagePromise,
      threadsPromise,
      messageRowsPromise,
    ]);
  const snapshot = createSnapshot(
    snapshotAggregateRows[0],
    latestMessageRows[0] ?? null,
  );

  const orderedMessages = [...messageRows].reverse().map((row) => ({
    id: row.id,
    threadId: row.threadId,
    direction: row.direction,
    channel: row.channel,
    subject: row.subject,
    body: row.body,
    mediaUrls: row.mediaUrls ?? [],
    deliveryStatus: row.deliveryStatus,
    participantName: row.participantName ?? null,
    createdAt: toInboxIso(row.createdAt),
    sentAt: toInboxIso(row.sentAt),
    receivedAt: toInboxIso(row.receivedAt),
    metadata: row.metadata ?? null,
  }));

  const displayName =
    [contactRow.firstName, contactRow.lastName]
      .filter(Boolean)
      .join(" ")
      .trim() || "Unknown contact";

  return NextResponse.json({
    ok: true,
    snapshot,
    contact: {
      id: contactRow.id,
      name: displayName,
      email: contactRow.email,
      phone: contactRow.phone ?? contactRow.phoneE164,
    },
    threads: threads.map((thread) => ({
      id: thread.id,
      status: thread.status,
      state: thread.state,
      channel: thread.channel,
      subject: thread.subject,
      lastMessageAt: toInboxIso(thread.lastMessageAt),
      lastInboundAt: toInboxIso(thread.lastInboundAt),
      stateUpdatedAt: toInboxIso(thread.stateUpdatedAt),
    })),
    messages: orderedMessages,
  });
}
