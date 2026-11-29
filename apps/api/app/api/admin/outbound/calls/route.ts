import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/permissions";
import { getVerifiedRequestActor } from "@/lib/verified-actor-context";
import { callsWorkspace } from "@/lib/outbound-calls";
export async function GET(request: NextRequest) {
  const denied = await requirePermission(request, "outbound.read");
  if (denied) return denied;
  const actor = getVerifiedRequestActor(request);
  if (!actor?.id)
    return NextResponse.json({ message: "Sign in to call." }, { status: 401 });
  const params = request.nextUrl.searchParams,
    assigneeId = params.get("assigneeId") ?? actor.id;
  if (!z.string().uuid().safeParse(assigneeId).success)
    return NextResponse.json({ message: "Invalid assignee." }, { status: 422 });
  const managers = actor.role === "owner" || actor.role === "admin";
  if (assigneeId !== actor.id && !managers) {
    const denied = await requirePermission(request, "outbound.import");
    if (denied) return denied;
  }
  try {
    return NextResponse.json(
      {
        ok: true,
        ...(await callsWorkspace(actor.id, {
          assigneeId,
          filter: params.get("filter") ?? "due",
          offset: Number(params.get("offset")) || 0,
          managers,
        })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json(
      { message: "Calls could not be loaded. Please retry." },
      { status: 503 },
    );
  }
}
