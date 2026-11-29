import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/permissions";
import { getVerifiedRequestActor } from "@/lib/verified-actor-context";
import { readCallingSession, browserCallingToken } from "@/lib/outbound-calls";
import {
  isAllowedTeamMutationOrigin,
  teamMutationExceptionResponse,
} from "@/lib/team-mutation";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission(request, "calls.place");
  if (denied) return denied;
  if (!isAllowedTeamMutationOrigin(request))
    return NextResponse.json({ message: "Invalid origin." }, { status: 403 });
  const actor = getVerifiedRequestActor(request),
    { id } = await params;
  if (!actor?.id || !z.string().uuid().safeParse(id).success)
    return NextResponse.json({ message: "Invalid session." }, { status: 401 });
  const s = await readCallingSession(actor.id);
  if (
    !s ||
    s.id !== id ||
    !["connecting", "ready", "calling", "wrapup"].includes(s.state)
  )
    return NextResponse.json(
      { message: "Resume your calling session first." },
      { status: 409 },
    );
  try {
    return NextResponse.json(
      { ok: true, ...browserCallingToken(s) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (e) {
    return teamMutationExceptionResponse(e);
  }
}
