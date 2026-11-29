import type { NextRequest } from "next/server";

const mockRequireTeamPrincipal = jest.fn();
const mockCallAdminApiAs = jest.fn<
  Promise<Response>,
  [Record<string, unknown>, string, RequestInit]
>();
jest.mock("@/app/api/team/auth", () => ({
  requireTeamPrincipal: mockRequireTeamPrincipal,
}));
jest.mock("@/app/team/lib/api", () => ({ callAdminApiAs: mockCallAdminApiAs }));

import { POST } from "../../../site/src/app/api/team/companies/route";

describe("company Site mutation forwarding", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRequireTeamPrincipal.mockResolvedValue({ ok: true, principal: {} });
    mockCallAdminApiAs.mockResolvedValue(Response.json({ ok: true }));
  });

  it.each([null, '"7"', ""])(
    "preserves an absent, valid or invalid version header (%s)",
    async (version) => {
      const url = new URL("https://site.example.test/api/team/companies");
      const headers = new Headers({
        "Content-Type": "application/json",
        "Idempotency-Key": "company-create-test-1234567890",
      });
      if (version !== null) headers.set("If-Match", version);
      const body = JSON.stringify({ action: "create", name: "Test company" });
      const request = new Request(url, { method: "POST", headers, body });
      Object.defineProperty(request, "nextUrl", { value: url });

      const response = await POST(request as NextRequest);

      expect(response.status).toBe(200);
      const [, , init] = mockCallAdminApiAs.mock.calls[0]!;
      const forwarded = new Headers(init.headers);
      expect(forwarded.get("If-Match")).toBe(version);
      expect(forwarded.get("Idempotency-Key")).toBe(headers.get("Idempotency-Key"));
      expect(init.body).toBe(body);
    },
  );
});
