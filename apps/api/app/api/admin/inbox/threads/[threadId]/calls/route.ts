import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  getDb,
  callRecords,
  contacts,
  conversationThreads,
  partnerAccounts,
} from "@/db";
import { requirePermission } from "@/lib/permissions";
import { genericInboxThreadScopeCondition } from "@/lib/inbox-staff-scope";
import {
  activeOutboundProspectCondition,
  parseInboxThreadScope,
} from "@/lib/inbox-outbound-scope";
import { parseInboxThreadId } from "@/lib/inbox-thread-message-pagination";
import {
  callHistoryScope,
  readCallCursor,
  writeCallCursor,
} from "@/lib/inbox-call-history";
import { isAdminRequest } from "../../../../../web/admin";

const headers = { "Cache-Control": "private, no-store" };
const keys = new Set(["cursor", "scope", "campaign", "segment", "memberId"]);
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ threadId: string }> },
) {
  if (!isAdminRequest(request))
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers },
    );
  const messageDenied = await requirePermission(request, "messages.read");
  if (messageDenied) return messageDenied;
  const contactDenied = await requirePermission(request, "contacts.read");
  if (contactDenied) return contactDenied;
  const parsed = parseInboxThreadId((await context.params).threadId);
  if (!parsed.ok)
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status, headers },
    );
  const query = request.nextUrl.searchParams;
  for (const key of query.keys()) {
    if (!keys.has(key) || query.getAll(key).length !== 1)
      return NextResponse.json(
        { error: "invalid_call_query" },
        { status: 422, headers },
      );
  }
  const scope = parseInboxThreadScope(query.get("scope"));
  const campaign = query.get("campaign");
  const segment = query.get("segment");
  const memberId = query.get("memberId");
  if (
    !scope.ok ||
    ((campaign || segment || memberId) && scope.scope !== "outbound") ||
    (campaign?.length ?? 0) > 160 ||
    (segment?.length ?? 0) > 160 ||
    (memberId && !parseInboxThreadId(memberId).ok)
  ) {
    return NextResponse.json(
      { error: "invalid_call_scope" },
      { status: 422, headers },
    );
  }
  const db = getDb();
  const [thread] = await db
    .select({
      id: conversationThreads.id,
      contactId: conversationThreads.contactId,
      inboxSegment: conversationThreads.inboxSegment,
      partnerAccountId: conversationThreads.partnerAccountId,
      conversationKind: conversationThreads.conversationKind,
    })
    .from(conversationThreads)
    .leftJoin(contacts, eq(conversationThreads.contactId, contacts.id))
    .leftJoin(
      partnerAccounts,
      eq(contacts.partnerAccountId, partnerAccounts.id),
    )
    .where(
      and(
        eq(conversationThreads.id, parsed.threadId),
        genericInboxThreadScopeCondition(),
        scope.scope === "outbound"
          ? and(
              activeOutboundProspectCondition({ campaign, segment, memberId }),
              eq(conversationThreads.inboxSegment, "partners"),
              eq(conversationThreads.partnerAccountId, partnerAccounts.id),
            )
          : undefined,
      ),
    )
    .limit(1);
  if (!thread)
    return NextResponse.json(
      { error: "thread_not_found" },
      { status: 404, headers },
    );
  const cursorContext = JSON.stringify([
    thread.id,
    thread.contactId,
    thread.inboxSegment,
    thread.partnerAccountId,
    thread.conversationKind,
    scope.scope,
    campaign,
    segment,
    memberId,
  ]);
  let cursor;
  try {
    cursor = readCallCursor(query.get("cursor"), cursorContext);
  } catch {
    return NextResponse.json(
      {
        error: "invalid_call_cursor",
        message: "Call history changed. Refresh calls to continue.",
      },
      { status: 422, headers },
    );
  }
  const rows = await db
    .select({
      id: callRecords.id,
      createdAt: sql<string>`to_char(${callRecords.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      direction: callRecords.direction,
      durationSec: sql<
        number | null
      >`coalesce(${callRecords.callDurationSec}, ${callRecords.recordingDurationSec})`,
      summary: callRecords.summary,
      transcript: callRecords.transcript,
      noteTaskId: callRecords.noteTaskId,
    })
    .from(callRecords)
    .where(
      and(
        callHistoryScope(thread),
        cursor
          ? sql`(${callRecords.createdAt}, ${callRecords.id}) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(callRecords.createdAt), desc(callRecords.id))
    .limit(11);
  const calls = rows.slice(0, 10);
  const last = calls.at(-1);
  return NextResponse.json(
    {
      threadId: thread.id,
      calls,
      nextCursor:
        rows.length > 10 && last
          ? writeCallCursor(cursorContext, last.id, last.createdAt)
          : null,
    },
    { headers },
  );
}
