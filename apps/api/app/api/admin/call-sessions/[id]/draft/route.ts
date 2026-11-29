import { type NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { callsAtomic } from "@/lib/outbound-calls-http";
import { TeamMutationFailure } from "@/lib/team-mutation";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return callsAtomic(request, {
    schema: z
      .object({ operationId: z.string().uuid(), notes: z.string().max(5000) })
      .strict(),
    action: "draft",
    entityId: id,
    work: async (tx, input, m) => {
      if (!z.string().uuid().safeParse(id).success)
        throw new TeamMutationFailure("invalid", "Invalid session.");
      const [saved] = await tx.execute(
        sql`update outbound_call_sessions set draft_notes=${input.notes},draft_version=draft_version+1 where id=${id}::uuid and member_id=${m.actor.id!}::uuid and current_operation_id=${input.operationId}::uuid and draft_version::text=${m.expectedVersion} returning draft_version as version`,
      );
      if (!saved)
        throw new TeamMutationFailure(
          "conflict",
          "Notes changed in another window. Your local notes are still here.",
        );
      return saved;
    },
  });
}
