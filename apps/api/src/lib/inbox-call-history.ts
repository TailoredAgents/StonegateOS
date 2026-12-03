import { z } from "zod";
import { sql } from "drizzle-orm";
import { callRecords } from "@/db";

const Cursor = z
  .object({
    version: z.literal(1),
    context: z.string().max(1000),
    id: z.string().uuid(),
    at: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3,6}Z$/),
  })
  .strict();

export function readCallCursor(value: string | null, context: string) {
  if (!value) return null;
  if (value.length > 2048) throw new Error("invalid_call_cursor");
  try {
    const cursor = Cursor.parse(
      JSON.parse(Buffer.from(value, "base64url").toString("utf8")),
    );
    if (cursor.context !== context || !Number.isFinite(Date.parse(cursor.at)))
      throw new Error();
    return cursor;
  } catch {
    throw new Error("invalid_call_cursor");
  }
}

export function writeCallCursor(
  context: string,
  id: string,
  at: string,
): string {
  return Buffer.from(
    JSON.stringify(Cursor.parse({ version: 1, context, id, at })),
  ).toString("base64url");
}

/** A contact can have residential and company conversations. Never join by phone. */
export function callHistoryScope(thread: {
  id: string;
  contactId: string | null;
  inboxSegment: string;
  partnerAccountId: string | null;
  conversationKind: string;
}) {
  const linked = sql`exists (
    select 1 from conversation_messages cm
    join conversation_threads ct on ct.id=cm.thread_id
    where cm.provider_message_id in (${callRecords.callSid}, ${callRecords.parentCallSid})
      and ct.staff_scope='general'
      and ct.inbox_segment=${thread.inboxSegment}
      and ct.partner_account_id is not distinct from ${thread.partnerAccountId}::uuid
      and (ct.id=${thread.id}::uuid or (
        ${thread.conversationKind}='contact' and ct.conversation_kind='contact'
        and ct.contact_id=${thread.contactId}::uuid
      ))
  )`;
  // Older residential recordings predate call messages. Include them only when
  // the stored customer context is unambiguously residential. Explicitly linked
  // calls above remain available for customers with multiple business contexts.
  const fallback =
    thread.conversationKind === "contact" && thread.contactId
      ? sql`(${callRecords.contactId}=${thread.contactId}::uuid and (
        (${thread.inboxSegment}='partners' and ${callRecords.callingCompanyId}=${thread.partnerAccountId}::uuid)
        or (${thread.inboxSegment}='residential' and ${callRecords.callingCompanyId} is null
          and exists(select 1 from contacts c where c.id=${thread.contactId}::uuid and c.partner_account_id is null and c.deleted_at is null)
          and not exists(select 1 from contact_contexts cc where cc.contact_id=${thread.contactId}::uuid and cc.partner_account_id is not null))
      ) and not exists (
        select 1 from conversation_messages cm join conversation_threads ct on ct.id=cm.thread_id
        where cm.provider_message_id in (${callRecords.callSid}, ${callRecords.parentCallSid})
          and (ct.staff_scope<>'general' or ct.conversation_kind<>'contact' or ct.inbox_segment<>${thread.inboxSegment}
            or ct.partner_account_id is distinct from ${thread.partnerAccountId}::uuid)
      ))`
      : sql`false`;
  return sql`(${linked} or ${fallback})`;
}
