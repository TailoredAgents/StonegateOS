import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireTeamPrincipal } from "../../auth";
import { callAdminApiAs } from "@/app/team/lib/api";
export async function POST(request: NextRequest) {
  const auth = await requireTeamPrincipal(request, {
    permissions: "messages.write",
    returnJson: true,
  });
  if (!auth.ok) return auth.response;
  try {
    const response = await callAdminApiAs(
      auth.principal,
      "/api/admin/inbox/context",
      {
        method: "POST",
        body: await request.text(),
        headers: {
          "Idempotency-Key": request.headers.get("idempotency-key") ?? "",
        },
      },
    );
    return new NextResponse(await response.text(), {
      status: response.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json(
      {
        error:
          "Message assignment could not be confirmed. Retry with the same selection.",
      },
      { status: 502 },
    );
  }
}
