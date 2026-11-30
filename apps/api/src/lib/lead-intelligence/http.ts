import type { TeamPermission } from "@myst-os/sdk";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { readBoundedJsonRequest } from "../bounded-json-request";
import {
  beginTeamMutation,
  TeamMutationFailure,
  teamMutationExceptionResponse,
  teamMutationResultResponse,
  teamMutationSuccessResult,
  type TeamMutationContext,
  type TeamMutationTransaction,
} from "../team-mutation";
import {
  claimTeamMutationIdempotency,
  completeTeamMutationIdempotency,
  settleTeamMutationIdempotencyFailure,
  teamMutationIdempotencyReplayResponse,
  type TeamMutationIdempotencyClaim,
} from "../team-mutation-idempotency";
export async function intelligenceAtomic<
  T extends z.ZodTypeAny,
  R extends object,
>(
  request: NextRequest,
  options: {
    schema: T;
    permission?: TeamPermission | TeamPermission[];
    external?: boolean;
    action: string;
    entityId?: string;
    work: (
      tx: TeamMutationTransaction,
      input: z.infer<T>,
      mutation: TeamMutationContext,
    ) => Promise<R>;
    afterCommit?: (data: R) => Promise<unknown>;
  },
) {
  const boundary = await beginTeamMutation(
    request,
    {
      principalTypes: ["human", "service"],
      requiredPermissions: Array.isArray(options.permission)
        ? options.permission
        : [options.permission ?? "sales.write"],
      risk: options.external ? "external" : "normal",
      requiresIdempotency: true,
      auditAction: "lead_intelligence." + options.action,
    },
    {
      ignoredPermissionKillSwitches: options.external ? [] : ["external_sends"],
    },
  );
  if (!boundary.ok) return boundary.response;
  const mutation = boundary.mutation;
  let claim: TeamMutationIdempotencyClaim | null = null;
  try {
    if (
      options.entityId &&
      !z.string().uuid().safeParse(options.entityId).success
    )
      throw new TeamMutationFailure("invalid", "Invalid intelligence record.");
    const parsed = options.schema.safeParse(
      await readBoundedJsonRequest(request, {
        maximumBytes: 131072,
        deadlineMs: 10000,
        rejectDuplicateObjectKeys: true,
      }),
    );
    if (!parsed.success)
      throw new TeamMutationFailure(
        "invalid",
        parsed.error.issues[0]?.message ?? "Check your entries.",
      );
    const claimed = await claimTeamMutationIdempotency(getDb(), mutation, {
      route: request.method + " " + request.nextUrl.pathname,
      entityType: "lead_intelligence",
      entityId: options.entityId ?? mutation.actor["id"]!,
      payload: parsed.data,
    });
    if (claimed.kind === "replay")
      return teamMutationIdempotencyReplayResponse(claimed.replay);
    claim = claimed.claim;
    const { result, data } = await getDb().transaction(async (tx) => {
      const data = await options.work(tx, parsed.data as z.infer<T>, mutation);
      const audit = await mutation.audit.insertSuccess(tx, {
        entityType: "lead_intelligence",
        entityId: options.entityId ?? mutation.actor["id"]!,
        metadata: { action: options.action },
      });
      const result = teamMutationSuccessResult(mutation, data, {
        entityType: "lead_intelligence",
        entityId: options.entityId ?? mutation.actor["id"]!,
        auditEventId: audit.auditEventId,
        committedAt: audit.committedAt,
      });
      await completeTeamMutationIdempotency(
        tx,
        mutation,
        claimed.claim,
        result,
        200,
      );
      return { result, data };
    });
    // The durable intent is committed first. Replayed requests never dispatch again.
    if (options.afterCommit) await options.afterCommit(data);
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
    return teamMutationExceptionResponse(
      error instanceof z.ZodError
        ? new TeamMutationFailure(
            "invalid",
            error.issues[0]?.message || "Check the input fields.",
          )
        : error,
      mutation,
    );
  }
}
