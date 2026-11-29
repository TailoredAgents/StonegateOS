import { NextResponse, type NextRequest } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  getDb,
  conversationThreads,
  conversationMessages,
  conversationParticipants,
  contactContexts,
  partnerAccounts,
} from "@/db";
import {
  beginTeamMutation,
  TeamMutationFailure,
  teamMutationExceptionResponse,
  teamMutationSuccessResult,
  teamMutationResultResponse,
} from "@/lib/team-mutation";
import {
  claimTeamMutationIdempotency,
  completeTeamMutationIdempotency,
  teamMutationIdempotencyReplayResponse,
  settleTeamMutationIdempotencyFailure,
  type TeamMutationIdempotencyClaim,
} from "@/lib/team-mutation-idempotency";
import { requirePermission } from "@/lib/permissions";
import { readBoundedJsonRequest } from "@/lib/bounded-json-request";
const Input = z
  .object({
    threadId: z.string().uuid(),
    segment: z.enum(["residential", "partners"]),
    accountId: z.string().uuid().nullable().optional(),
    messageIds: z.array(z.string().uuid()).min(1).max(500),
    wholeThread: z.boolean().default(false),
  })
  .strict();
export async function POST(request: NextRequest) {
  const boundary = await beginTeamMutation(request, {
    principalTypes: ["human"],
    requiredPermissions: ["messages.write"],
    risk: "normal",
    requiresIdempotency: true,
    auditAction: "inbox.context.assign",
  });
  if (!boundary.ok) return boundary.response;
  const mutation = boundary.mutation;
  let claim: TeamMutationIdempotencyClaim | null = null;
  try {
    const parsed = Input.safeParse(
      await readBoundedJsonRequest(request, {
        maximumBytes: 32768,
        deadlineMs: 10000,
        rejectDuplicateObjectKeys: true,
      }),
    );
    if (!parsed.success)
      throw new TeamMutationFailure(
        "invalid",
        "Choose messages and their conversation.",
      );
    const p = parsed.data;
    if (p.segment === "partners") {
      const denied = await requirePermission(request, "partners.accounts.read");
      if (denied) return denied;
    }
    if ((p.segment === "partners") !== Boolean(p.accountId))
      throw new TeamMutationFailure(
        "invalid",
        "Choose a company for partner messages.",
      );
    const claimed = await claimTeamMutationIdempotency(getDb(), mutation, {
      route: "POST /api/admin/inbox/context",
      entityType: "conversation_thread",
      entityId: p.threadId,
      payload: p,
    });
    if (claimed.kind === "replay")
      return teamMutationIdempotencyReplayResponse(claimed.replay);
    claim = claimed.claim;
    const result = await getDb().transaction(async (tx) => {
      const [source] = await tx
        .select()
        .from(conversationThreads)
        .where(eq(conversationThreads.id, p.threadId))
        .for("update")
        .limit(1);
      if (
        !source ||
        source.staffScope !== "general" ||
        source.conversationKind !== "contact" ||
        source.portalVisible ||
        !source.contactId
      )
        throw new TeamMutationFailure(
          "invalid",
          "This conversation cannot be reassigned.",
        );
      if (p.accountId) {
        const [a] = await tx
          .select({ id: partnerAccounts.id })
          .from(partnerAccounts)
          .where(
            and(
              eq(partnerAccounts.id, p.accountId),
              sql`${partnerAccounts.portalLifecycleStatus} <> 'merged'`,
            ),
          );
        if (!a)
          throw new TeamMutationFailure(
            "invalid",
            "Choose an available company.",
          );
      }
      const selected = await tx
        .select()
        .from(conversationMessages)
        .where(
          and(
            eq(conversationMessages.threadId, source.id),
            inArray(conversationMessages.id, p.messageIds),
          ),
        )
        .for("update");
      if (selected.length !== new Set(p.messageIds).size)
        throw new TeamMutationFailure(
          "conflict",
          "These messages changed. Refresh before assigning them.",
        );
      if (
        selected.some(
          (m) => m.direction === "outbound" && m.deliveryStatus === "queued",
        )
      )
        throw new TeamMutationFailure(
          "conflict",
          "Wait for the pending send to finish before moving this message.",
        );
      if (p.wholeThread) {
        const [count] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(conversationMessages)
          .where(eq(conversationMessages.threadId, source.id));
        if (count?.count !== selected.length)
          throw new TeamMutationFailure(
            "conflict",
            "More messages arrived. Review them before moving the whole conversation.",
          );
      }
      await tx
        .insert(contactContexts)
        .values({
          contactId: source.contactId,
          kind: p.segment,
          partnerAccountId: p.accountId ?? null,
        })
        .onConflictDoNothing();
      let targetId = source.id;
      if (p.wholeThread)
        await tx
          .update(conversationThreads)
          .set({
            inboxSegment: p.segment,
            partnerAccountId: p.accountId ?? null,
            updatedAt: new Date(),
          })
          .where(eq(conversationThreads.id, source.id));
      else {
        const [target] = await tx
          .insert(conversationThreads)
          .values({
            contactId: source.contactId,
            channel: source.channel,
            subject: source.subject,
            inboxSegment: p.segment,
            partnerAccountId: p.accountId ?? null,
            assignedTo: source.assignedTo,
          })
          .returning({ id: conversationThreads.id });
        targetId = target!.id;
        const participants = await tx
          .select()
          .from(conversationParticipants)
          .where(eq(conversationParticipants.threadId, source.id));
        const participantIds = new Map<string, string>();
        for (const participant of participants) {
          const { id, ...rest } = participant;
          const [copy] = await tx
            .insert(conversationParticipants)
            .values({ ...rest, threadId: targetId })
            .returning({ id: conversationParticipants.id });
          participantIds.set(id, copy!.id);
        }
        for (const message of selected)
          await tx
            .update(conversationMessages)
            .set({
              threadId: targetId,
              participantId: message.participantId
                ? (participantIds.get(message.participantId) ?? null)
                : null,
            })
            .where(eq(conversationMessages.id, message.id));
      }
      for (const id of new Set([source.id, targetId]))
        await tx.execute(
          sql`update conversation_threads t set last_message_at=(select max(coalesce(m.received_at,m.sent_at,m.created_at)) from conversation_messages m where m.thread_id=t.id),last_message_preview=(select m.body from conversation_messages m where m.thread_id=t.id order by coalesce(m.received_at,m.sent_at,m.created_at) desc,m.id desc limit 1),updated_at=now() where t.id=${id}::uuid`,
        );
      if (p.accountId)
        await tx.execute(
          sql`update partner_accounts a set last_touch_at=greatest(a.last_touch_at,(select max(coalesce(m.received_at,m.sent_at,m.created_at)) from conversation_messages m where m.thread_id=${targetId}::uuid)) where a.id=${p.accountId}::uuid`,
        );
      const data = {
        threadId: targetId,
        segment: p.segment,
        accountId: p.accountId ?? null,
      };
      const audit = await mutation.audit.insertSuccess(tx, {
        entityType: "conversation_thread",
        entityId: targetId,
        metadata: {
          sourceThreadId: source.id,
          messageIds: p.messageIds,
          segment: p.segment,
          accountId: p.accountId ?? null,
        },
      });
      const success = teamMutationSuccessResult(mutation, data, {
        auditEventId: audit.auditEventId,
        committedAt: audit.committedAt,
        entityType: "conversation_thread",
        entityId: targetId,
      });
      await completeTeamMutationIdempotency(
        tx,
        mutation,
        claimed.claim,
        success,
        200,
      );
      return success;
    });
    return teamMutationResultResponse(result, 200, mutation.correlationId, {
      "Cache-Control": "private, no-store",
    });
  } catch (error) {
    if (claim)
      await settleTeamMutationIdempotencyFailure(
        getDb(),
        mutation,
        claim,
        error,
      ).catch(() => undefined);
    return teamMutationExceptionResponse(error, mutation);
  }
}
