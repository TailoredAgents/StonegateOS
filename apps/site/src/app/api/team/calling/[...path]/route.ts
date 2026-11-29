import { NextResponse, type NextRequest } from "next/server";
import { requireTeamPrincipal } from "../../auth";
import { callAdminApiAs } from "@/app/team/lib/api";
import { readBoundedTeamBody } from "./request-body";
const paths = [
  /^outbound\/calls$/,
  /^outbound\/calls\/manage$/,
  /^outbound\/calls\/[\da-f-]{36}\/outcome$/,
  /^call-sessions$/,
  /^call-sessions\/[\da-f-]{36}\/(actions|draft|token)$/,
  /^integrations\/batchdialer$/,
];
async function forward(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const path = (await params).path.join("/");
  if (!paths.some((p) => p.test(path)))
    return NextResponse.json({ message: "Not found." }, { status: 404 });
  const auth = await requireTeamPrincipal(request, {
    permissions: "outbound.read",
    returnJson: true,
  });
  if (!auth.ok) return auth.response;
  try {
    const body =
      request.method === "GET" ? undefined : await readBoundedTeamBody(request);
    const response = await callAdminApiAs(
      auth.principal,
      "/api/admin/" + path + request.nextUrl.search,
      {
        method: request.method,
        ...(body === undefined
          ? {}
          : {
              body,
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": request.headers.get("idempotency-key") ?? "",
                ...(request.headers.get("if-match")
                  ? { "If-Match": request.headers.get("if-match")! }
                  : {}),
              },
            }),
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
        message:
          "The calling service could not be reached. Your call may still be active; refresh its status before retrying.",
      },
      { status: 502 },
    );
  }
}
export const GET = forward;
export const POST = forward;
