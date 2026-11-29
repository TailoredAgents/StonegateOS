import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { callsAtomic } from "@/lib/outbound-calls-http";
import {
  prepareCallingSession,
  connectCallingPhone,
  readCallingSession,
} from "@/lib/outbound-calls";
import { requirePermission } from "@/lib/permissions";
import { getVerifiedRequestActor } from "@/lib/verified-actor-context";
export async function GET(request: NextRequest) {
  const denied = await requirePermission(request, "outbound.read");
  if (denied) return denied;
  const actor = getVerifiedRequestActor(request);
  if (!actor?.id)
    return NextResponse.json({ message: "Sign in." }, { status: 401 });
  return NextResponse.json(
    { session: (await readCallingSession(actor.id)) ?? null },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
export async function POST(request: NextRequest) {
  return callsAtomic(request, {
    schema: z.object({ mode: z.enum(["phone", "browser"]) }).strict(),
    permission: ["calls.place", "outbound.write"],
    external: true,
    action: "session_start",
    work: (tx, input, m) => prepareCallingSession(tx, m.actor.id!, input.mode),
    afterCommit: (s) =>
      s.mode === "phone" ? connectCallingPhone(s) : Promise.resolve(),
  });
}
