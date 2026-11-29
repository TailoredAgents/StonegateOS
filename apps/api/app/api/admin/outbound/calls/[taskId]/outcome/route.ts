import { type NextRequest } from "next/server";
import { z } from "zod";
import { callsAtomic } from "@/lib/outbound-calls-http";
import { callOutcomeSchema } from "@/lib/outbound-calls-policy";
import { saveCallOutcome } from "@/lib/outbound-calls";
import { teamMutationErrorResponse } from "@/lib/team-mutation";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ taskId: string }> },
) {
  const { taskId } = await params;
  if (!z.string().uuid().safeParse(taskId).success)
    return teamMutationErrorResponse("invalid", "Invalid call task.");
  return callsAtomic(request, {
    schema: callOutcomeSchema,
    action: "outcome",
    entityId: taskId,
    work: (tx, input, mutation) => saveCallOutcome(tx, mutation, taskId, input),
  });
}
