import type { NextRequest } from "next/server";

const mockRequireTeamPrincipal = jest.fn();
const mockDailyWorkflow = jest.fn(() => false);
jest.mock(
  "../../../site/src/lib/staff-daily-workflow",
  () => ({
    isStaffDailyWorkflowEnabled: mockDailyWorkflow,
  }),
  { virtual: true },
);
const mockCallAdminApiAs = jest.fn<
  Promise<Response>,
  [Record<string, unknown>, string, RequestInit]
>();
jest.mock("@/app/api/team/auth", () => ({
  requireTeamPrincipal: mockRequireTeamPrincipal,
}));
jest.mock("@/app/team/lib/api", () => ({ callAdminApiAs: mockCallAdminApiAs }));

import { GET } from "../../../site/src/app/api/team/contacts/route";
import { QuoteV2StaffClient } from "../../../site/src/app/team/lib/quote-v2-client";

describe("quote client search", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDailyWorkflow.mockReturnValue(false);
    mockRequireTeamPrincipal.mockResolvedValue({ ok: true, principal: {} });
    mockCallAdminApiAs.mockResolvedValue(Response.json({ contacts: [] }));
  });

  it("includes callers without a legacy residential classification in customer search", async () => {
    mockDailyWorkflow.mockReturnValue(true);
    const url = new URL(
      "https://site.example.test/api/team/contacts?q=2025550147",
    );
    const request = new Request(url);
    Object.defineProperty(request, "nextUrl", { value: url });
    expect((await GET(request as NextRequest)).status).toBe(200);
    const upstream = new URL(mockCallAdminApiAs.mock.calls[0]![1], url.origin);
    expect(upstream.searchParams.get("scope")).toBe("customers");
    expect(upstream.searchParams.get("q")).toBe("2025550147");
  });

  it("explicitly requests quote clients from the shared search service", async () => {
    const fetcher = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockResolvedValue(Response.json({ contacts: [] }));
    await new QuoteV2StaffClient({ fetcher }).searchContacts({
      query: "Business",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const target = fetcher.mock.calls[0]![0];
    if (typeof target !== "string")
      throw new Error("Expected a client search URL.");
    const url = new URL(target, "https://site.example.test");
    expect(url.searchParams.get("purpose")).toBe("quote");
    expect(url.searchParams.get("q")).toBe("Business");
  });

  it.each([false, true])(
    "preserves search scope and its permissions (quote=%s)",
    async (quote) => {
      const url = new URL(
        "https://site.example.test/api/team/contacts?q=Business",
      );
      if (quote) url.searchParams.set("purpose", "quote");
      const request = new Request(url);
      Object.defineProperty(request, "nextUrl", { value: url });
      expect((await GET(request as NextRequest)).status).toBe(200);
      expect(mockRequireTeamPrincipal).toHaveBeenCalledWith(request, {
        permissions: quote
          ? ["contacts.read", "quotes.write"]
          : "contacts.read",
        permissionMode: "all",
        returnJson: true,
      });
      const upstream = new URL(
        mockCallAdminApiAs.mock.calls[0]![1],
        url.origin,
      );
      expect(upstream.searchParams.get("purpose")).toBe(quote ? "quote" : null);
    },
  );
});
