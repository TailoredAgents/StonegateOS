import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { requireTeamPrincipal } from "../auth";
import { callAdminApiAs } from "@/app/team/lib/api";
export async function GET(request: NextRequest) {
  return forward(request);
}
export async function POST(request: NextRequest) {
  return forward(request);
}
async function forward(request: NextRequest) {
  const auth = await requireTeamPrincipal(request, {
    permissions: "partners.accounts.read",
    returnJson: true,
  });
  if (!auth.ok) return auth.response;
  const params = new URLSearchParams();
  for (const key of ["q", "accountId", "offset", "archived"]) {
    const value = request.nextUrl.searchParams.get(key);
    if (value) params.set(key, value);
  }
  try {
    const result = await callAdminApiAs(
      auth.principal,
      `/api/admin/partner-management/v1/companies?${params}`,
      {
        method: request.method,
        ...(request.method === "POST"
          ? {
              body: await request.text(),
              headers: {
                "Idempotency-Key": request.headers.get("idempotency-key") ?? "",
                "If-Match": request.headers.get("if-match") ?? "",
              },
            }
          : {}),
      },
    );
    return new NextResponse(await result.text(), {
      status: result.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json(
      {
        error: "Company services are unavailable. Your entries are preserved.",
      },
      { status: 502 },
    );
  }
}
