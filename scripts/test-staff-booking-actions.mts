import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
const repo = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(`${repo}package.json`);
const { build } = createRequire(require.resolve("tsx"))("esbuild");
const member = "11111111-1111-4111-8111-111111111111";
void test("staff booking attribution, conditional services, atomic address payload and uncertain retries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stonegate-staff-actions-"));
  try {
    const source = await readFile(
      `${repo}apps/site/src/app/team/staff-booking-actions.ts`,
      "utf8",
    );
    await build({
      stdin: {
        contents: `
      import {parseAppointmentBookingFormData} from './apps/site/src/app/team/lib/booking-details';
      import {readScheduleWarning} from './apps/site/src/app/team/lib/schedule-warning';
      const requireCurrentTeamPrincipal=async()=>globalThis.__principal;
      const hasTeamPermission=(p,k)=>p.permissions.includes(k);
      const revalidatePath=()=>{};
      const callAdminApiAs=async(p,path,init)=>{globalThis.__calls.push({path,init});return globalThis.__answer();};
      ${source.slice(source.indexOf("export type StaffBookingResult"))}
    `,
        resolveDir: repo,
        loader: "ts",
      },
      outfile: `${dir}/actions.mjs`,
      bundle: true,
      platform: "node",
      format: "esm",
    });
    const { bookStaffAppointment } = await import(
      pathToFileURL(`${dir}/actions.mjs`).href
    );
    const g = globalThis as any;
    g.__principal = { memberId: member, permissions: ["bookings.manage"] };
    g.__calls = [];
    g.__answer = () =>
      Response.json({
        ok: true,
        appointmentId: "appointment-1",
        startAt: "2027-01-12T15:00:00Z",
      });
    function form(overrides: Record<string, string> = {}) {
      const data = new FormData();
      Object.entries({
        contactId: "22222222-2222-4222-8222-222222222222",
        requestKey: "staff-booking:fixture-retry-1234",
        startAt: "2027-01-12T10:00",
        appointmentType: "job",
        serviceType: "junk_removal",
        priceInputMode: "range",
        priceRangeMin: "300",
        priceRangeMax: "500",
        loadSize: "quarter_to_half",
        addressLine1: "125 Fixture Lane",
        addressLine2: "Unit 12",
        city: "Woodstock",
        state: "GA",
        postalCode: "30188",
        assignedAssociateMemberId: "forged",
        soldByMemberId: "forged",
        sourceTeamMemberId: "forged",
        sourceType: "team_member",
        ...overrides,
      }).forEach(([k, v]) => data.set(k, v));
      return data;
    }
    let result = await bookStaffAppointment(form());
    assert.equal(result.ok, true);
    assert.equal(result.draftText, undefined);
    assert.equal(g.__calls.length, 1);
    const payload = JSON.parse(g.__calls[0].init.body);
    assert.equal(payload.assignedAssociateMemberId, member);
    assert.equal(payload.soldByMemberId, member);
    assert.equal(payload.bookingDetails.source.teamMemberId, member);
    assert.equal(payload.newAddress.addressLine2, "Unit 12");
    assert.equal(payload.durationMinutes, 60);
    assert.equal(payload.travelBufferMinutes, 30);
    assert.equal(
      g.__calls[0].init.headers["Idempotency-Key"],
      "staff-booking:fixture-retry-1234",
    );
    result = await bookStaffAppointment(
      form({
        appointmentType: "in_person_quote",
        priceRangeMin: "",
        priceRangeMax: "",
      }),
    );
    assert.equal(result.ok, true);
    const quote = JSON.parse(g.__calls.at(-1).init.body);
    assert.equal(quote.bookingDetails, undefined);
    assert.deepEqual(quote.services, []);
    result = await bookStaffAppointment(
      form({
        serviceType: "moving",
        movingDestinationAddress: "200 Other Road",
      }),
    );
    assert.equal(result.ok, true);
    assert.deepEqual(JSON.parse(g.__calls.at(-1).init.body).services, [
      "moving",
    ]);
    result = await bookStaffAppointment(
      form({
        propertyId: "33333333-3333-4333-8333-333333333333",
        instantQuoteId: "44444444-4444-4444-8444-444444444444",
        sourceType: "google",
      }),
    );
    assert.equal(result.ok, true);
    const handoff = JSON.parse(g.__calls.at(-1).init.body);
    assert.equal(
      handoff.instantQuoteId,
      "44444444-4444-4444-8444-444444444444",
    );
    assert.equal(handoff.propertyId, "33333333-3333-4333-8333-333333333333");
    assert.equal(handoff.source, "team_instant_quote");
    assert.equal(handoff.bookingDetails.source.type, "google");
    assert.equal(handoff.newAddress, undefined);
    const before = g.__calls.length;
    assert.equal(
      (await bookStaffAppointment(form({ postalCode: "" }))).ok,
      false,
    );
    assert.equal(g.__calls.length, before);
    g.__answer = () =>
      Response.json({ retryable: true, message: "Busy" }, { status: 409 });
    assert.equal((await bookStaffAppointment(form())).uncertain, true);
    const first = g.__calls.at(-1);
    g.__answer = () =>
      Response.json({
        ok: true,
        appointmentId: "same-booking",
        startAt: "2027-01-12T15:00:00Z",
      });
    assert.equal((await bookStaffAppointment(form())).ok, true);
    assert.deepEqual(g.__calls.at(-1), first);
    g.__answer = () => {
      throw Error("lost response");
    };
    assert.equal((await bookStaffAppointment(form())).uncertain, true);
    g.__answer = () =>
      Response.json({ message: "Invalid date" }, { status: 422 });
    assert.equal((await bookStaffAppointment(form())).uncertain, false);
    g.__principal.permissions = [];
    const count = g.__calls.length;
    assert.equal((await bookStaffAppointment(form())).ok, false);
    assert.equal(g.__calls.length, count);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
