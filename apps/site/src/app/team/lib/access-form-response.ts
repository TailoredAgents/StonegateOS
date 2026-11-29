import { NextResponse, type NextRequest } from "next/server";

/** Add progressive JSON feedback without changing the existing mutation or
 * native POST/redirect contract. Authorization remains in each route. */
export function withAccessFormResponse<Args extends unknown[]>(
  handler: (request: NextRequest, ...args: Args) => Promise<Response>,
) {
  return async (request: NextRequest, ...args: Args): Promise<Response> => {
    const json = request.headers.get("accept")?.includes("application/json");
    const response = await handler(request, ...args);
    if (!json || response.status !== 303) return response;
    const cookies = new NextResponse(null, { headers: response.headers })
      .cookies;
    const error = cookies.get("myst-flash-error")?.value;
    const message = error ?? cookies.get("myst-flash")?.value ?? "Saved";
    const destination = response.headers.get("location");
    const result = NextResponse.json(
      { ok: !error, message, ...(error ? {} : { redirectTo: destination }) },
      { status: error ? 400 : 200 },
    );
    for (const cookie of cookies.getAll()) {
      // Inline errors are already displayed, and must not reappear on a later
      // unrelated page. Preserve session and success cookies.
      if (cookie.name !== "myst-flash-error") result.cookies.set(cookie);
    }
    return result;
  };
}
