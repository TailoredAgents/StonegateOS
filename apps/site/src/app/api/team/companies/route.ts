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
    const mutationHeaders = new Headers();
    for (const name of ["Idempotency-Key", "If-Match"]) {
      const value = request.headers.get(name);
      // An absent version means creation; an empty version is invalid.
      // Preserve that distinction, including explicitly malformed headers.
      if (value !== null) mutationHeaders.set(name, value);
    }
    const result = await callAdminApiAs(
      auth.principal,
      `/api/admin/partner-management/v1/companies?${params}`,
      {
        method: request.method,
        ...(request.method === "POST"
          ? {
              body: await request.text(),
              headers: mutationHeaders,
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
