import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireTeamPrincipal } from "@/app/api/team/auth";
import { callAdminApiAs } from "@/app/team/lib/api";
import { parseInboxThreadRouteId } from "@/app/team/inbox-thread-page";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ threadId: string }> },
) {
  const auth = await requireTeamPrincipal(request, {
    permissions: ["messages.read", "contacts.read"],
    permissionMode: "all",
    returnJson: true,
  });
  if (!auth.ok) return auth.response;
  const parsed = parseInboxThreadRouteId((await context.params).threadId);
  if (!parsed.ok)
    return NextResponse.json(
      { error: parsed.error },
      { status: parsed.status },
    );
  const query = request.nextUrl.searchParams.toString();
  const response = await callAdminApiAs(
    auth.principal,
    `/api/admin/inbox/threads/${parsed.threadId}/calls${query ? `?${query}` : ""}`,
    { method: "GET" },
  ).catch(() => null);
  if (!response)
    return NextResponse.json(
      { error: "Calls could not be loaded. Try again." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  return new NextResponse(await response.text(), {
    status: response.status,
    headers: {
      "content-type": "application/json",
      "cache-control": "private, no-store",
    },
  });
}
