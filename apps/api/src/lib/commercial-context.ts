import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import {
  contactContexts,
  contacts,
  conversationThreads,
  conversationMessages,
  messageDeliveryEvents,
  auditLogs,
  getDb,
} from "@/db";
import type { TeamMutationTransaction } from "./team-mutation";

export type InboxSegment = "residential" | "partners" | "unassigned";
export type CommercialContext = {
  inboxSegment: InboxSegment;
  partnerAccountId: string | null;
};
export function parseInboxSegment(
  value: string | null | undefined,
): InboxSegment {
  return value === "partners" || value === "unassigned" ? value : "residential";
}
export function contextCondition(context: CommercialContext): SQL {
  return and(
    eq(conversationThreads.inboxSegment, context.inboxSegment),
    context.partnerAccountId
      ? eq(conversationThreads.partnerAccountId, context.partnerAccountId)
      : isNull(conversationThreads.partnerAccountId),
  )!;
}
export function residentialContactCondition(): SQL {
  return sql`exists (select 1 from contact_contexts cc where cc.contact_id=${contacts.id} and cc.kind='residential')`;
}
export function chooseContactContext(
  contexts: Array<{ kind: string; partnerAccountId: string | null }>,
): CommercialContext {
  const unique = [
    ...new Map(
      contexts.map((c) => [c.kind + ":" + (c.partnerAccountId ?? ""), c]),
    ).values(),
  ];
  if (unique.length !== 1)
    return { inboxSegment: "unassigned", partnerAccountId: null };
  const context = unique[0]!;
  return context.kind === "partners" && context.partnerAccountId
    ? { inboxSegment: "partners", partnerAccountId: context.partnerAccountId }
    : context.kind === "residential"
      ? { inboxSegment: "residential", partnerAccountId: null }
      : { inboxSegment: "unassigned", partnerAccountId: null };
}
export async function resolveContactContext(
  db: ReturnType<typeof getDb> | TeamMutationTransaction,
  contactId: string,
  requested?: CommercialContext,
): Promise<CommercialContext> {
  const contexts = await db
    .select({
      kind: contactContexts.kind,
      partnerAccountId: contactContexts.partnerAccountId,
    })
    .from(contactContexts)
    .where(eq(contactContexts.contactId, contactId));
  if (requested) {
    if (
      requested.inboxSegment !== "unassigned" &&
      !contexts.some(
        (c) =>
          c.kind === requested.inboxSegment &&
          c.partnerAccountId === requested.partnerAccountId,
      )
    )
      throw new Error("contact_context_mismatch");
    return requested;
  }
  return chooseContactContext(contexts);
}
/** Inbound creation may establish an ordinary customer context only when no commercial ownership exists. */
export async function resolveInboundContactContext(
  db: ReturnType<typeof getDb> | TeamMutationTransaction,
  contactId: string,
): Promise<CommercialContext> {
  const known = await db
    .select({
      kind: contactContexts.kind,
      partnerAccountId: contactContexts.partnerAccountId,
    })
    .from(contactContexts)
    .where(eq(contactContexts.contactId, contactId));
  if (known.length) return chooseContactContext(known);
  const commercial = await db.execute(
    sql`select 1 from contacts where id=${contactId}::uuid and partner_account_id is not null union all select 1 from crm_tasks where contact_id=${contactId}::uuid and partner_account_id is not null union all select 1 from partner_accounts where portal_contact_id=${contactId}::uuid union all select 1 from conversation_threads where contact_id=${contactId}::uuid and partner_account_id is not null limit 1`,
  );
  if (commercial.length)
    return { inboxSegment: "unassigned", partnerAccountId: null };
  await db
    .insert(contactContexts)
    .values({ contactId, kind: "residential", partnerAccountId: null })
    .onConflictDoNothing();
  // Re-read so a concurrent company binding is never silently selected away.
  return resolveContactContext(db, contactId);
}

export async function residentialMessageAllowed(
  messageId: string,
): Promise<boolean> {
  const rows = await getDb().execute(
    sql`select 1 from conversation_messages m join conversation_threads t on t.id=m.thread_id where m.id=${messageId}::uuid and t.inbox_segment='residential' and t.staff_scope='general'`,
  );
  return rows.length > 0;
}

export async function residentialLeadAllowed(leadId: string): Promise<boolean> {
  const rows = await getDb().execute(
    sql`select 1 from leads l where l.id=${leadId}::uuid and coalesce(l.source,'') not ilike 'outbound:%' and exists(select 1 from contact_contexts cc where cc.contact_id=l.contact_id and cc.kind='residential') and not exists(select 1 from conversation_threads t where t.lead_id=l.id and t.inbox_segment<>'residential')`,
  );
  return rows.length > 0;
}

export async function residentialContactAllowed(
  contactId: string,
): Promise<boolean> {
  const rows = await getDb()
    .select({ id: contactContexts.id })
    .from(contactContexts)
    .where(
      and(
        eq(contactContexts.contactId, contactId),
        eq(contactContexts.kind, "residential"),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** Rechecked by the worker immediately before any queued customer delivery. */
export function canDispatchInContext(
  segment: InboxSegment,
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  if (
    segment === "partners" &&
    metadata?.["commercialTransactional"] === true &&
    metadata?.["system"] === true
  )
    return true;
  const automated =
    [
      "aiSuggested",
      "autoReply",
      "confirmationLoop",
      "autoFirstTouch",
      "salesAutopilot",
    ].some((key) => metadata?.[key] === true) ||
    metadata?.["automation"] != null ||
    metadata?.["followup"] != null;
  return segment === "residential" || (segment === "partners" && !automated);
}

/** Read persisted context at dispatch time; queued work cannot rely on its old classification. */
export async function checkQueuedMessageContext(
  messageId: string,
): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const [message] = await tx
      .select({
        id: conversationMessages.id,
        threadId: conversationMessages.threadId,
        metadata: conversationMessages.metadata,
        segment: conversationThreads.inboxSegment,
      })
      .from(conversationMessages)
      .innerJoin(
        conversationThreads,
        eq(conversationMessages.threadId, conversationThreads.id),
      )
      .where(eq(conversationMessages.id, messageId))
      .for("update", { of: conversationMessages })
      .limit(1);
    if (!message) return false;
    if (canDispatchInContext(message.segment, message.metadata)) return true;
    if (message.metadata?.["blockedReason"] !== "commercial_context") {
      await tx
        .update(conversationMessages)
        .set({
          deliveryStatus: "failed",
          metadata: {
            ...message.metadata,
            blockedReason: "commercial_context",
          },
        })
        .where(eq(conversationMessages.id, message.id));
      await tx.insert(messageDeliveryEvents).values({
        messageId: message.id,
        status: "failed",
        detail: "Conversation context blocks this queued send.",
        occurredAt: new Date(),
      });
      await tx.insert(auditLogs).values({
        actorType: "worker",
        action: "message.context.blocked",
        outcome: "failed",
        entityType: "conversation_message",
        entityId: message.id,
        meta: { threadId: message.threadId, inboxSegment: message.segment },
      });
    }
    return false;
  });
}
