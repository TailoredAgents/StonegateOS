import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { requirePermission } from "@/lib/permissions";
import { ensureInboxThreadForContactChannel } from "@/lib/inbox";
import { getAuditActorFromRequest, recordAuditEvent } from "@/lib/audit";
import { readBoundedJsonRequest } from "@/lib/bounded-json-request";
import { parseInboxSegment } from "@/lib/commercial-context";
const Input = z.object({
  contactId: z.string().uuid(),
  channel: z.enum(["sms", "email", "dm"]).default("sms"),
  segment: z.enum(["residential", "partners"]).optional(),
  accountId: z.string().uuid().nullable().optional(),
});
export async function POST(request: NextRequest) {
  const denied = await requirePermission(request, "messages.write");
  if (denied) return denied;
  const parsed = Input.safeParse(
    await readBoundedJsonRequest(request, {
      maximumBytes: 8192,
      deadlineMs: 10000,
      rejectDuplicateObjectKeys: true,
    }).catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: "Choose a contact and channel." },
      { status: 422 },
    );
  const p = parsed.data;
  if ((p.segment === "partners") !== Boolean(p.accountId))
    return NextResponse.json(
      { error: "Choose a company for partner messages." },
      { status: 422 },
    );
  try {
    const threadId = await getDb().transaction((tx) =>
      ensureInboxThreadForContactChannel(tx, {
        contactId: p.contactId,
        channel: p.channel,
        context: p.segment
          ? {
              inboxSegment: parseInboxSegment(p.segment),
              partnerAccountId: p.accountId ?? null,
            }
          : undefined,
      }),
    );
    if (!threadId)
      return NextResponse.json(
        { error: "Contact not found." },
        { status: 404 },
      );
    await recordAuditEvent({
      actor: getAuditActorFromRequest(request),
      action: "inbox.thread.ensure",
      entityType: "conversation_thread",
      entityId: threadId,
      meta: {
        contactId: p.contactId,
        segment: p.segment ?? null,
        accountId: p.accountId ?? null,
      },
    });
    return NextResponse.json({ ok: true, threadId, created: false });
  } catch {
    return NextResponse.json(
      { error: "Choose the correct company or residential conversation." },
      { status: 409 },
    );
  }
}
