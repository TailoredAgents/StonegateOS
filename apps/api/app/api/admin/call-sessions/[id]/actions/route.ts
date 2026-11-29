import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { readBoundedJsonRequest } from "@/lib/bounded-json-request";
import { requirePermission } from "@/lib/permissions";
import { callsAtomic } from "@/lib/outbound-calls-http";
import {
  lockCallingSession,
  connectCallingPhone,
  stopSessionAudio,
  type CallingSessionRow,
} from "@/lib/outbound-calls";
import { dispatchNextSessionCall } from "@/lib/outbound-call-dispatch";
import {
  TeamMutationFailure,
  teamMutationExceptionResponse,
} from "@/lib/team-mutation";
import { inspectOrEndTwilioCall } from "@/lib/twilio-provider";
import { callsFeatures } from "@/lib/outbound-calls-policy";
const schema = z
  .object({
    action: z.enum(["next", "hangup", "pause", "resume", "end", "skip"]),
    handoffId: z.string().uuid().optional(),
  })
  .strict();
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission(request, "outbound.read");
  if (denied) return denied;
  const { id } = await params;
  try {
    if (!z.string().uuid().safeParse(id).success)
      throw new TeamMutationFailure("invalid", "Invalid session.");
    const input = schema.parse(
      await readBoundedJsonRequest(request.clone() as NextRequest, {
        maximumBytes: 8192,
        deadlineMs: 10000,
        rejectDuplicateObjectKeys: true,
      }),
    );
    if (input.action === "next")
      return dispatchNextSessionCall(request, id, input.handoffId);
    return callsAtomic(request, {
      schema,
      permission:
        input.action === "resume"
          ? ["calls.place", "outbound.write"]
          : "calls.place",
      external: input.action === "resume",
      action: input.action,
      entityId: id,
      work: async (tx, value, m) => {
        const s = await lockCallingSession(
          tx,
          id,
          m.actor.id!,
          m.expectedVersion,
        );
        if (value.action === "resume") {
          if (s.state !== "paused" || s.current_operation_id)
            throw new TeamMutationFailure(
              "conflict",
              "Save the pending call outcome before resuming.",
            );
          if (!callsFeatures()[s.mode])
            throw new TeamMutationFailure(
              "forbidden",
              "Calling is temporarily disabled.",
            );
          const [row] = await tx.execute(
            sql`update outbound_call_sessions set state='connecting',agent_request_key=${randomUUID()}::uuid,agent_call_sid=null,agent_dispatched_at=now(),agent_joined_at=null,version=version+1,last_error=null,last_activity_at=now() where id=${id}::uuid returning *`,
          );
          return { action: value.action, session: row as CallingSessionRow };
        }
        if (value.action === "skip") {
          if (s.current_operation_id || !value.handoffId)
            throw new TeamMutationFailure(
              "conflict",
              "Finish the current call before skipping.",
            );
          const skipped = [
            ...new Set([...s.skipped_ids, value.handoffId]),
          ].slice(-1000);
          await tx.execute(
            sql`update outbound_call_sessions set skipped_ids=${JSON.stringify(skipped)}::jsonb,version=version+1,last_activity_at=now() where id=${id}::uuid`,
          );
        } else if (value.action === "pause" || value.action === "end") {
          const state = "paused";
          await tx.execute(
            sql`update outbound_call_sessions set state=${state},agent_joined_at=null,ended_at=null,version=version+1,last_activity_at=now() where id=${id}::uuid`,
          );
        } else if (value.action === "hangup") {
          if (!s.current_operation_id)
            throw new TeamMutationFailure(
              "conflict",
              "No customer call is active.",
            );
          await tx.execute(
            sql`update outbound_call_sessions set version=version+1,last_activity_at=now() where id=${id}::uuid`,
          );
        }
        return { action: value.action, session: s };
      },
      afterCommit: async (data) => {
        const s = data.session;
        if (data.action === "resume" && s.mode === "phone")
          return connectCallingPhone(s);
        if (data.action === "pause" || data.action === "end") {
          const result = await stopSessionAudio(s);
          if (result.ok && data.action === "end" && !s.current_operation_id)
            await getDb().execute(
              sql`update outbound_call_sessions set state='ended',ended_at=now(),version=version+1 where id=${id}::uuid and state='paused' and current_operation_id is null`,
            );
          if (!result.ok)
            await getDb().execute(
              sql`update outbound_call_sessions set state='attention',ended_at=null,last_error='Audio termination could not be confirmed. Hang up your phone and reconcile the call.',version=version+1 where id=${id}::uuid`,
            );
        }
        if (data.action === "hangup" && s.current_operation_id) {
          const [op] = await getDb().execute(
            sql`select provider_operation_id from team_call_operations where id=${s.current_operation_id}::uuid and guard_released_at is null`,
          );
          if (op?.["provider_operation_id"]) {
            const result = await inspectOrEndTwilioCall(
              z.string().parse(op["provider_operation_id"]),
              true,
            );
            if (!result.ok)
              throw new TeamMutationFailure(
                "provider_failed",
                "The call could not be ended. Your session is preserved.",
              );
          }
        }
      },
    });
  } catch (error) {
    return teamMutationExceptionResponse(error);
  }
}
