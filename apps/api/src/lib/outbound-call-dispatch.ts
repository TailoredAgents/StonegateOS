import type { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  beginTeamMutation,
  TeamMutationFailure,
  teamMutationExceptionResponse,
  teamMutationResultResponse,
} from "./team-mutation";
import {
  claimTeamMutationIdempotency,
  settleTeamMutationIdempotencyFailure,
  teamMutationIdempotencyReplayResponse,
  type TeamMutationIdempotencyClaim,
} from "./team-mutation-idempotency";
import {
  prepareManualCallOperation,
  finalizeManualCallOperation,
} from "./manual-call-operations";
import { createTwilioOutboundCall } from "./twilio-calls";
import {
  readCallingSession,
  nextSessionHandoff,
  sessionWebhook,
} from "./outbound-calls";
import { inspectOrEndTwilioCall } from "./twilio-provider";
import { callsFeatures } from "./outbound-calls-policy";
export async function dispatchNextSessionCall(
  request: NextRequest,
  id: string,
  preferredId?: string,
) {
  const boundary = await beginTeamMutation(request, {
    principalTypes: ["human"],
    requiredPermissions: ["calls.place", "outbound.write"],
    risk: "external",
    requiresIdempotency: true,
    auditAction: "call.started",
  });
  if (!boundary.ok) return boundary.response;
  const mutation = boundary.mutation;
  let claim: TeamMutationIdempotencyClaim | null = null;
  try {
    const claimed = await claimTeamMutationIdempotency(getDb(), mutation, {
      route: "POST /api/admin/call-sessions/" + id + "/actions",
      entityType: "calling_session",
      entityId: id,
      payload: { action: "next", preferredId },
    });
    if (claimed.kind === "replay")
      return teamMutationIdempotencyReplayResponse(claimed.replay);
    claim = claimed.claim;
    const session = await readCallingSession(mutation.actor.id!);
    if (!session || session.id !== id || !callsFeatures()[session.mode])
      throw new TeamMutationFailure(
        "conflict",
        "Your calling session is unavailable.",
      );
    if (!mutation.expectedVersion)
      throw new TeamMutationFailure(
        "invalid",
        "Refresh the session before calling.",
      );
    if (
      session.state !== "ready" ||
      String(session.version) !== mutation.expectedVersion ||
      !session.agent_call_sid
    )
      throw new TeamMutationFailure(
        "conflict",
        "Your audio session changed. Refresh before dialing.",
      );
    const audio = await inspectOrEndTwilioCall(session.agent_call_sid);
    if (!audio.ok)
      throw new TeamMutationFailure(
        "provider_failed",
        "Could not verify your audio connection. No business was dialed.",
      );
    if (audio.status !== "in-progress") {
      await getDb().execute(
        sql`update outbound_call_sessions set state='paused',agent_joined_at=null,version=version+1,last_error='Your audio connection ended. Resume before dialing.' where id=${id}::uuid and version=${session.version} and state='ready'`,
      );
      throw new TeamMutationFailure(
        "conflict",
        "Your audio connection ended. Resume before dialing.",
      );
    }
    const handoff = await nextSessionHandoff(session, preferredId);
    if (!handoff)
      throw new TeamMutationFailure(
        "conflict",
        "No eligible calls remain in this selection.",
      );
    const prepared = await prepareManualCallOperation({
      db: getDb(),
      mutation,
      claim,
      contactId: String(handoff["contactId"]),
      taskId: String(handoff["taskId"]),
      requestedAgentMemberId: mutation.actor.id!,
      callingSession: {
        id,
        version: mutation.expectedVersion,
        handoffId: String(handoff["id"]),
      },
    });
    if (prepared.kind === "settled")
      return teamMutationResultResponse(
        prepared.finalized.result,
        prepared.finalized.status,
        mutation.correlationId,
      );
    const op = prepared.operation;
    const providerResult = await createTwilioOutboundCall({
      to: String(handoff["phone"]),
      requestUrl: sessionWebhook("customer", op.providerRequestKey, "customer"),
      statusCallbackUrl: sessionWebhook(
        "status",
        op.providerRequestKey,
        "customer",
      ),
      recordingCallbackUrl: sessionWebhook(
        "recording",
        op.providerRequestKey,
        "customer",
      ),
    });
    const finalized = await finalizeManualCallOperation({
      db: getDb(),
      mutation,
      claim,
      operationId: op.id,
      providerResult,
    });
    if (!providerResult.ok) {
      if (providerResult.deliveryCertainty === "not_sent")
        await getDb().execute(
          sql`update outbound_call_sessions set state='ready',current_operation_id=null,current_handoff_id=null,version=version+1,last_error='The business was not dialed. You can try again.' where id=${id}::uuid and current_operation_id=${op.id}::uuid and state='calling'`,
        );
      else
        await getDb().execute(
          sql`update outbound_call_sessions set state='attention',version=version+1,last_error='Call status is uncertain. Reconcile this attempt before dialing again.' where id=${id}::uuid and current_operation_id=${op.id}::uuid`,
        );
    }
    return teamMutationResultResponse(
      finalized.result,
      finalized.status,
      mutation.correlationId,
    );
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
