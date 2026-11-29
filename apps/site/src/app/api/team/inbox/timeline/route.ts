import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireTeamPrincipal } from "../../auth";
import { callAdminApiAs } from "@/app/team/lib/api";

export async function GET(request: NextRequest): Promise<Response> {
  const auth = await requireTeamPrincipal(request, {
    permissions: "messages.read",
    returnJson: true,
  });
  if (!auth.ok) return auth.response;

  const contactId = (
    request.nextUrl.searchParams.get("contactId") ?? ""
  ).trim();
  if (!contactId) {
    return NextResponse.json({ error: "contact_id_required" }, { status: 400 });
  }

  const params = new URLSearchParams({ contactId });
  for (const key of ["segment", "accountId"]) {
    const value = request.nextUrl.searchParams.get(key);
    if (value) params.set(key, value);
  }
  const limit = (request.nextUrl.searchParams.get("limit") ?? "").trim();
  if (limit) params.set("limit", limit);
  if (request.nextUrl.searchParams.get("snapshot") === "1") {
    params.set("snapshot", "1");
  }
  const scope = (request.nextUrl.searchParams.get("scope") ?? "").trim();
  if (scope) params.set("scope", scope);
  const campaign = (request.nextUrl.searchParams.get("campaign") ?? "").trim();
  if (campaign) params.set("campaign", campaign);
  const segment = (request.nextUrl.searchParams.get("segment") ?? "").trim();
  if (segment) params.set("segment", segment);
  const memberId = (request.nextUrl.searchParams.get("memberId") ?? "").trim();
  if (memberId) params.set("memberId", memberId);

  const res = await callAdminApiAs(
    auth.principal,
    `/api/admin/inbox/timeline?${params.toString()}`,
    { method: "GET" },
  ).catch(() => null);
  if (!res)
    return NextResponse.json(
      { error: "upstream_unreachable" },
      { status: 502 },
    );

  const bodyText = await res.text().catch(() => "");
  return new NextResponse(bodyText, {
    status: res.status,
    headers: {
      "content-type": res.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    },
  });
}
