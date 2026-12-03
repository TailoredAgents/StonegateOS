import { and, eq, or, sql } from "drizzle-orm";
import {
  conversationMessages,
  conversationThreads,
  getDb,
  messageDeliveryEvents,
} from "@/db";

/** A verified provider echo records history only; it never runs inbound automation. */
export async function recordFacebookMessageEcho(input: {
  pageId: string;
  recipientId: string;
  providerMessageId: string;
  body: string;
  sentAt: Date;
  mediaUrls: string[];
  appId?: string | null;
}): Promise<"recorded" | "duplicate" | "unresolved"> {
  return getDb().transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`facebook-echo:${input.providerMessageId}`},0))`,
    );
    const [existing] = await tx
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .where(
        and(
          eq(conversationMessages.provider, "facebook"),
          eq(conversationMessages.providerMessageId, input.providerMessageId),
        ),
      )
      .limit(1);
    if (existing) return "duplicate";
    // Our own send receipt may still be in flight. Let that write settle first.
    if (input.appId && input.appId === (process.env["FB_APP_ID"] || process.env["FACEBOOK_APP_ID"]))
      return "unresolved";
    const candidates = await tx
      .selectDistinct({ threadId: conversationMessages.threadId })
      .from(conversationMessages)
      .innerJoin(
        conversationThreads,
        eq(conversationThreads.id, conversationMessages.threadId),
      )
      .where(
        and(
          eq(conversationMessages.channel, "dm"),
          eq(conversationThreads.staffScope, "general"),
          eq(conversationThreads.conversationKind, "contact"),
          or(
            and(
              eq(conversationMessages.fromAddress, input.recipientId),
              eq(conversationMessages.toAddress, input.pageId),
            ),
            and(
              eq(conversationMessages.toAddress, input.recipientId),
              eq(conversationMessages.fromAddress, input.pageId),
            ),
          ),
        ),
      );
    const ids = [...new Set(candidates.map((row) => row.threadId))];
    if (ids.length !== 1) return "unresolved";
    const threadId = ids[0]!;
    const [message] = await tx
      .insert(conversationMessages)
      .values({
        threadId,
        direction: "outbound",
        channel: "dm",
        body: input.body,
        mediaUrls: input.mediaUrls,
        fromAddress: input.pageId,
        toAddress: input.recipientId,
        provider: "facebook",
        providerMessageId: input.providerMessageId,
        deliveryStatus: "sent",
        sentAt: input.sentAt,
        createdAt: input.sentAt,
        metadata: {
          source: "facebook",
          pageId: input.pageId,
          providerEcho: true,
        },
      })
      .returning({ id: conversationMessages.id });
    await tx.insert(messageDeliveryEvents).values({
      messageId: message!.id,
      status: "sent",
      provider: "facebook",
      detail: "Provider-confirmed outgoing message",
      occurredAt: input.sentAt,
    });
    await tx
      .update(conversationThreads)
      .set({
        lastMessagePreview: input.body.slice(0, 140),
        lastMessageAt: input.sentAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversationThreads.id, threadId),
          sql`coalesce(${conversationThreads.lastMessageAt}, '-infinity'::timestamptz) <= ${input.sentAt.toISOString()}::timestamptz`,
        ),
      );
    return "recorded";
  });
}
