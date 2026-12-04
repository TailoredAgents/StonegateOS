import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import tailwindConfig from "../apps/site/tailwind.config";

const repo = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/u, "");
const require = createRequire(`${repo}/package.json`);
// The site package is CommonJS; use its exports consistently on Node 20 and 24.
const { customerNotes, customerNoteText, isImportedNote } =
  require("./apps/site/src/app/team/lib/customer-note-presentation.ts") as typeof import("../apps/site/src/app/team/lib/customer-note-presentation");

test("customer notes hide generated follow-up metadata while preserving original and human content", () => {
  const metadata =
    "[auto] contactId=11111111-1111-4111-8111-111111111111\n[auto] leadId=22222222-2222-4222-8222-222222222222\nkind=follow_up\nstep=fixed_same_day\nstepMinutes=483";
  const notes = [
    { id: "automatic", body: metadata },
    { id: "mixed", body: metadata + "\nKeep the blue cabinet." },
    { id: "duplicate", body: "Keep the blue cabinet." },
  ];
  assert.deepEqual(customerNotes(notes), [
    { id: "mixed", body: "Keep the blue cabinet." },
  ]);
  assert.equal(notes[0]!.body, metadata);
  assert.equal(notes[1]!.body, metadata + "\nKeep the blue cabinet.");
  for (const days of [7, 14, 30]) {
    const reactivation = metadata.replace(
      "step=fixed_same_day",
      `step=reactivation_day_${days}`,
    );
    assert.equal(customerNoteText(reactivation), "");
    assert.equal(
      customerNoteText(reactivation + "\nKeep the blue cabinet."),
      "Keep the blue cabinet.",
    );
    assert.equal(
      customerNoteText(`step=reactivation_day_${days}`),
      `step=reactivation_day_${days}`,
    );
  }
  assert.equal(
    customerNoteText("kind=follow_up\nstepMinutes=30"),
    "kind=follow_up\nstepMinutes=30",
  );
  assert.equal(
    customerNoteText("[auto] Customer asked us to keep the cabinet."),
    "[auto] Customer asked us to keep the cabinet.",
  );
  assert.equal(
    customerNoteText(
      "[auto] contactId=11111111-1111-4111-8111-111111111111\nkind=speed_to_lead",
    ),
    "",
  );
});

test("import details require explicit markers instead of matching words in customer notes", () => {
  assert.equal(
    isImportedNote("[important]\nKeep the family photographs."),
    false,
  );
  assert.equal(
    customerNoteText("[important]\nKeep the family photographs."),
    "[important]\nKeep the family photographs.",
  );
  assert.equal(
    isImportedNote("An important note about the customer's legacy furniture."),
    false,
  );
  assert.equal(isImportedNote("Ask about their migration schedule."), false);
  assert.equal(
    isImportedNote(
      "[outbound-import-note:fixture]\nCustomer asked for a quote.",
    ),
    true,
  );
  assert.equal(
    isImportedNote(
      "Title: Owner | Source list: imported leads | Company ID: SG-003 | Next action: Arrange an estimate.",
    ),
    true,
  );
});

// Actual shell, drawers and action forms; synthetic API/action boundaries only.
// No account, database, message provider or booking mutation is contacted.
const { build } = createRequire(require.resolve("tsx"))("esbuild");
const siteRequire = createRequire(`${repo}/apps/site/package.json`);
const contactId = "11111111-1111-4111-8111-111111111111";
const employeeId = "22222222-2222-4222-8222-222222222222";
const threadId = "33333333-3333-4333-8333-333333333333";
const property = {
  id: "property-1",
  addressLine1: "123 Local Lane",
  addressLine2: "Building 4, Unit 210",
  city: "Atlanta",
  state: "GA",
  postalCode: "30301",
};
const fixture = {
  ok: true,
  contact: {
    id: contactId,
    name: "Casey Customer",
    firstName: "Casey",
    lastName: "Customer",
    phone: "404-555-0100",
    phoneE164: "+14045550100",
    email: null,
    salespersonMemberId: null,
    pipeline: { stage: "new", notes: null },
    stats: { appointments: 1, quotes: 0 },
    notesCount: 0,
    remindersCount: 0,
    lastActivityAt: null,
  },
  properties: [property],
  upcomingAppointments: [
    {
      id: "appointment-1",
      status: "requested",
      startAt: "2026-10-20T14:00:00.000Z",
      durationMinutes: 90,
      travelBufferMinutes: 30,
      appointmentType: "job",
      rescheduleToken: "local-only",
      property,
    },
  ],
  quotes: [],
  missingFields: [],
  recommendedIntent: "booking",
};

async function harness() {
  const css = (
    await siteRequire("postcss")([
      siteRequire("tailwindcss")({
        ...tailwindConfig,
        content: [`${repo}/apps/site/src/**/*.{ts,tsx}`],
      }),
    ]).process(readFileSync(`${repo}/apps/site/src/app/globals.css`, "utf8"), {
      from: `${repo}/apps/site/src/app/globals.css`,
    })
  ).css;
  const bundle = await build({
    stdin: {
      contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {TeamAppShell} from './src/app/team/components/TeamAppShell';
      import {StaffBookingForm} from './src/app/team/components/StaffBookingForm';
      import {InboxCustomerWorkspaceClient} from './src/app/team/components/InboxCustomerWorkspaceClient';
      import {INBOX_DRAFT_INSERT_EVENT} from './src/app/team/inbox-composer-drafts';
      const readOnly=new URLSearchParams(location.search).has('readonly'), compact=new URLSearchParams(location.search).has('compact'), actor=new URLSearchParams(location.search).has('otherEmployee')?'99999999-9999-4999-8999-999999999999':'${employeeId}';
      const params=new URLSearchParams(location.search);
      const handoff=params.has('quote')?{instantQuoteId:'quote-1',contactId:'${contactId}',propertyId:'property-1',leadId:'lead-1',attribution:{quoteSource:'website',leadSource:'website'},bookingPrefill:{appointmentType:'junk_removal',propertyId:'property-1',priceRangeMinCents:30000,priceRangeMaxCents:50000,loadSize:{kind:'quarter_to_half',customLoads:null},source:{type:'website'},notes:'Original quote scope'}}:null;
      window.__insertions=[];window.__actions=[];window.__calls=0;
      window.addEventListener(INBOX_DRAFT_INSERT_EVENT,event=>{window.__insertions.push(event.detail);event.preventDefault();});
      const quickItems=[{id:'calendar',label:'Calendar',href:'/team/calendar'},{id:'inbox',label:'Inbox',href:'/team/inbox'},{id:'contacts',label:'Contacts',href:'/team/contacts'}];
      const groups=[{id:'marketing',label:'Marketing',items:[{id:'seo',label:'SEO',href:'/team/seo'}]},{id:'administration',label:'Administration',items:[{id:'policy',label:'Policy Center',href:'/team/policy'}]}];
      createRoot(document.getElementById('root')).render(params.has('bookingOnly')?<main className='p-4'><StaffBookingForm employeeId={actor} contactId='${contactId}' properties={params.has('newAddress')?[]:${JSON.stringify([property, { ...property, id: "property-2", addressLine2: "Building 4, Unit 211" }])}} handoff={handoff} mobile /></main>:<TeamAppShell activeId='inbox' title='Inbox' quickItems={quickItems} groups={groups} utilityItems={[{id:'settings',label:'Settings',href:'/team/settings'}]} access={{hasCrew:true,hasOffice:true,hasOwner:false}} user={{name:'Office User',email:'office@example.test'}} classicHref='/team/inbox?layout=classic'>
        <div className='flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white p-3'>
          <InboxCustomerWorkspaceClient canCreateQuote={!readOnly} canBook={!readOnly} canEditContact={!readOnly} canEditAddress={!readOnly} canReschedule={!readOnly} compactActions={compact} primaryActions={compact?<form onSubmit={e=>{e.preventDefault();window.__calls++;}}><button type='submit'>Call</button></form>:null} employeeId={actor} contactId='${contactId}' threadId='${threadId}' activeChannel='sms' services={[{id:'furniture',label:'Furniture',allowCustomPrice:true}]} zones={[{id:'zone-1',name:'Local'}]} teamMembers={[{id:'${employeeId}',name:'Office User'}]} details={<details><summary>Notes and reminders</summary><p>Extra details stay in the drawer.</p></details>} />
          <div data-conversation-scroll className='min-h-0 flex-1 overflow-y-auto'>{Array.from({length:50},(_,i)=><p key={i} className='py-2'>Customer message {i+1}</p>)}</div>
          <textarea aria-label='Reply' className='shrink-0 border p-2' defaultValue='Keep this unsent reply'/>
        </div>
      </TeamAppShell>);`,
      resolveDir: `${repo}/apps/site`,
      loader: "tsx",
    },
    absWorkingDir: `${repo}/apps/site`,
    tsconfig: `${repo}/apps/site/tsconfig.json`,
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    logLevel: "error",
    plugins: [
      {
        name: "local-only-boundaries",
        setup(builder: any) {
          const modules = new Map<string, string>();
          builder.onResolve(
            { filter: /^next\/(navigation|image|link)$/ },
            (args: any) => ({ path: args.path, namespace: "local" }),
          );
          builder.onLoad({ filter: /.*/, namespace: "local" }, (args: any) => ({
            loader: "jsx",
            resolveDir: `${repo}/apps/site`,
            contents:
              args.path === "next/navigation"
                ? `const router={push(href){window.__navigation=href},refresh(){},replace(){}};export const useRouter=()=>router;export const useSearchParams=()=>new URLSearchParams(location.search);`
                : args.path === "next/link"
                  ? `import React from 'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}`
                  : `import React from 'react';export default function Image(props){return <img {...props}/>}`,
          }));
          builder.onResolve(
            { filter: /(?:^|\/)(?:staff-booking-)?actions$/ },
            (args: any) => {
              const source = readFileSync(args.importer, "utf8");
              const match = [
                ...source.matchAll(
                  /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/gu,
                ),
              ].find((entry) => entry[2] === args.path);
              assert.ok(match, `Action import boundary ${args.importer}`);
              const names = match[1]
                .split(",")
                .map((value) => value.trim())
                .filter((value) => value && !value.startsWith("type "));
              const key = `${args.importer}:${args.path}`;
              modules.set(
                key,
                names
                  .map(
                    (name) =>
                      `export const ${name}=async form=>{window.__actions.push({name:'${name}',fields:Object.fromEntries(form)});return '${name}'==='bookStaffAppointment' && window.__bookingResults?.length ? window.__bookingResults.shift() : ${name === "bookStaffAppointment" ? JSON.stringify({ ok: true, appointmentId: "appointment-1", startAt: "2026-12-12T15:00:00Z" }) : JSON.stringify({ ok: true, draftText: "Prepared local confirmation." })}};`,
                  )
                  .join("\n"),
              );
              return { path: key, namespace: "actions" };
            },
          );
          builder.onLoad(
            { filter: /.*/, namespace: "actions" },
            (args: any) => ({ contents: modules.get(args.path), loader: "js" }),
          );
        },
      },
    ],
  });
  const server = createServer((request, response) => {
    if (request.url === "/client.js") {
      response.setHeader("Content-Type", "text/javascript");
      response.end(bundle.outputFiles[0].contents);
    } else if (request.url === "/style.css") {
      response.setHeader("Content-Type", "text/css");
      response.end(css);
    } else {
      response.setHeader("Content-Type", "text/html");
      response.end(
        '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/client.js"></script></body></html>',
      );
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test(
  "Inbox shell and customer drawers remain compact, lazy, accessible and recipient-scoped",
  { timeout: 90_000 },
  async (t) => {
    const app = await harness();
    const browser = await chromium.launch();
    try {
      await t.test(
        "viewport fits phones and desktops; account tools and optional navigation are collapsed",
        async () => {
          for (const width of [320, 390, 1024, 1440]) {
            const page = await browser.newPage({
              viewport: { width, height: 900 },
            });
            let reads = 0;
            await page.route(
              "**/api/team/contacts/workspace?**",
              async (route) => {
                reads++;
                await route.fulfill({ json: fixture });
              },
            );
            await page.goto(app.url);
            await expect(
              page.getByRole("button", {
                name: "Customer details",
                exact: true,
              }),
            ).toBeVisible();
            await expect(
              page.getByRole("textbox", { name: "Reply", exact: true }),
            ).toBeVisible();
            assert.equal(
              reads,
              1,
              "Upcoming appointment loads independently of messages",
            );
            assert.ok(
              await page.evaluate(
                () =>
                  document.documentElement.scrollHeight <= innerHeight + 1 &&
                  document.documentElement.scrollWidth <= innerWidth + 1,
              ),
              "Page fits the viewport",
            );
            const scroller = page.locator("[data-conversation-scroll]");
            assert.ok(
              await scroller.evaluate(
                (el) => el.scrollHeight > el.clientHeight,
              ),
            );
            await expect(
              page.getByText("Crew Access", { exact: true }),
            ).not.toBeVisible();
            const account = page.getByLabel("Account and settings", {
              exact: true,
            });
            await account.focus();
            await page.keyboard.press("Enter");
            await expect(
              page.getByRole("button", { name: "Settings", exact: true }),
            ).toBeVisible();
            await expect(
              page.getByRole("button", { name: "Classic layout", exact: true }),
            ).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(account).toBeFocused();
            await expect(
              page.getByRole("button", { name: "Classic layout", exact: true }),
            ).not.toBeVisible();
            if (width >= 1024) {
              await expect(
                page.getByRole("button", { name: "Marketing", exact: true }),
              ).toHaveAttribute("aria-expanded", "false");
              await expect(
                page.getByRole("button", { name: "SEO", exact: true }),
              ).not.toBeVisible();
            }
            await page.close();
          }
        },
      );
      await t.test(
        "details loads on demand, sections stay closed, reschedule is attached to an actual appointment",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 1440, height: 900 },
          });
          let reads = 0;
          await page.route(
            "**/api/team/contacts/workspace?**",
            async (route) => {
              reads++;
              await route.fulfill({ json: fixture });
            },
          );
          await page.goto(app.url);
          const trigger = page.getByRole("button", {
            name: "Customer details",
            exact: true,
          });
          await trigger.click();
          await expect(
            page.getByRole("heading", {
              name: "Customer details",
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            page
              .locator("dialog summary")
              .filter({ hasText: "Contact information" }),
          ).toBeVisible();
          assert.equal(reads, 1);
          assert.equal(await page.locator("dialog details[open]").count(), 0);
          await expect(
            page
              .locator("dialog")
              .getByRole("button", { name: "Reschedule", exact: true }),
          ).not.toBeVisible();
          await page
            .locator("dialog summary")
            .filter({ hasText: /^Appointments/ })
            .click();
          await page
            .locator("dialog")
            .getByRole("button", { name: "Reschedule", exact: true })
            .click();
          await expect(
            page.getByRole("heading", {
              name: "Reschedule appointment",
              exact: true,
            }),
          ).toBeVisible();
          await expect(
            page.locator('select[name="appointmentId"] option'),
          ).toContainText("123 Local Lane, Building 4, Unit 210");
          assert.equal(
            reads,
            1,
            "Opening another workflow reuses the loaded customer",
          );
          await page.keyboard.press("Escape");
          await expect(trigger).toBeFocused();
          await expect(
            page.getByRole("textbox", { name: "Reply", exact: true }),
          ).toHaveValue("Keep this unsent reply");
          await page.close();
        },
      );
      await t.test(
        "booking choices distinguish units at the same street address",
        async () => {
          const page = await browser.newPage();
          await page.route("**/api/team/contacts/workspace?**", (route) =>
            route.fulfill({
              json: {
                ...fixture,
                properties: [
                  property,
                  {
                    ...property,
                    id: "property-2",
                    addressLine2: "Building 4, Unit 211",
                  },
                ],
              },
            }),
          );
          await page.goto(app.url);
          await page
            .getByRole("button", { name: "Book job", exact: true })
            .click();
          const properties = page.locator('select[name="propertyId"]');
          await expect(
            properties.locator('option[value="property-1"]'),
          ).toHaveText(
            "123 Local Lane, Building 4, Unit 210, Atlanta, GA 30301",
          );
          await expect(
            properties.locator('option[value="property-2"]'),
          ).toHaveText(
            "123 Local Lane, Building 4, Unit 211, Atlanta, GA 30301",
          );
          await properties.selectOption("property-2");
          await expect(properties).toHaveValue("property-2");
          await expect(
            page.locator('select[name="soldByMemberId"]'),
          ).toHaveCount(0);
          await expect(
            page.locator('select[name="assignedAssociateMemberId"]'),
          ).toHaveCount(0);
          await expect(
            page.getByRole("dialog", { name: "Book job" }),
          ).toBeVisible();
          await page.locator('input[name="startAt"]').fill("2026-12-12T10:00");
          await page
            .getByRole("button", { name: "Range", exact: true })
            .click();
          await page.locator('input[name="priceRangeMin"]').fill("300");
          await page.locator('input[name="priceRangeMax"]').fill("500");
          await page
            .locator('textarea[name="notes"]')
            .fill("Keep gate code 1234");
          await page.getByRole("button", { name: "Close Book job" }).click();
          await page
            .getByRole("button", { name: "Book job", exact: true })
            .click();
          await expect(page.locator('textarea[name="notes"]')).toHaveValue(
            "Keep gate code 1234",
          );
          await page
            .getByRole("button", {
              name: "Book and send confirmation",
              exact: true,
            })
            .click();
          await expect(page.getByText(/Booked for/)).toBeVisible();
          assert.equal(
            (await page.evaluate(() => (window as any).__insertions)).length,
            0,
            "Booking must not insert a second confirmation reply",
          );
          const booking = (
            await page.evaluate(() => (window as any).__actions)
          )[0];
          assert.equal(booking.name, "bookStaffAppointment");
          assert.equal(booking.fields.propertyId, "property-2");
          assert.equal(booking.fields.notes, "Keep gate code 1234");
          assert.ok(booking.fields.requestKey);

          await page.close();
        },
      );
      await t.test(
        "booking drafts survive reload, stay employee-scoped and safely replay an uncertain save",
        async () => {
          const page = await browser.newPage();
          await page.route("**/api/team/contacts/workspace?**", (route) =>
            route.fulfill({ json: fixture }),
          );
          await page.goto(app.url);
          await page
            .getByRole("button", { name: "Book job", exact: true })
            .click();
          await page.locator('input[name="startAt"]').fill("2027-01-12T10:00");
          await page
            .getByRole("button", { name: "Range", exact: true })
            .click();
          await page.locator('input[name="priceRangeMin"]').fill("300");
          await page.locator('input[name="priceRangeMax"]').fill("500");
          await page
            .locator('textarea[name="notes"]')
            .fill("Preserved booking notes");
          await page.reload();
          await page
            .getByRole("button", { name: "Book job", exact: true })
            .click();
          await expect(page.locator('textarea[name="notes"]')).toHaveValue(
            "Preserved booking notes",
          );
          await page.goto(app.url + "?otherEmployee");
          await page
            .getByRole("button", { name: "Book job", exact: true })
            .click();
          await expect(page.locator('textarea[name="notes"]')).toHaveValue("");
          await page.goto(app.url);
          await page
            .getByRole("button", { name: "Book job", exact: true })
            .click();
          await page.evaluate(() => {
            (window as any).__bookingResults = [
              { ok: false, uncertain: true, error: "Connection lost" },
            ];
          });
          await page
            .getByRole("button", {
              name: "Book and send confirmation",
              exact: true,
            })
            .click();
          await expect(
            page.getByRole("button", { name: "Check this booking again" }),
          ).toBeVisible();
          await expect(page.locator('textarea[name="notes"]')).toBeDisabled();
          const first = (
            await page.evaluate(() => (window as any).__actions)
          )[0];
          await page.reload();
          await page
            .getByRole("button", { name: "Book job", exact: true })
            .click();
          await expect(page.locator('textarea[name="notes"]')).toBeDisabled();
          await page
            .getByRole("button", { name: "Check this booking again" })
            .click();
          await expect(page.getByText(/Booked for/)).toBeVisible();
          const replay = (
            await page.evaluate(() => (window as any).__actions)
          )[0];
          assert.deepEqual(replay, first);
          assert.equal(
            (await page.evaluate(() => (window as any).__insertions)).length,
            0,
          );
          await expect(
            page.getByRole("textbox", { name: "Reply", exact: true }),
          ).toHaveValue("Keep this unsent reply");
          await page.close();
        },
      );
      await t.test(
        "mobile staff can book consecutive jobs for the same client without re-entering the address",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 390, height: 844 },
          });
          await page.route("**/api/team/contacts/workspace?**", (route) =>
            route.fulfill({ json: fixture }),
          );
          await page.goto(app.url + "?bookingOnly");
          await page
            .locator('select[name="propertyId"]')
            .selectOption("property-2");
          await page
            .locator('select[name="serviceType"]')
            .selectOption("moving");
          await page.locator('input[name="startAt"]').fill("2026-12-12T10:00");
          await page
            .getByRole("button", { name: "Exact", exact: true })
            .click();
          await page.locator('input[name="quotedTotal"]').fill("450");
          await page
            .locator('textarea[name="notes"]')
            .fill("First job scope only");
          const confirmation =
            "Stonegate: You're booked for Sat, Dec 12, 2026, 10:00 AM–10:30 AM Eastern. Reply here if you need changes.";
          await expect(page.locator("[data-confirmation-preview]")).toHaveText(
            confirmation,
          );
          await page.evaluate(() => {
            (window as any).__bookingResults = [
              {
                ok: true,
                appointmentId: "job-1",
                startAt: "2026-12-12T15:00:00Z",
                confirmationStatus: "needs_attention",
                warning: "First job overlaps another appointment.",
              },
              {
                ok: true,
                appointmentId: "job-2",
                startAt: "2026-12-13T16:00:00Z",
                confirmationStatus: "queued",
              },
            ];
          });
          await page
            .getByRole("button", { name: "Book and add another", exact: true })
            .click();
          await expect(
            page.getByText("Previous job booked. Add another for this client."),
          ).toBeVisible();
          await expect(
            page.getByText(/Confirmation needs attention/),
          ).toBeVisible();
          await expect(
            page.getByText("First job overlaps another appointment."),
          ).toBeVisible();
          await expect(
            page.getByRole("link", { name: "View previous job" }),
          ).toHaveAttribute("href", /jobId=job-1/);
          await expect(page.locator('input[name="startAt"]')).toBeFocused();
          await expect(page.locator('input[name="startAt"]')).toHaveValue("");
          await expect(page.locator('select[name="propertyId"]')).toHaveValue(
            "property-2",
          );
          await expect(page.locator('select[name="serviceType"]')).toHaveValue(
            "moving",
          );
          await expect(page.locator('textarea[name="notes"]')).toHaveValue("");
          await expect(
            page.locator('input[name="priceInputMode"]'),
          ).toHaveValue("pending");
          await expect(
            page.getByRole("button", {
              name: "Book and add another",
              exact: true,
            }),
          ).toBeDisabled();
          await page.locator('input[name="startAt"]').fill("2026-12-13T11:00");
          await page.locator('textarea[name="notes"]').fill("Second job scope");
          await page
            .getByRole("button", {
              name: "Book and send confirmation",
              exact: true,
            })
            .click();
          await expect(
            page.getByRole("link", { name: "View job", exact: true }),
          ).toHaveAttribute("href", /jobId=job-2/);
          const actions = await page.evaluate(() => (window as any).__actions);
          assert.equal(actions.length, 2);
          assert.notEqual(
            actions[0].fields.requestKey,
            actions[1].fields.requestKey,
          );
          assert.equal(actions[0].fields.confirmationPreview, confirmation);
          for (const action of actions) {
            assert.equal(action.fields.contactId, contactId);
            assert.equal(action.fields.propertyId, "property-2");
          }
          assert.equal(actions[1].fields.startAt, "2026-12-13T11:00");
          assert.equal(actions[1].fields.notes, "Second job scope");
          assert.equal(actions[1].fields.quotedTotal, undefined);
          await page
            .getByRole("button", { name: "Book another job for this client" })
            .click();
          await expect(page.locator('select[name="propertyId"]')).toHaveValue(
            "property-2",
          );
          await expect(page.locator('input[name="startAt"]')).toHaveValue("");
          await expect(page.locator('input[name="startAt"]')).toBeFocused();
          assert.equal(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            true,
          );
          await page.close();
        },
      );
      await t.test(
        "add-another retries recover the same booking across reload and retain a newly entered address",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 320, height: 844 },
          });
          await page.route("**/api/team/contacts/workspace?**", (route) =>
            route.fulfill({ json: fixture }),
          );
          await page.goto(app.url + "?bookingOnly&newAddress");
          for (const [name, value] of Object.entries({
            addressLine1: "987 New Street",
            addressLine2: "Unit 20",
            city: "Atlanta",
            state: "GA",
            postalCode: "30301",
            startAt: "2026-12-12T10:00",
          })) {
            await page.locator(`input[name="${name}"]`).fill(value);
          }
          await page
            .locator('select[name="confirmationMode"]')
            .selectOption("none");
          await page.evaluate(() => {
            (window as any).__bookingResults = [
              { ok: false, uncertain: true, error: "Connection interrupted" },
            ];
          });
          await page
            .getByRole("button", { name: "Book and add another", exact: true })
            .click();
          await expect(page.locator('input[name="startAt"]')).toBeDisabled();
          await expect(
            page.getByRole("button", {
              name: "Book and add another",
              exact: true,
            }),
          ).toHaveCount(0);
          const first = (
            await page.evaluate(() => (window as any).__actions)
          )[0];
          await page.reload();
          await page
            .getByRole("button", { name: "Check this booking again" })
            .click();
          await expect(
            page.getByText("Previous job booked. Add another for this client."),
          ).toBeVisible();
          const replay = (
            await page.evaluate(() => (window as any).__actions)
          )[0];
          assert.deepEqual(replay, first);
          await expect(page.locator('input[name="startAt"]')).toHaveValue("");
          await expect(page.locator('input[name="addressLine1"]')).toHaveValue(
            "987 New Street",
          );
          await expect(page.locator('input[name="addressLine2"]')).toHaveValue(
            "Unit 20",
          );
          await expect(
            page.locator('select[name="confirmationMode"]'),
          ).toHaveValue("none");
          await page.reload();
          await expect(page.locator('input[name="addressLine1"]')).toHaveValue(
            "987 New Street",
          );
          await page.locator('input[name="startAt"]').fill("2026-12-14T10:00");
          await page.evaluate(() => {
            (window as any).__bookingResults = [
              { ok: false, error: "Choose another time." },
            ];
          });
          await page
            .getByRole("button", { name: "Book and add another", exact: true })
            .click();
          await expect(page.getByRole("alert")).toHaveText(
            "Choose another time.",
          );
          await expect(
            page.getByText("Previous job booked. Add another for this client."),
          ).toBeVisible();
          await expect(page.locator('input[name="startAt"]')).toHaveValue(
            "2026-12-14T10:00",
          );
          await expect(page.locator('input[name="startAt"]')).toBeEnabled();
          assert.equal(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            true,
          );
          await page.close();
        },
      );
      await t.test(
        "a second job after a quote booking starts independently and stays independent after channel changes and reload",
        async () => {
          const page = await browser.newPage();
          await page.route("**/api/team/contacts/workspace?**", (route) =>
            route.fulfill({
              json: {
                ...fixture,
                contact: {
                  ...fixture.contact,
                  email: "fictional@example.invalid",
                },
              },
            }),
          );
          await page.goto(app.url + "?bookingOnly&quote");
          await expect(
            page.locator('select[name="propertyId"]'),
          ).toBeDisabled();
          await page.locator('input[name="startAt"]').fill("2026-12-12T10:00");
          await page
            .getByRole("button", {
              name: "Book and send confirmation",
              exact: true,
            })
            .click();
          const first = (
            await page.evaluate(() => (window as any).__actions)
          )[0];
          assert.equal(first.fields.instantQuoteId, "quote-1");
          assert.equal(first.fields.sourceType, "website");
          await page
            .getByRole("button", { name: "Book another job for this client" })
            .click();
          await expect(page.locator('select[name="propertyId"]')).toBeEnabled();
          await expect(
            page.locator('input[name="instantQuoteId"]'),
          ).toHaveCount(0);
          await expect(page.locator('textarea[name="notes"]')).toHaveValue("");
          await expect(page.locator('input[name="sourceType"]')).toHaveValue(
            "team_member",
          );
          await page
            .locator('select[name="confirmationChannel"]')
            .selectOption("email");
          await page
            .locator('select[name="propertyId"]')
            .selectOption("property-2");
          await page.reload();
          await expect(
            page.locator('input[name="instantQuoteId"]'),
          ).toHaveCount(0);
          await expect(page.locator('select[name="propertyId"]')).toHaveValue(
            "property-2",
          );
          await expect(
            page.locator('select[name="confirmationChannel"]'),
          ).toHaveValue("email");
          await page.locator('input[name="startAt"]').fill("2026-12-15T09:00");
          await page
            .getByRole("button", {
              name: "Book and send confirmation",
              exact: true,
            })
            .click();
          await expect(page.getByText(/Booked for/)).toBeVisible();
          const second = (
            await page.evaluate(() => (window as any).__actions)
          )[0];
          assert.equal(second.fields.instantQuoteId, undefined);
          assert.equal(second.fields.sourceType, "team_member");
          assert.equal(second.fields.propertyId, "property-2");
          assert.equal(second.fields.confirmationChannel, "email");
          assert.notEqual(first.fields.requestKey, second.fields.requestKey);
          await page.close();
        },
      );
      await t.test(
        "optional detail failure stays local and retries without affecting the reply",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 390, height: 900 },
          });
          let reads = 0;
          await page.route(
            "**/api/team/contacts/workspace?**",
            async (route) => {
              reads++;
              await route.fulfill(
                reads === 1
                  ? {
                      status: 503,
                      json: {
                        ok: false,
                        message: "Customer details are unavailable.",
                      },
                    }
                  : { json: { ...fixture, upcomingAppointments: [] } },
              );
            },
          );
          await page.goto(app.url);
          await page
            .getByRole("button", { name: "Customer details", exact: true })
            .click();
          await expect(
            page.getByRole("button", { name: "Retry details" }),
          ).toBeVisible();
          await page.getByRole("button", { name: "Retry details" }).click();
          await expect(
            page
              .locator("dialog summary")
              .filter({ hasText: "Contact information" }),
          ).toBeVisible();
          await expect(
            page.locator("dialog summary").filter({ hasText: /^Appointments/ }),
          ).toHaveCount(0);
          await page
            .getByRole("button", {
              name: "Close Customer details",
              exact: true,
            })
            .click();
          await expect(
            page.getByRole("textbox", { name: "Reply", exact: true }),
          ).toHaveValue("Keep this unsent reply");
          await page.close();
        },
      );
      await t.test(
        "quote form preserves its existing validation and inserts a scoped draft after success",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 1440, height: 900 },
          });
          await page.route("**/api/team/contacts/workspace?**", async (route) =>
            route.fulfill({ json: fixture }),
          );
          await page.goto(app.url);
          await page
            .getByRole("button", { name: "Customer details", exact: true })
            .click();
          await page
            .getByRole("button", { name: "Create quote", exact: true })
            .click();
          const submit = page.getByRole("button", {
            name: "Create quote and draft reply",
            exact: true,
          });
          await expect(submit).toBeDisabled();
          await page.getByRole("checkbox").check();
          await page.getByPlaceholder("Total price").fill("325");
          await page
            .getByLabel("Scope shown to customer")
            .fill("Remove the listed furniture.");
          await submit.click();
          await expect(
            page.getByRole("heading", { name: "Create quote", exact: true }),
          ).toHaveCount(0);
          const inserted = await page.evaluate(
            () => (window as any).__insertions,
          );
          assert.equal(inserted.length, 1);
          assert.deepEqual(inserted[0], {
            employeeId,
            contactId,
            threadId,
            channel: "sms",
            body: "Prepared local confirmation.",
          });
          const actions = await page.evaluate(() => (window as any).__actions);
          assert.equal(actions.length, 1);
          assert.equal(actions[0].name, "createInboxQuoteAction");
          assert.equal(actions[0].fields.contactId, contactId);
          await expect(
            page.getByRole("textbox", { name: "Reply", exact: true }),
          ).toHaveValue("Keep this unsent reply");
          await page.close();
        },
      );
      await t.test(
        "name editing refreshes cached contact details without leaving the drawer",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 1440, height: 900 },
          });
          let current = fixture;
          await page.route("**/api/team/contacts/workspace?**", async (route) =>
            route.fulfill({ json: current }),
          );
          await page.route("**/api/team/contacts/name", async (route) => {
            const input = route.request().postDataJSON();
            assert.equal(input.contactId, contactId);
            current = {
              ...fixture,
              contact: {
                ...fixture.contact,
                name: `${input.firstName} ${input.lastName}`,
                firstName: input.firstName,
                lastName: input.lastName,
              },
            };
            await route.fulfill({ json: { ok: true } });
          });
          await page.goto(app.url);
          await page
            .getByRole("button", { name: "Customer details", exact: true })
            .click();
          await page
            .locator("dialog summary")
            .filter({ hasText: "Contact information" })
            .click();
          await page
            .getByRole("button", { name: "Edit name", exact: true })
            .click();
          await page.getByLabel("First", { exact: true }).fill("Taylor");
          await page.getByRole("button", { name: "Save", exact: true }).click();
          await expect(
            page.getByText("Taylor Customer", { exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("heading", {
              name: "Customer details",
              exact: true,
            }),
          ).toBeVisible();
          await page.close();
        },
      );
      await t.test(
        "read-only customer details have no write controls",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 1440, height: 900 },
          });
          await page.route("**/api/team/contacts/workspace?**", (route) =>
            route.fulfill({ json: fixture }),
          );
          await page.goto(app.url + "?readonly");
          await expect(
            page.getByRole("button", { name: "Create quote", exact: true }),
          ).toHaveCount(0);
          await expect(
            page.getByRole("button", { name: "Book job", exact: true }),
          ).toHaveCount(0);
          await page
            .getByRole("button", { name: "Customer details", exact: true })
            .click();
          for (const summary of await page.locator("dialog summary").all())
            await summary.click();
          for (const name of [
            "Edit name",
            "Edit contact",
            "Add address",
            "Reschedule",
            "Add note",
          ]) {
            await expect(
              page.getByRole("button", { name, exact: true }),
            ).toHaveCount(0);
          }
          await page.close();
        },
      );
      await t.test(
        "primary actions stay visible on short screens and preserve native submission",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 320, height: 568 },
          });
          await page.route("**/api/team/contacts/workspace?**", (route) =>
            route.fulfill({ json: fixture }),
          );
          await page.goto(app.url + "?compact");
          await expect(
            page.getByRole("button", { name: "Call", exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("button", { name: "Book job", exact: true }),
          ).toBeVisible();
          await expect(
            page.getByRole("button", { name: "More actions", exact: true }),
          ).toHaveCount(0);
          await page.getByRole("button", { name: "Call", exact: true }).click();
          assert.equal(await page.evaluate(() => (window as any).__calls), 1);
          await page
            .getByRole("button", { name: "Customer details", exact: true })
            .click();
          const trigger = page.getByRole("button", {
            name: "Create quote",
            exact: true,
          });
          await trigger.click();
          await expect(
            page.getByRole("dialog", { name: "Create quote", exact: true }),
          ).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(
            page.getByRole("button", { name: "Customer details", exact: true }),
          ).toBeFocused();
          await page.close();
        },
      );
      await t.test(
        "saved expanded navigation preference wins over the new default",
        async () => {
          const page = await browser.newPage({
            viewport: { width: 1440, height: 900 },
          });
          await page.addInitScript(() =>
            localStorage.setItem("team.sidebar.groups.collapsed.v1", "[]"),
          );
          await page.goto(app.url);
          await expect(
            page.getByRole("button", { name: "Marketing", exact: true }),
          ).toHaveAttribute("aria-expanded", "true");
          await expect(
            page.getByRole("button", { name: "SEO", exact: true }),
          ).toBeVisible();
          await page.close();
        },
      );
    } finally {
      await browser.close();
      await app.close();
    }
  },
);
