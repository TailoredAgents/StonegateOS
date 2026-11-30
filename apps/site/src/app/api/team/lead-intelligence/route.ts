import { NextResponse, type NextRequest } from "next/server";
import { requireTeamPrincipal } from "../auth";
import { callAdminApiAs } from "@/app/team/lib/api";
export const dynamic = "force-dynamic";
async function proxy(request: NextRequest, write: boolean) {
  const auth = await requireTeamPrincipal(request, {
    permissions: write ? "sales.write" : "sales.read",
    returnJson: true,
  });
  if (!auth.ok) return auth.response;
  let body: string | undefined;
  if (write) {
    body = await request.text();
    if (Buffer.byteLength(body) > 131072)
      return NextResponse.json({ error: "Request too large" }, { status: 413 });
  }
  const query = new URLSearchParams();
  for (const key of ["page", "filter", "opportunity", "search"]) {
    const v = request.nextUrl.searchParams.get(key);
    if (v) query.set(key, v);
  }
  const headers = new Headers();
  for (const key of ["idempotency-key", "if-match"]) {
    const value = request.headers.get(key);
    if (value) headers.set(key, value);
  }
  const r = await callAdminApiAs(
    auth.principal,
    `/api/admin/lead-intelligence?${query}`,
    { method: write ? "POST" : "GET", headers, body },
  ).catch(() => null);
  if (!r)
    return NextResponse.json(
      {
        error: { message: "Connection interrupted. Refresh before retrying." },
      },
      { status: 502 },
    );
  return new NextResponse(await r.text(), {
    status: r.status,
    headers: {
      "content-type": "application/json",
      "cache-control": "private, no-store",
    },
  });
}
export async function GET(request: NextRequest) {
  return proxy(request, false);
}
export async function POST(request: NextRequest) {
  return proxy(request, true);
}
