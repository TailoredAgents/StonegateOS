import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { getDb, closeDbForTests, teamMembers } from "@/db";
import { setVerifiedRequestActor } from "@/lib/verified-actor-context";
const jest = import.meta.jest;
const memberId = randomUUID();
let denied = false;
const permissions: string[][] = [];
(
  jest.unstable_mockModule as (
    path: string,
    factory: () => Record<string, unknown>,
  ) => void
)("@/lib/permissions", () => ({
  requirePermission: (req: NextRequest, required: string | string[]) => {
    permissions.push(Array.isArray(required) ? required : [required]);
    if (denied)
      return Promise.resolve(
        Response.json({ error: "forbidden" }, { status: 403 }),
      );
    setVerifiedRequestActor(req, {
      type: "human",
      id: memberId,
      role: "owner",
      authMethod: "team_session",
      sessionId: randomUUID(),
    });
    return Promise.resolve(null);
  },
}));
const sessions = await import("../../app/api/admin/call-sessions/route");
const actions = await import(
  "../../app/api/admin/call-sessions/[id]/actions/route"
);
const request = (
  body: unknown,
  key = randomUUID(),
  origin = "http://localhost",
  version?: string,
) =>
  new NextRequest("http://localhost/api/admin/call-sessions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key,
      Origin: origin,
      Host: "localhost",
      ...(version ? { "If-Match": version } : {}),
    },
    body: JSON.stringify(body),
  });
beforeAll(async () => {
  process.env["OUTBOUND_BROWSER_CALLING_ENABLED"] = "true";
  await getDb()
    .insert(teamMembers)
    .values({ id: memberId, name: "Calls API test", active: true });
});
afterAll(async () => {
  await closeDbForTests();
});
it("enforces the real mutation origin and idempotency boundaries before creating audio", async () => {
  const cross = await sessions.POST(
    request({ mode: "browser" }, randomUUID(), "https://untrusted.invalid"),
  );
  expect(cross.status).toBe(403);
  const missing = await sessions.POST(request({ mode: "browser" }, ""));
  expect(missing.status).toBe(422);
  expect(
    (
      await getDb().execute(
        sql`select id from outbound_call_sessions where member_id=${memberId}::uuid`,
      )
    ).length,
  ).toBe(0);
});
it("requires calls and outbound write permissions", async () => {
  denied = true;
  try {
    expect((await sessions.POST(request({ mode: "browser" }))).status).toBe(
      403,
    );
  } finally {
    denied = false;
  }
  expect(
    permissions.some(
      (p) => p.includes("calls.place") && p.includes("outbound.write"),
    ),
  ).toBe(true);
});
it("replays the same durable session start without a second session", async () => {
  const key = randomUUID();
  const first = await sessions.POST(request({ mode: "browser" }, key));
  expect(first.status).toBe(200);
  const second = await sessions.POST(request({ mode: "browser" }, key));
  expect(second.status).toBe(200);
  const one = (await first.json()) as { data: { id: string } },
    two = (await second.json()) as { data: { id: string } };
  expect(two.data.id).toBe(one.data.id);
  const rows = await getDb().execute(
    sql`select id from outbound_call_sessions where member_id=${memberId}::uuid`,
  );
  expect(rows).toHaveLength(1);
  const stale = await actions.POST(
    request(
      { action: "skip", handoffId: randomUUID() },
      randomUUID(),
      "http://localhost",
      "99",
    ),
    { params: Promise.resolve({ id: one.data.id }) },
  );
  expect(stale.status).toBe(409);
});
