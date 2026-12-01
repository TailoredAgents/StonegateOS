import { test, expect } from "../test";
import type { Locator, Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  createE2EMobileAppointment,
  createE2EDraftPayoutRun,
  ensureE2ECommissionPrincipals,
  getE2EAppointmentCompletion,
  getE2EDraftPayoutReport,
  getLatestE2ESeedSummary,
} from "../support/db";
import {
  appointmentCardSurfaceClassName,
  appointmentCardTimeClassName,
} from "../../../apps/site/src/app/mobile/mobile-appointment-card-styles";
import { isMobileSquarePaymentsEnabled } from "../../../apps/site/src/app/mobile/lib/square-payment-feature";

type PaymentSummary = {
  status:
    | "unknown"
    | "unpaid"
    | "partial"
    | "paid"
    | "refunded"
    | "needs_review";
  jobTotalCents: number | null;
  paidTowardJobCents: number;
  tipCents: number;
  refundedCents: number;
  balanceCents: number | null;
  activeAttemptId: string | null;
  latestReceiptUrl: string | null;
};

const unpaidPaymentSummary: PaymentSummary = {
  status: "unpaid",
  jobTotalCents: 32500,
  paidTowardJobCents: 0,
  tipCents: 0,
  refundedCents: 0,
  balanceCents: 32500,
  activeAttemptId: null,
  latestReceiptUrl: null,
};

const browserDecodablePng = readFileSync("apps/site/public/favicon-32.png");

function bookingCard(page: Page, appointmentId: string): Locator {
  return page.locator(`article[data-appointment-id="${appointmentId}"]`);
}

function openedJob(page: Page, appointmentId: string): Locator {
  return page.locator(`dialog[open][data-appointment-id="${appointmentId}"]`);
}

// The dialog is portaled alongside the schedule, so the article remains in the
// DOM while its job is open. Resolve exactly one surface as the user navigates.
function jobSurface(page: Page, appointmentId: string): Locator {
  const dialog = `dialog[open][data-appointment-id="${appointmentId}"]`;
  return page.locator(
    `${dialog}, body:not(:has(${dialog})) article[data-appointment-id="${appointmentId}"]`,
  );
}

async function closeBooking(page: Page, appointmentId: string): Promise<void> {
  await openedJob(page, appointmentId)
    .getByRole("button", { name: "Back to jobs" })
    .click();
  await expect(openedJob(page, appointmentId)).toHaveCount(0);
  await expect
    .poll(() => new URL(page.url()).searchParams.get("jobId"))
    .toBe(null);
}

async function openCompletionReview(
  page: Page,
  appointmentId: string,
): Promise<void> {
  const dialog = openedJob(page, appointmentId);
  await dialog
    .locator("footer")
    .getByRole("button", { name: "Review and finish", exact: true })
    .click();
  await expect(dialog.locator("[data-mobile-completion]")).toHaveAttribute(
    "open",
    "",
  );
}

async function editCompletionTotal(
  page: Page,
  appointmentId: string,
): Promise<Locator> {
  const form = openedJob(page, appointmentId).locator(
    "[data-mobile-completion-form]",
  );
  const field = form.locator('input[name="finalTotal"]');
  if ((await field.getAttribute("type")) === "hidden") {
    await form
      .getByRole("button", { name: "Change total", exact: true })
      .click();
  }
  return field;
}

async function editCompletionCrew(
  page: Page,
  appointmentId: string,
): Promise<void> {
  const form = openedJob(page, appointmentId).locator(
    "[data-mobile-completion-form]",
  );
  const change = form.getByRole("button", { name: "Change crew", exact: true });
  if (await change.isVisible()) await change.click();
}

async function submitCompletion(
  page: Page,
  appointmentId: string,
  correction = false,
): Promise<void> {
  const form = openedJob(page, appointmentId).locator(
    "[data-mobile-completion-form]",
  );
  await form
    .getByRole("button", {
      name: correction ? "Save completed job" : "Finish job",
      exact: true,
    })
    .click();
  await expect(
    form.getByRole("status").filter({ hasText: "Job completed" }),
  ).toBeVisible({ timeout: 30_000 });
}

test("keeps legacy quote and canceled appointment surface colors distinct", () => {
  expect(appointmentCardSurfaceClassName("quote")).toContain(
    "border-sky-300/30 bg-sky-300/10",
  );
  expect(appointmentCardSurfaceClassName("canceled")).toContain(
    "border-rose-300/30 bg-rose-300/10",
  );
  expect(appointmentCardTimeClassName("quote")).toBe("text-sky-100");
  expect(appointmentCardTimeClassName("canceled")).toBe("text-rose-100");
});

function easternDayKey(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  if (!year || !month || !day) {
    throw new Error("Unable to format the seeded appointment day.");
  }
  return `${year}-${month}-${day}`;
}

async function seededAppointment(options?: {
  quotedScopeText?: string;
  finalTotalCents?: number | null;
}): Promise<{
  appointmentId: string;
  startAt: Date;
}> {
  const seed = await getLatestE2ESeedSummary();
  if (!seed) throw new Error("The E2E seed did not create a contact.");
  return createE2EMobileAppointment({
    contactId: seed.contactId,
    propertyId: seed.propertyId,
    quotedScopeText: options?.quotedScopeText,
    finalTotalCents: options?.finalTotalCents,
  });
}

async function mockPayments(
  page: Page,
  appointmentId: string,
  getSummary: () => PaymentSummary,
): Promise<void> {
  await page.route(
    `**/api/mobile/appointments/${appointmentId}/payments`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          paymentSummary: getSummary(),
          payments: [],
          attempts: [],
        }),
      });
    },
  );
}

async function openSeededPayment(
  page: Page,
  appointmentId: string,
  startAt: Date,
): Promise<void> {
  await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
  const card = jobSurface(page, appointmentId);
  const cardToggle = bookingCard(page, appointmentId).getByRole("button", {
    name: /E2E Contact/u,
  });
  await expect(card).toBeVisible();
  await cardToggle.click();
  await expect(cardToggle).toHaveAttribute("aria-expanded", "true");
  await card.getByText("Payment", { exact: true }).click();
}

async function expectMinimumTapHeight(
  locator: Locator,
  minimumHeight = 44,
): Promise<void> {
  const box = await locator.boundingBox();
  expect(box, "expected a visible tap target").not.toBeNull();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(minimumHeight);
}

async function expectNoEtaControls(card: Locator): Promise<void> {
  await expect(card.getByText(/^ETA$/u)).toHaveCount(0);
  for (const oldEtaControl of [
    "Heading",
    "On site",
    "Need dump",
    "Dump done",
    "Finished",
  ]) {
    await expect(
      card.getByRole("button", {
        name: oldEtaControl,
        exact: true,
      }),
    ).toHaveCount(0);
  }
}

test.describe("Mobile appointment quoted work and payments", () => {
  test.beforeEach(async ({ page }) => {
    page.on("dialog", async (dialog) => {
      if (
        dialog.type() === "confirm" &&
        dialog.message() === "Complete this job before its scheduled time?"
      )
        await dialog.accept();
      else await dialog.dismiss();
    });
  });
  test.use({
    storageState: "tests/e2e/storage/mobile-owner.json",
    // This describe exercises the foreground PWA runtime. WebKit can route a
    // request through a controlling worker even when its fetch handler falls
    // through, which bypasses Playwright's page-level endpoint mocks.
    serviceWorkers: "block",
  });

  test("keeps My Day and Calendar appointment cards compact and actionable", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const quotedScopeText =
      "Remove the full sectional sofa, matching ottoman, two boxed lamps, and every loose item shown along the back wall of the garage; leave the labeled donation bin in place.";
    const { appointmentId, startAt } = await seededAppointment({
      quotedScopeText,
    });
    const appointmentDay = easternDayKey(startAt);

    for (const screen of ["myday", "calendar"] as const) {
      await page.goto(`/mobile?screen=${screen}&date=${appointmentDay}`);

      const card = jobSurface(page, appointmentId);
      await expect(card).toBeVisible({ timeout: 30_000 });

      const toggle = bookingCard(page, appointmentId).getByRole("button", {
        name: /E2E Contact/u,
      });
      const directions = card.getByRole("link", {
        name: /^Open directions to /u,
      });

      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(card.getByText("Confirmed", { exact: true })).toHaveClass(
        /bg-emerald-300\/10/u,
      );
      await expect(card.getByText("Job", { exact: true })).toBeVisible();
      await expect(card).toHaveClass(/border-emerald-300\/30/u);
      await expect(card).toHaveClass(/bg-emerald-300\/10/u);
      const collapsedScope = card.getByText(quotedScopeText, {
        exact: true,
      });
      await expect(collapsedScope).toBeVisible();
      await expect(collapsedScope).toHaveClass(/line-clamp-2/u);
      await expect(card.getByText("Photos", { exact: true })).toHaveCount(0);
      await expect(card.getByText("Payment", { exact: true })).toHaveCount(0);

      await expect(directions).toBeVisible();
      await expect(directions).toHaveAttribute(
        "href",
        /^https:\/\/www\.google\.com\/maps\/dir\//u,
      );
      await expectMinimumTapHeight(toggle);
      await expectMinimumTapHeight(directions);

      await expect(
        card.getByRole("button", { name: "Map", exact: true }),
      ).toHaveCount(0);
      await expect(
        card.getByRole("link", { name: "Map", exact: true }),
      ).toHaveCount(0);
      await expectNoEtaControls(card);

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(openedJob(page, appointmentId)).toBeVisible();
      await expect(
        card.getByRole("region", { name: "Work details" }),
      ).toContainText(quotedScopeText);
      await expect(
        card.getByText(quotedScopeText, { exact: true }),
      ).not.toHaveClass(/line-clamp/u);
      expect(new URL(page.url()).searchParams.get("jobId")).toBe(appointmentId);
      await expect(card.getByText("Photos", { exact: true })).toBeVisible();
      await expect(card.getByText("Payment", { exact: true })).toBeVisible();
      await expectNoEtaControls(card);
      const finish = card
        .locator("footer")
        .getByRole("button", { name: "Review and finish", exact: true });
      await expect(finish).toBeEnabled();
      await expectMinimumTapHeight(finish);
      await closeBooking(page, appointmentId);
      await expect(toggle).toBeFocused();
      expect(new URL(page.url()).searchParams.get("date")).toBe(appointmentDay);
    }
  });

  for (const [screen, screenOffsetCents] of [
    ["myday", 0],
    ["calendar", 1_000],
  ] as const) {
    test(`saves an above-quote total into the ${screen} job and draft payout`, async ({
      page,
      isMobile,
      browserName,
    }) => {
      test.skip(
        !isMobile,
        "This workflow is covered by the mobile browser projects.",
      );

      await ensureE2ECommissionPrincipals();
      const { appointmentId, startAt } = await seededAppointment({
        finalTotalCents: 32_500,
        quotedScopeText: "Remove the sofa. Leave the donation bin in place.",
      });
      await page.route(
        `**/api/mobile/appointments/${appointmentId}/media`,
        (route) =>
          route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Gallery temporarily unavailable" }),
          }),
      );
      const payoutRunId = await createE2EDraftPayoutRun();
      const finalTotalCents =
        47_500 + screenOffsetCents + (browserName === "webkit" ? 100 : 0);
      const appointmentDay = easternDayKey(startAt);
      await page.goto(
        `/mobile?screen=${screen}&date=${encodeURIComponent(appointmentDay)}`,
      );

      const card = jobSurface(page, appointmentId);
      const cardToggle = bookingCard(page, appointmentId).getByRole("button", {
        name: /E2E Contact/u,
      });
      await expect(card).toBeVisible({ timeout: 30_000 });
      await cardToggle.click();
      // A failed optional gallery must not change existing completion eligibility.
      const galleryFailure = page.waitForResponse(
        (response) =>
          response
            .url()
            .endsWith(`/api/mobile/appointments/${appointmentId}/media`) &&
          response.status() === 503,
      );
      await card.getByText("Photos", { exact: true }).click();
      await galleryFailure;
      await openCompletionReview(page, appointmentId);

      const finalTotal = await editCompletionTotal(page, appointmentId);
      await expect(finalTotal).toHaveValue("325.00");
      await finalTotal.fill((finalTotalCents / 100).toFixed(2));
      await editCompletionCrew(page, appointmentId);
      await card.locator('input[name="crewMemberId"]').first().check();
      await expect(
        card.locator('input[name="sendReviewRequest"]'),
      ).not.toBeChecked();
      await submitCompletion(page, appointmentId);
      await expect(card.locator('input[name="finalTotal"]')).toHaveValue(
        (finalTotalCents / 100).toFixed(2),
      );
      await expect
        .poll(async () => getE2EAppointmentCompletion(appointmentId), {
          timeout: 20_000,
        })
        .toMatchObject({
          status: "completed",
          finalTotalCents,
        });
      const completion = await getE2EAppointmentCompletion(appointmentId);
      expect(completion?.commissionBaseCents.length).toBeGreaterThan(0);
      expect(
        completion?.commissionBaseCents.every(
          (baseCents) => baseCents === finalTotalCents,
        ),
      ).toBe(true);

      const expectedReportAmount = `$${(finalTotalCents / 100).toFixed(2)}`;
      await expect
        .poll(
          async () => {
            const report = await getE2EDraftPayoutReport(
              payoutRunId,
              appointmentId,
            );
            return {
              status: report?.status ?? null,
              generated: report?.reportGeneratedAt instanceof Date,
              includesAppointment: report?.includesAppointment ?? false,
              hasCommission: (report?.appointmentCommissionCents ?? 0) > 0,
              containsRevisedTotal:
                report?.reportHtml?.includes(expectedReportAmount) ?? false,
            };
          },
          { timeout: 20_000 },
        )
        .toEqual({
          status: "draft",
          generated: true,
          includesAppointment: true,
          hasCommission: true,
          containsRevisedTotal: true,
        });
    });
  }

  test("lets an owner correct a completed job and refreshes its draft payout", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    await ensureE2ECommissionPrincipals();
    const { appointmentId, startAt } = await seededAppointment({
      finalTotalCents: 32_500,
    });
    const payoutRunId = await createE2EDraftPayoutRun();
    const appointmentDay = easternDayKey(startAt);
    const mobileUrl = `/mobile?screen=calendar&date=${encodeURIComponent(appointmentDay)}`;

    await page.goto(mobileUrl);
    const card = jobSurface(page, appointmentId);
    await card.getByRole("button", { name: /E2E Contact/u }).click();
    await openCompletionReview(page, appointmentId);
    await (await editCompletionTotal(page, appointmentId)).fill("475.00");
    await editCompletionCrew(page, appointmentId);
    await card.locator('input[name="crewMemberId"]').first().check();
    await submitCompletion(page, appointmentId);

    // Use the correction action after the completed job has refreshed. This
    // restores saved values without racing a forced reload against that refresh.
    await expect(
      openedJob(page, appointmentId).locator(
        "[data-mobile-completion] > summary",
      ),
    ).toHaveText("Correct completed job");
    await card
      .getByRole("button", { name: "Edit completed job", exact: true })
      .click();
    await expect(card.locator('input[name="finalTotal"]')).toHaveValue(
      "475.00",
    );
    await (await editCompletionTotal(page, appointmentId)).fill("1050.00");
    await editCompletionCrew(page, appointmentId);
    await card.locator('input[name="crewMemberId"]').first().check();
    await submitCompletion(page, appointmentId, true);

    await expect
      .poll(async () => getE2EAppointmentCompletion(appointmentId), {
        timeout: 20_000,
      })
      .toMatchObject({
        status: "completed",
        finalTotalCents: 105_000,
      });
    const completion = await getE2EAppointmentCompletion(appointmentId);
    expect(completion?.commissionBaseCents.length).toBeGreaterThan(0);
    expect(
      completion?.commissionBaseCents.every(
        (baseCents) => baseCents === 105_000,
      ),
    ).toBe(true);
    await expect
      .poll(
        async () => {
          const report = await getE2EDraftPayoutReport(
            payoutRunId,
            appointmentId,
          );
          return {
            status: report?.status ?? null,
            generated: report?.reportGeneratedAt instanceof Date,
            containsRevisedTotal:
              report?.reportHtml?.includes("$1,050.00") ?? false,
          };
        },
        { timeout: 20_000 },
      )
      .toEqual({
        status: "draft",
        generated: true,
        containsRevisedTotal: true,
      });
  });

  test("blocks new photos and explains queued scope failures when the summary is missing", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media`,
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            quotedScopeText: null,
            mediaSummary: {
              readyCount: 0,
              pendingCount: 0,
              coverMediaId: null,
              needsScope: false,
            },
            items: [],
            legacyAttachments: [],
          }),
        });
      },
    );
    let uploadIntentRequests = 0;
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media/upload-intents`,
      async (route) => {
        uploadIntentRequests += 1;
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ error: "quoted_scope_required" }),
        });
      },
    );

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
    const card = jobSurface(page, appointmentId);
    await card.getByRole("button", { name: /E2E Contact/u }).click();
    await card.getByText("Photos", { exact: true }).click();

    await expect(
      card.getByText("No photos yet.", { exact: true }),
    ).toBeVisible();

    const input = page
      .locator("label", { hasText: "Choose photos" })
      .locator('input[type="file"]');
    await input.setInputFiles({
      name: "scope-required.png",
      mimeType: "image/png",
      buffer: browserDecodablePng,
    });
    await expect(
      page.getByText("Add the work details before adding photos.", {
        exact: true,
      }),
    ).toBeVisible();
    expect(uploadIntentRequests).toBe(0);

    const employeeId = await page.evaluate(async () => {
      const response = await fetch("/api/mobile/me", { cache: "no-store" });
      const payload = (await response.json()) as {
        teamMember?: { id?: string };
      };
      return payload.teamMember?.id ?? null;
    });
    if (!employeeId) throw new Error("Mobile employee was not available.");
    await page.evaluate(
      ({ queuedAppointmentId, queuedEmployeeId }) => {
        window.dispatchEvent(
          new CustomEvent("stonegate:media-sync-issue", {
            detail: {
              appointmentId: queuedAppointmentId,
              employeeId: queuedEmployeeId,
              clientId: "55555555-5555-4555-8555-555555555555",
              code: "quoted_scope_required",
              mode: "terminal",
            },
          }),
        );
      },
      {
        queuedAppointmentId: appointmentId,
        queuedEmployeeId: employeeId,
      },
    );
    await expect(
      page.getByText(
        "Add and save the work details. These photos are saved on this phone and will upload afterward.",
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("keeps a just-saved scope when an older gallery response finishes late", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    let mediaRequests = 0;
    let staleRequestStarted = false;
    let releaseStaleRequest: (() => void) | null = null;
    const staleRequestGate = new Promise<void>((resolve) => {
      releaseStaleRequest = resolve;
    });
    const emptyMediaResponse = {
      quotedScopeText: null,
      mediaSummary: {
        readyCount: 0,
        pendingCount: 0,
        coverMediaId: null,
        needsScope: true,
      },
      items: [],
      legacyAttachments: [],
    };
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media`,
      async (route) => {
        mediaRequests += 1;
        staleRequestStarted = true;
        await staleRequestGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(emptyMediaResponse),
        });
      },
    );
    let savedScope = "";
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/quoted-scope`,
      async (route) => {
        const body = route.request().postDataJSON() as {
          quotedScopeText?: string;
        };
        savedScope = body.quotedScopeText ?? "";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true, quotedScopeText: savedScope }),
        });
      },
    );

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
    await page.evaluate((expectedAppointmentId) => {
      const summaryEvents: Array<{
        hasScope: boolean;
        needsScope: boolean | null;
        scope: string | null;
      }> = [];
      window.addEventListener(
        "stonegate:mobile-appointment-summary",
        (event) => {
          const detail = (
            event as CustomEvent<{
              appointmentId?: string;
              mediaSummary?: { needsScope?: boolean };
              quotedScopeText?: string | null;
            }>
          ).detail;
          if (
            detail?.appointmentId !== expectedAppointmentId ||
            !detail.mediaSummary
          ) {
            return;
          }
          const hasScope = Object.prototype.hasOwnProperty.call(
            detail,
            "quotedScopeText",
          );
          summaryEvents.push({
            hasScope,
            needsScope:
              typeof detail.mediaSummary.needsScope === "boolean"
                ? detail.mediaSummary.needsScope
                : null,
            scope: hasScope ? (detail.quotedScopeText ?? null) : null,
          });
        },
      );
      (
        window as Window & {
          __scopeSummaryEvents?: () => Array<{
            hasScope: boolean;
            needsScope: boolean | null;
            scope: string | null;
          }>;
        }
      ).__scopeSummaryEvents = () => [...summaryEvents];
    }, appointmentId);
    const card = jobSurface(page, appointmentId);
    await card.getByRole("button", { name: /E2E Contact/u }).click();
    await card.getByText("Photos", { exact: true }).click();
    await expect.poll(() => mediaRequests).toBeGreaterThan(0);
    await expect.poll(() => staleRequestStarted).toBe(true);
    await page.getByRole("button", { name: "More photo options" }).click();

    const nextScope = "Remove the blue chair shown in the customer photo.";
    const scope = page.locator(
      'textarea[placeholder^="Describe the agreed work"]',
    );
    await scope.fill(nextScope);
    await page.getByRole("button", { name: "Save work details" }).click();
    await expect.poll(() => savedScope).toBe(nextScope);
    await expect(
      page.getByText("Work details saved. Any waiting photos will upload now."),
    ).toBeVisible();
    const scopeSummaryEvents = () =>
      page.evaluate(
        () =>
          (
            window as Window & {
              __scopeSummaryEvents?: () => Array<{
                hasScope: boolean;
                needsScope: boolean | null;
                scope: string | null;
              }>;
            }
          ).__scopeSummaryEvents?.() ?? [],
      );
    const eventCountAfterSave = (await scopeSummaryEvents()).length;

    releaseStaleRequest?.();
    await expect
      .poll(async () => (await scopeSummaryEvents()).length)
      .toBeGreaterThan(eventCountAfterSave);
    expect(
      (await scopeSummaryEvents())
        .filter((event) => event.hasScope)
        .map((event) => event.scope),
    ).toEqual([nextScope]);
    expect((await scopeSummaryEvents()).at(-1)?.needsScope).toBe(false);
    await expect(scope).toHaveValue(nextScope);
  });

  test("recovers a legacy Blob queue row when one reader never settles", async ({
    page,
    isMobile,
    browserName,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );
    test.skip(
      browserName !== "chromium",
      "Persisted legacy Blob fixtures are reliable in Chromium; WebKit is the production failure being modeled.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    const clientId = "33333333-3333-4333-8333-333333333333";
    const mediaId = "44444444-4444-4444-8444-444444444444";
    const expectedChecksum = createHash("sha256")
      .update(browserDecodablePng)
      .digest("hex");
    const meResponse = await page.request.get("/api/mobile/me");
    expect(meResponse.ok()).toBe(true);
    const mePayload = (await meResponse.json()) as {
      teamMember?: { id?: string };
    };
    const employeeId = mePayload.teamMember?.id;
    if (!employeeId) throw new Error("Mobile employee was not available.");

    // Seed the exact version-2 database shape on an inert same-origin page.
    // The mobile app then performs the real version-2 to version-3 open.
    await page.goto("/api/healthz");
    await page.evaluate(
      async ({
        appointmentId: queuedAppointmentId,
        clientId: queuedClientId,
        employeeId: queuedEmployeeId,
        imageBytes,
      }) => {
        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.deleteDatabase("stonegate-mobile");
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
          request.onblocked = () =>
            reject(new Error("The legacy database delete was blocked."));
        });
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("stonegate-mobile", 2);
          request.onupgradeneeded = () => {
            const nextDatabase = request.result;
            const snapshots = nextDatabase.createObjectStore(
              "appointment-snapshots",
              { keyPath: "key" },
            );
            snapshots.createIndex("employeeId", "employeeId", {
              unique: false,
            });
            snapshots.createIndex("expiresAt", "expiresAt", {
              unique: false,
            });
            const media = nextDatabase.createObjectStore("appointment-media", {
              keyPath: "key",
            });
            media.createIndex("employeeId", "employeeId", { unique: false });
            media.createIndex("appointmentId", "appointmentId", {
              unique: false,
            });
            const queue = nextDatabase.createObjectStore("media-upload-queue", {
              keyPath: "clientId",
            });
            queue.createIndex("employeeId", "employeeId", { unique: false });
            queue.createIndex("appointmentId", "appointmentId", {
              unique: false,
            });
            nextDatabase.createObjectStore("app-metadata", {
              keyPath: "key",
            });
          };
          request.onerror = () =>
            reject(
              request.error ?? new Error("Unable to create the version-2 DB."),
            );
          request.onsuccess = () => resolve(request.result);
        });
        const imageArray = new Uint8Array(imageBytes);
        const checksumSha256 = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", imageArray)),
          (byte) => byte.toString(16).padStart(2, "0"),
        ).join("");
        const transaction = database.transaction(
          "media-upload-queue",
          "readwrite",
        );
        const completion = new Promise<void>((resolve, reject) => {
          transaction.oncomplete = () => resolve();
          transaction.onerror = () =>
            reject(
              transaction.error ??
                new Error("The version-2 queue transaction failed."),
            );
          transaction.onabort = () =>
            reject(
              transaction.error ??
                new Error("The version-2 queue transaction was aborted."),
            );
        });
        transaction.objectStore("media-upload-queue").put({
          clientId: queuedClientId,
          employeeId: queuedEmployeeId,
          appointmentId: queuedAppointmentId,
          filename: "legacy.png",
          contentType: "image/png",
          byteCount: imageArray.byteLength,
          checksumSha256,
          caption: null,
          quotedScopeText: "Remove the photographed item.",
          blob: new Blob([imageArray], { type: "image/png" }),
          capturedOffline: true,
          status: "queued",
          error: null,
          attempts: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        await completion;
        database.close();
      },
      {
        appointmentId,
        clientId,
        employeeId,
        imageBytes: Array.from(browserDecodablePng),
      },
    );
    await page.addInitScript(
      ({ expectedByteCount }) => {
        const originalArrayBuffer = Blob.prototype.arrayBuffer;
        const originalFileReaderRead = FileReader.prototype.readAsArrayBuffer;
        let hangingArrayBufferCalls = 0;
        let successfulFileReaderLoads = 0;
        Blob.prototype.arrayBuffer = function () {
          if (this.type === "image/png" && this.size === expectedByteCount) {
            hangingArrayBufferCalls += 1;
            return new Promise<ArrayBuffer>(() => undefined);
          }
          return originalArrayBuffer.call(this);
        };
        FileReader.prototype.readAsArrayBuffer = function (blob: Blob) {
          if (blob.type === "image/png" && blob.size === expectedByteCount) {
            this.addEventListener(
              "load",
              () => {
                successfulFileReaderLoads += 1;
              },
              { once: true },
            );
          }
          return originalFileReaderRead.call(this, blob);
        };
        (
          window as Window & {
            __legacyReaderCounts?: () => {
              arrayBuffer: number;
              fileReader: number;
            };
          }
        ).__legacyReaderCounts = () => ({
          arrayBuffer: hangingArrayBufferCalls,
          fileReader: successfulFileReaderLoads,
        });
      },
      { expectedByteCount: browserDecodablePng.byteLength },
    );

    let releaseObjectUpload: (() => void) | null = null;
    const objectUploadGate = new Promise<void>((resolve) => {
      releaseObjectUpload = resolve;
    });
    let objectUploadByteCount = 0;
    let objectUploadChecksum = "";
    let objectUploadObserved = false;
    let completedUploads = 0;
    let requestedChecksum = "";

    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media/upload-intents`,
      async (route) => {
        const body = route.request().postDataJSON() as {
          files?: Array<{ checksumSha256?: string }>;
        };
        requestedChecksum = body.files?.[0]?.checksumSha256 ?? "";
        const origin = new URL(route.request().url()).origin;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            intents: [
              {
                mediaId,
                uploadUrl: `${origin}/__e2e/legacy-media-object`,
                headers: {},
                alreadyCompleted: false,
              },
            ],
          }),
        });
      },
    );
    await page.route("**/__e2e/legacy-media-object", async (route) => {
      objectUploadObserved = true;
      const body = route.request().postDataBuffer();
      objectUploadByteCount = body?.byteLength ?? 0;
      objectUploadChecksum = body
        ? createHash("sha256").update(body).digest("hex")
        : "";
      await objectUploadGate;
      await route.fulfill({ status: 200, body: "" });
    });
    await page.route(
      `**/api/mobile/appointment-media/${mediaId}/complete`,
      async (route) => {
        completedUploads += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            media: { id: mediaId, status: "ready" },
          }),
        });
      },
    );

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);

    await expect.poll(() => objectUploadObserved).toBe(true);
    expect(objectUploadByteCount).toBe(browserDecodablePng.byteLength);
    expect(requestedChecksum).toBe(expectedChecksum);
    expect(objectUploadChecksum).toBe(expectedChecksum);
    await expect
      .poll(async () => {
        const counts = await page.evaluate(
          () =>
            (
              window as Window & {
                __legacyReaderCounts?: () => {
                  arrayBuffer: number;
                  fileReader: number;
                };
              }
            ).__legacyReaderCounts?.() ?? {
              arrayBuffer: 0,
              fileReader: 0,
            },
        );
        return counts.arrayBuffer >= 1 && counts.fileReader >= 1;
      })
      .toBe(true);
    await expect
      .poll(() =>
        page.evaluate(
          (queuedClientId) =>
            new Promise<{
              databaseVersion: number;
              hasBytes: boolean;
              hasBlob: boolean;
              byteCount: number;
              storedChecksum: string | null;
              bytesChecksum: string | null;
            }>((resolve, reject) => {
              const request = indexedDB.open("stonegate-mobile", 4);
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                const database = request.result;
                const transaction = database.transaction(
                  "media-upload-queue",
                  "readonly",
                );
                const get = transaction
                  .objectStore("media-upload-queue")
                  .get(queuedClientId);
                get.onerror = () => reject(get.error);
                get.onsuccess = async () => {
                  const row = get.result as
                    | {
                        bytes?: ArrayBuffer;
                        blob?: Blob;
                        checksumSha256?: string;
                      }
                    | undefined;
                  const bytesChecksum =
                    row?.bytes instanceof ArrayBuffer
                      ? Array.from(
                          new Uint8Array(
                            await crypto.subtle.digest("SHA-256", row.bytes),
                          ),
                          (byte) => byte.toString(16).padStart(2, "0"),
                        ).join("")
                      : null;
                  database.close();
                  resolve({
                    databaseVersion: database.version,
                    hasBytes: row?.bytes instanceof ArrayBuffer,
                    hasBlob: Boolean(row && "blob" in row),
                    byteCount:
                      row?.bytes instanceof ArrayBuffer
                        ? row.bytes.byteLength
                        : 0,
                    storedChecksum: row?.checksumSha256 ?? null,
                    bytesChecksum,
                  });
                };
              };
            }),
          clientId,
        ),
      )
      .toEqual({
        databaseVersion: 4,
        hasBytes: true,
        hasBlob: false,
        byteCount: browserDecodablePng.byteLength,
        storedChecksum: expectedChecksum,
        bytesChecksum: expectedChecksum,
      });

    releaseObjectUpload?.();
    await expect.poll(() => completedUploads).toBe(1);
    await expect
      .poll(() =>
        page.evaluate(
          (queuedClientId) =>
            new Promise<boolean>((resolve, reject) => {
              const request = indexedDB.open("stonegate-mobile", 4);
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                const database = request.result;
                const transaction = database.transaction(
                  "media-upload-queue",
                  "readonly",
                );
                const get = transaction
                  .objectStore("media-upload-queue")
                  .get(queuedClientId);
                get.onerror = () => reject(get.error);
                get.onsuccess = () => {
                  database.close();
                  resolve(get.result === undefined);
                };
              };
            }),
          clientId,
        ),
      )
      .toBe(true);
  });

  test("deletes a verified earlier upload while a later upload is still stalled", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    const firstClientId = "66666666-6666-4666-8666-666666666666";
    const secondClientId = "77777777-7777-4777-8777-777777777777";
    const mediaIds = new Map([
      [firstClientId, "88888888-8888-4888-8888-888888888888"],
      [secondClientId, "99999999-9999-4999-8999-999999999999"],
    ]);
    const expectedChecksum = createHash("sha256")
      .update(browserDecodablePng)
      .digest("hex");
    const meResponse = await page.request.get("/api/mobile/me");
    expect(meResponse.ok()).toBe(true);
    const mePayload = (await meResponse.json()) as {
      teamMember?: { id?: string };
    };
    const employeeId = mePayload.teamMember?.id;
    if (!employeeId) throw new Error("Mobile employee was not available.");

    let releaseSecondUpload: (() => void) | null = null;
    const secondUploadGate = new Promise<void>((resolve) => {
      releaseSecondUpload = resolve;
    });
    let secondUploadObserved = false;
    const completedMediaIds = new Set<string>();

    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media/upload-intents`,
      async (route) => {
        const body = route.request().postDataJSON() as {
          files?: Array<{
            clientId?: string;
            checksumSha256?: string;
          }>;
        };
        const clientId = body.files?.[0]?.clientId ?? "";
        const mediaId = mediaIds.get(clientId);
        if (!mediaId || body.files?.[0]?.checksumSha256 !== expectedChecksum) {
          await route.fulfill({
            status: 400,
            contentType: "application/json",
            body: JSON.stringify({ error: "unexpected_upload_intent" }),
          });
          return;
        }
        const origin = new URL(route.request().url()).origin;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            intents: [
              {
                mediaId,
                uploadUrl: `${origin}/__e2e/ordered-media-object/${clientId}`,
                headers: {},
                alreadyCompleted: false,
              },
            ],
          }),
        });
      },
    );
    await page.route("**/__e2e/ordered-media-object/*", async (route) => {
      const clientId = new URL(route.request().url()).pathname
        .split("/")
        .at(-1);
      const body = route.request().postDataBuffer();
      if (
        !clientId ||
        !mediaIds.has(clientId) ||
        !body ||
        createHash("sha256").update(body).digest("hex") !== expectedChecksum
      ) {
        await route.fulfill({ status: 400, body: "unexpected object upload" });
        return;
      }
      if (clientId === secondClientId) {
        secondUploadObserved = true;
        await secondUploadGate;
      }
      await route.fulfill({ status: 200, body: "" });
    });
    await page.route(
      "**/api/mobile/appointment-media/*/complete",
      async (route) => {
        const mediaId = new URL(route.request().url()).pathname
          .split("/")
          .at(-2);
        if (!mediaId || !Array.from(mediaIds.values()).includes(mediaId)) {
          await route.fulfill({ status: 404, body: "unknown media" });
          return;
        }
        completedMediaIds.add(mediaId);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            media: { id: mediaId, status: "ready" },
          }),
        });
      },
    );

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
    await expect(jobSurface(page, appointmentId)).toBeVisible();
    await page.evaluate(
      async ({
        appointmentId: queuedAppointmentId,
        clientIds,
        employeeId: queuedEmployeeId,
        imageBytes,
      }) => {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("stonegate-mobile", 4);
          request.onupgradeneeded = () => {
            const upgradedDatabase = request.result;
            if (
              !upgradedDatabase.objectStoreNames.contains(
                "appointment-snapshots",
              )
            ) {
              const snapshots = upgradedDatabase.createObjectStore(
                "appointment-snapshots",
                { keyPath: "key" },
              );
              snapshots.createIndex("employeeId", "employeeId", {
                unique: false,
              });
              snapshots.createIndex("expiresAt", "expiresAt", {
                unique: false,
              });
            }
            if (
              !upgradedDatabase.objectStoreNames.contains("appointment-media")
            ) {
              const media = upgradedDatabase.createObjectStore(
                "appointment-media",
                { keyPath: "key" },
              );
              media.createIndex("employeeId", "employeeId", { unique: false });
              media.createIndex("appointmentId", "appointmentId", {
                unique: false,
              });
            }
            if (
              !upgradedDatabase.objectStoreNames.contains("media-upload-queue")
            ) {
              const queue = upgradedDatabase.createObjectStore(
                "media-upload-queue",
                { keyPath: "clientId" },
              );
              queue.createIndex("employeeId", "employeeId", { unique: false });
              queue.createIndex("appointmentId", "appointmentId", {
                unique: false,
              });
            }
            if (!upgradedDatabase.objectStoreNames.contains("app-metadata")) {
              upgradedDatabase.createObjectStore("app-metadata", {
                keyPath: "key",
              });
            }
          };
          request.onerror = () => reject(request.error);
          request.onsuccess = () => resolve(request.result);
        });
        const imageArray = new Uint8Array(imageBytes);
        const checksumSha256 = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", imageArray)),
          (byte) => byte.toString(16).padStart(2, "0"),
        ).join("");
        const transaction = database.transaction(
          "media-upload-queue",
          "readwrite",
        );
        const completion = new Promise<void>((resolve, reject) => {
          transaction.oncomplete = () => resolve();
          transaction.onerror = () =>
            reject(
              transaction.error ??
                new Error("The ordered queue transaction failed."),
            );
          transaction.onabort = () =>
            reject(
              transaction.error ??
                new Error("The ordered queue transaction was aborted."),
            );
        });
        const store = transaction.objectStore("media-upload-queue");
        const now = Date.now();
        clientIds.forEach((clientId, index) => {
          store.put({
            clientId,
            employeeId: queuedEmployeeId,
            appointmentId: queuedAppointmentId,
            filename: `ordered-${index + 1}.png`,
            contentType: "image/png",
            byteCount: imageArray.byteLength,
            checksumSha256,
            caption: null,
            quotedScopeText: "Remove both photographed items.",
            bytes: imageArray.buffer.slice(
              imageArray.byteOffset,
              imageArray.byteOffset + imageArray.byteLength,
            ),
            capturedOffline: true,
            status: "queued",
            error: null,
            attempts: 0,
            createdAt: now + index,
            updatedAt: now + index,
          });
        });
        await completion;
        database.close();
        window.dispatchEvent(new Event("online"));
      },
      {
        appointmentId,
        clientIds: [firstClientId, secondClientId],
        employeeId,
        imageBytes: Array.from(browserDecodablePng),
      },
    );

    const queuedClientIds = () =>
      page.evaluate(
        () =>
          new Promise<string[]>((resolve, reject) => {
            const request = indexedDB.open("stonegate-mobile", 4);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const database = request.result;
              const transaction = database.transaction(
                "media-upload-queue",
                "readonly",
              );
              const getAll = transaction
                .objectStore("media-upload-queue")
                .getAll();
              getAll.onerror = () => reject(getAll.error);
              getAll.onsuccess = () => {
                database.close();
                resolve(
                  (getAll.result as Array<{ clientId?: string }>)
                    .map((row) => row.clientId)
                    .filter(
                      (clientId): clientId is string =>
                        typeof clientId === "string",
                    )
                    .sort(),
                );
              };
            };
          }),
      );

    try {
      await expect.poll(() => secondUploadObserved).toBe(true);
      await expect
        .poll(() => completedMediaIds.has(mediaIds.get(firstClientId) ?? ""))
        .toBe(true);
      expect(completedMediaIds.has(mediaIds.get(secondClientId) ?? "")).toBe(
        false,
      );
      await expect.poll(queuedClientIds).toEqual([secondClientId]);
    } finally {
      releaseSecondUpload?.();
    }

    await expect
      .poll(() => completedMediaIds.has(mediaIds.get(secondClientId) ?? ""))
      .toBe(true);
    await expect.poll(queuedClientIds).toEqual([]);
  });

  test("drains photos queued during an active sync even when online status is wrong", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => false,
      });
    });
    let reauthenticated = true;
    let pausedMeRequests = 0;
    await page.route("**/api/mobile/me", async (route) => {
      if (reauthenticated) {
        await route.continue();
        return;
      }
      pausedMeRequests += 1;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "session_expired" }),
      });
    });

    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media`,
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            quotedScopeText: "Remove both photographed items.",
            mediaSummary: {
              readyCount: 0,
              pendingCount: 0,
              coverMediaId: null,
              needsScope: false,
            },
            items: [],
            legacyAttachments: [],
          }),
        });
      },
    );

    const intentClientIds: string[] = [];
    const intentUploadModes: string[] = [];
    const mediaIds = new Map<string, string>();
    let delayedIntent = false;
    let returnedProcessingState = false;
    let returnedAuthPausedState = false;
    let authPausedClientId: string | null = null;
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media/upload-intents`,
      async (route) => {
        const body = route.request().postDataJSON() as {
          uploadMode?: string;
          files?: Array<{ clientId?: string }>;
        };
        const clientId = body.files?.[0]?.clientId;
        if (!clientId) {
          await route.fulfill({ status: 400, body: "missing client id" });
          return;
        }
        intentClientIds.push(clientId);
        intentUploadModes.push(body.uploadMode ?? "");
        let mediaId = mediaIds.get(clientId);
        if (!mediaId) {
          mediaId = `11111111-1111-4111-8111-${String(
            mediaIds.size + 1,
          ).padStart(12, "0")}`;
          mediaIds.set(clientId, mediaId);
        }
        const origin = new URL(route.request().url()).origin;
        if (
          clientId === "22222222-2222-4222-8222-222222222222" &&
          !returnedProcessingState
        ) {
          returnedProcessingState = true;
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              intents: [{ mediaId, status: "processing" }],
            }),
          });
          return;
        }
        if (body.uploadMode === "direct_mobile" && !returnedAuthPausedState) {
          returnedAuthPausedState = true;
          authPausedClientId = clientId;
          reauthenticated = false;
          await route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({ error: "session_expired" }),
          });
          return;
        }
        if (!delayedIntent) {
          delayedIntent = true;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            intents: [
              {
                mediaId,
                uploadUrl: `${origin}/__e2e/media-object/${mediaId}`,
                headers: {},
                alreadyCompleted: false,
              },
            ],
          }),
        });
      },
    );
    const uploadedObjectByteCounts = new Map<string, number>();
    await page.route("**/__e2e/media-object/*", async (route) => {
      const mediaId = new URL(route.request().url()).pathname.split("/").at(-1);
      const body = route.request().postDataBuffer();
      if (mediaId) uploadedObjectByteCounts.set(mediaId, body?.byteLength ?? 0);
      await route.fulfill({ status: 200, body: "" });
    });
    let completedUploads = 0;
    await page.route(
      "**/api/mobile/appointment-media/*/complete",
      async (route) => {
        completedUploads += 1;
        const mediaId = new URL(route.request().url()).pathname
          .split("/")
          .at(-2);
        if (!mediaId) {
          await route.fulfill({ status: 400, body: "missing media id" });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            media: { id: mediaId, status: "ready" },
          }),
        });
      },
    );

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
    const card = jobSurface(page, appointmentId);
    await card.getByRole("button", { name: /E2E Contact/u }).click();
    await card.getByText("Photos", { exact: true }).click();

    const input = page
      .locator("label", { hasText: "Choose photos" })
      .locator('input[type="file"]');
    const employeeId = await page.evaluate(async () => {
      const response = await fetch("/api/mobile/me", { cache: "no-store" });
      const payload = (await response.json()) as {
        teamMember?: { id?: string };
      };
      return payload.teamMember?.id ?? null;
    });
    if (!employeeId) throw new Error("Mobile employee was not available.");

    await page.evaluate(
      async ({
        appointmentId: queuedAppointmentId,
        employeeId: queuedEmployeeId,
        imageBytes,
      }) => {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("stonegate-mobile", 4);
          request.onerror = () =>
            reject(request.error ?? new Error("Unable to open the media DB."));
          request.onsuccess = () => resolve(request.result);
        });
        const transactionDone = (transaction: IDBTransaction) =>
          new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = () =>
              reject(
                transaction.error ??
                  new Error("The media DB transaction failed."),
              );
            transaction.onabort = () =>
              reject(
                transaction.error ??
                  new Error("The media DB transaction was aborted."),
              );
          });
        const imageArray = new Uint8Array(imageBytes);
        const digest = new Uint8Array(
          await crypto.subtle.digest("SHA-256", imageArray),
        );
        const checksumSha256 = Array.from(digest, (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        const now = Date.now();

        // Keep binary queue data in its own transaction so WebKit cannot
        // abort unrelated metadata writes when storage is under pressure.
        const metadataTransaction = database.transaction(
          "app-metadata",
          "readwrite",
        );
        const metadataDone = transactionDone(metadataTransaction);
        metadataTransaction.objectStore("app-metadata").put({
          key: "mediaSyncLease:callback-v1",
          version: 4,
          owner: "window:terminated-production-realm",
          employeeId: queuedEmployeeId,
          heartbeatAt: now,
          expiresAt: now + 10 * 60 * 1000,
        });
        await metadataDone;

        const queueTransaction = database.transaction(
          "media-upload-queue",
          "readwrite",
        );
        const queueDone = transactionDone(queueTransaction);
        queueTransaction.objectStore("media-upload-queue").put({
          clientId: "22222222-2222-4222-8222-222222222222",
          employeeId: queuedEmployeeId,
          appointmentId: queuedAppointmentId,
          filename: "interrupted.png",
          contentType: "image/png",
          byteCount: imageArray.byteLength,
          checksumSha256,
          caption: null,
          quotedScopeText: "Remove both photographed items.",
          bytes: imageArray.buffer.slice(
            imageArray.byteOffset,
            imageArray.byteOffset + imageArray.byteLength,
          ),
          capturedOffline: true,
          status: "uploading",
          error: null,
          attempts: 1,
          createdAt: now - 12 * 60 * 1000,
          updatedAt: now - 11 * 60 * 1000,
        });
        await queueDone;
        database.close();

        const originalPut = IDBObjectStore.prototype.put;
        const originalCursorUpdate = IDBCursorWithValue.prototype.update;
        const knownQueueClientIds = new Set([
          "22222222-2222-4222-8222-222222222222",
        ]);
        let mediaQueueRewriteAttempts = 0;
        IDBObjectStore.prototype.put = function (
          value: unknown,
          key?: IDBValidKey,
        ) {
          const row =
            typeof value === "object" && value !== null
              ? (value as { clientId?: unknown })
              : null;
          if (this.name === "media-upload-queue") {
            const clientId =
              typeof row?.clientId === "string" ? row.clientId : null;
            if (clientId && knownQueueClientIds.has(clientId)) {
              mediaQueueRewriteAttempts += 1;
              throw new DOMException(
                "Large binary row rewrites are unavailable.",
                "UnknownError",
              );
            }
            if (clientId) knownQueueClientIds.add(clientId);
          }
          return key === undefined
            ? originalPut.call(this, value)
            : originalPut.call(this, value, key);
        };
        IDBCursorWithValue.prototype.update = function (value: unknown) {
          const row =
            typeof value === "object" && value !== null
              ? (value as { clientId?: unknown })
              : null;
          const clientId =
            typeof row?.clientId === "string" ? row.clientId : null;
          if (clientId && knownQueueClientIds.has(clientId)) {
            mediaQueueRewriteAttempts += 1;
            throw new DOMException(
              "Large binary cursor rewrites are unavailable.",
              "UnknownError",
            );
          }
          if (clientId) knownQueueClientIds.add(clientId);
          return originalCursorUpdate.call(this, value);
        };
        (
          window as Window & {
            __mediaQueueRewriteAttempts?: () => number;
          }
        ).__mediaQueueRewriteAttempts = () => mediaQueueRewriteAttempts;
      },
      {
        appointmentId,
        employeeId,
        imageBytes: Array.from(browserDecodablePng),
      },
    );

    await page.evaluate(() => {
      let latestAuthPausedClientId: string | null = null;
      let authPausedEventCount = 0;
      window.addEventListener("stonegate:media-sync-issue", (event) => {
        const detail = (
          event as CustomEvent<{
            clientId?: string;
            mode?: string;
          }>
        ).detail;
        if (detail?.mode === "auth_paused" && detail.clientId) {
          latestAuthPausedClientId = detail.clientId;
          authPausedEventCount += 1;
        }
      });
      (
        window as Window & {
          __authPausedIssueState?: () => {
            clientId: string | null;
            count: number;
          };
          __resetAuthPausedIssueState?: () => void;
        }
      ).__authPausedIssueState = () => ({
        clientId: latestAuthPausedClientId,
        count: authPausedEventCount,
      });
      (
        window as Window & {
          __resetAuthPausedIssueState?: () => void;
        }
      ).__resetAuthPausedIssueState = () => {
        latestAuthPausedClientId = null;
        authPausedEventCount = 0;
      };
    });
    await input.setInputFiles([
      {
        name: "first.png",
        mimeType: "image/png",
        buffer: browserDecodablePng,
      },
      {
        name: "second.png",
        mimeType: "image/png",
        buffer: browserDecodablePng,
      },
    ]);

    await expect.poll(() => authPausedClientId).not.toBeNull();
    await expect.poll(() => input.inputValue()).toBe("");
    const authPausedIssueState = () =>
      page.evaluate(
        () =>
          (
            window as Window & {
              __authPausedIssueState?: () => {
                clientId: string | null;
                count: number;
              };
            }
          ).__authPausedIssueState?.() ?? { clientId: null, count: 0 },
      );
    await page.evaluate(() =>
      (
        window as Window & {
          __resetAuthPausedIssueState?: () => void;
        }
      ).__resetAuthPausedIssueState?.(),
    );
    expect(await authPausedIssueState()).toEqual({
      clientId: null,
      count: 0,
    });
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(() => pausedMeRequests).toBeGreaterThan(0);
    await expect
      .poll(async () => (await authPausedIssueState()).count)
      .toBeGreaterThan(0);
    const signInWarning = page.getByText(
      "Sign in again to resume uploading. The originals remain safe on this phone.",
      { exact: true },
    );
    await expect(signInWarning).toBeVisible();
    await expect
      .poll(async () => (await authPausedIssueState()).clientId)
      .not.toBeNull();
    const authWarningClientId = (await authPausedIssueState()).clientId;
    const queuedRowExists = (clientId: string) =>
      page.evaluate(
        (queuedClientId) =>
          new Promise<boolean>((resolve, reject) => {
            const request = indexedDB.open("stonegate-mobile", 4);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const database = request.result;
              const transaction = database.transaction(
                "media-upload-queue",
                "readonly",
              );
              const get = transaction
                .objectStore("media-upload-queue")
                .get(queuedClientId);
              get.onerror = () => reject(get.error);
              get.onsuccess = () => {
                database.close();
                resolve(get.result !== undefined);
              };
            };
          }),
        clientId,
      );
    if (!authWarningClientId) {
      throw new Error("The auth-paused warning did not identify a queue row.");
    }
    await expect.poll(() => queuedRowExists(authWarningClientId)).toBe(true);
    await page.evaluate(() =>
      window.dispatchEvent(new Event("stonegate:media-queue-change")),
    );
    await expect(signInWarning).toBeVisible();
    await expect.poll(() => queuedRowExists(authWarningClientId)).toBe(true);
    expect(
      intentClientIds.filter((clientId) => clientId === authPausedClientId),
    ).toHaveLength(1);
    reauthenticated = true;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));

    await expect.poll(() => intentClientIds.length).toBe(5);
    await expect.poll(() => completedUploads).toBe(3);
    expect(new Set(intentClientIds).size).toBe(3);
    expect(
      intentUploadModes.filter((mode) => mode === "direct_mobile"),
    ).toHaveLength(3);
    expect(
      intentUploadModes.filter((mode) => mode === "offline_queue"),
    ).toHaveLength(2);
    expect(uploadedObjectByteCounts.size).toBe(3);
    expect(
      Array.from(uploadedObjectByteCounts.values()).every(
        (byteCount) => byteCount > 0,
      ),
    ).toBe(true);
    expect(
      uploadedObjectByteCounts.get(
        mediaIds.get("22222222-2222-4222-8222-222222222222") ?? "",
      ),
    ).toBe(browserDecodablePng.byteLength);
    await expect.poll(() => input.inputValue()).toBe("");
    await expect
      .poll(() =>
        page.evaluate(
          ({ employeeStore, appointmentId: expectedAppointmentId }) =>
            new Promise<number>((resolve, reject) => {
              const request = indexedDB.open("stonegate-mobile", 4);
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                const database = request.result;
                const transaction = database.transaction(
                  employeeStore,
                  "readonly",
                );
                const getAll = transaction.objectStore(employeeStore).getAll();
                getAll.onerror = () => reject(getAll.error);
                getAll.onsuccess = () => {
                  const remaining = (
                    getAll.result as Array<{ appointmentId?: string }>
                  ).filter(
                    (row) => row.appointmentId === expectedAppointmentId,
                  ).length;
                  database.close();
                  resolve(remaining);
                };
              };
            }),
          {
            employeeStore: "media-upload-queue",
            appointmentId,
          },
        ),
      )
      .toBe(0);
    await expect(signInWarning).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (
            window as Window & {
              __mediaQueueRewriteAttempts?: () => number;
            }
          ).__mediaQueueRewriteAttempts?.() ?? -1,
      ),
    ).toBe(0);
  });

  test("keeps a queued photo when finalization is not verified ready", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media`,
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            quotedScopeText: "Remove the photographed item.",
            mediaSummary: {
              readyCount: 0,
              pendingCount: 0,
              coverMediaId: null,
              needsScope: false,
            },
            items: [],
            legacyAttachments: [],
          }),
        });
      },
    );

    const mediaId = "33333333-3333-4333-8333-333333333333";
    let completeRequests = 0;
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media/upload-intents`,
      async (route) => {
        const origin = new URL(route.request().url()).origin;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            intents: [
              {
                mediaId,
                uploadUrl: `${origin}/__e2e/unverified-media-object`,
                headers: {},
                alreadyCompleted: false,
              },
            ],
          }),
        });
      },
    );
    await page.route("**/__e2e/unverified-media-object", async (route) => {
      await route.fulfill({ status: 200, body: "" });
    });
    await page.route(
      `**/api/mobile/appointment-media/${mediaId}/complete`,
      async (route) => {
        completeRequests += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true }),
        });
      },
    );

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
    const card = jobSurface(page, appointmentId);
    await card.getByRole("button", { name: /E2E Contact/u }).click();
    await card.getByText("Photos", { exact: true }).click();
    const input = page
      .locator("label", { hasText: "Choose photos" })
      .locator('input[type="file"]');
    await input.setInputFiles({
      name: "unverified.png",
      mimeType: "image/png",
      buffer: browserDecodablePng,
    });

    await expect.poll(() => completeRequests).toBeGreaterThan(0);
    await expect.poll(() => input.inputValue()).toBe("");
    await expect
      .poll(() =>
        page.evaluate(
          (expectedAppointmentId) =>
            new Promise<number>((resolve, reject) => {
              const request = indexedDB.open("stonegate-mobile", 4);
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                const database = request.result;
                const transaction = database.transaction(
                  "media-upload-queue",
                  "readonly",
                );
                const getAll = transaction
                  .objectStore("media-upload-queue")
                  .getAll();
                getAll.onerror = () => reject(getAll.error);
                getAll.onsuccess = () => {
                  const remaining = (
                    getAll.result as Array<{ appointmentId?: string }>
                  ).filter(
                    (row) => row.appointmentId === expectedAppointmentId,
                  ).length;
                  database.close();
                  resolve(remaining);
                };
              };
            }),
          appointmentId,
        ),
      )
      .toBe(1);
  });

  test("shares the gallery and payment controls on mobile", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();

    await page.route(
      `**/api/mobile/appointments/${appointmentId}/media`,
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            quotedScopeText:
              "Remove the sectional and boxed garage items shown in the photos.",
            mediaSummary: {
              readyCount: 1,
              pendingCount: 0,
              coverMediaId: "11111111-1111-4111-8111-111111111111",
              needsScope: false,
            },
            items: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                status: "ready",
                caption: "Sectional in garage",
                sortOrder: 0,
                isCover: true,
                source: "twilio_mms",
                filename: "sectional.jpg",
                contentType: "image/jpeg",
                thumbnailUrl: `data:image/png;base64,${browserDecodablePng.toString("base64")}`,
                displayUrl: `data:image/png;base64,${browserDecodablePng.toString("base64")}`,
                originalUrl: null,
              },
            ],
            legacyAttachments: [],
          }),
        });
      },
    );

    await page.route(
      `**/api/mobile/appointments/${appointmentId}/payments`,
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            paymentSummary: {
              status: "unpaid",
              jobTotalCents: 32500,
              paidTowardJobCents: 0,
              tipCents: 0,
              refundedCents: 0,
              balanceCents: 32500,
              activeAttemptId: null,
              latestReceiptUrl: null,
            },
            payments: [],
            attempts: [],
          }),
        });
      },
    );

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);

    const card = jobSurface(page, appointmentId);
    const cardToggle = bookingCard(page, appointmentId).getByRole("button", {
      name: /E2E Contact/u,
    });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await cardToggle.click();
    await expect(cardToggle).toHaveAttribute("aria-expanded", "true");

    await card.getByText("Photos", { exact: true }).click();
    await expect(
      card.getByText(
        "Remove the sectional and boxed garage items shown in the photos.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "More photo options" }),
    ).toBeVisible();
    await expect(
      page.getByRole("img", { name: "Sectional in garage" }),
    ).toBeVisible();
    await expect(
      page.getByText("Customer MMS · Photo uploaded", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Take photo", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Choose photos", { exact: true }),
    ).toBeVisible();

    await card.getByText("Payment", { exact: true }).click();
    await expect(page.getByText("$325.00 remaining")).toBeVisible();
    const acceptPayment = page.getByRole("button", {
      name: "Accept payment · $325.00",
    });
    if (isMobileSquarePaymentsEnabled()) {
      await expect(acceptPayment).toBeEnabled();
    } else {
      await expect(acceptPayment).toHaveCount(0);
    }
    await page.getByText("Record cash or check", { exact: true }).click();
    const recordCash = page.getByRole("button", {
      name: "Record full cash balance",
    });
    await expect(recordCash).toBeEnabled();
    await expect(
      page.getByText(
        "Payment and job completion are separate. Mark the job complete only when the removal work is actually finished.",
      ),
    ).toBeVisible();

    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(
      page.getByText("Payments are disabled offline.", { exact: true }),
    ).toBeVisible();
    if (isMobileSquarePaymentsEnabled()) {
      await expect(acceptPayment).toBeDisabled();
    }
    await expect(recordCash).toBeDisabled();
    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
  });

  test("saves an edited final total without starting payment", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    let currentSummary = { ...unpaidPaymentSummary };
    await mockPayments(page, appointmentId, () => currentSummary);

    let savedPayload: Record<string, unknown> | null = null;
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/final-total`,
      async (route) => {
        savedPayload = route.request().postDataJSON() as Record<
          string,
          unknown
        >;
        currentSummary = {
          ...currentSummary,
          jobTotalCents: 47_500,
          balanceCents: 47_500,
        };
        const version = new Date().toISOString();
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            data: {
              appointmentId,
              finalTotalCents: 47_500,
              previousFinalTotalCents: 32_500,
              paidTowardJobCents: 0,
              paymentLocked: false,
              changed: true,
              version,
            },
            receipt: {
              operationId: randomUUID(),
              correlationId: randomUUID(),
              actorId: randomUUID(),
              committedAt: version,
              auditEventId: randomUUID(),
              entityType: "appointment",
              entityId: appointmentId,
              version,
            },
          }),
        });
      },
    );

    await openSeededPayment(page, appointmentId, startAt);
    await openedJob(page, appointmentId)
      .locator("[data-mobile-payment]")
      .getByText("Change total", { exact: true })
      .click();
    const finalTotal = page.locator('input[placeholder="350.00"]');
    await finalTotal.fill("475.00");

    const saveTotal = page.getByRole("button", {
      name: "Save final job total",
    });
    await expect(saveTotal).toBeEnabled();
    await saveTotal.click();

    await expect
      .poll(() => savedPayload)
      .toEqual({
        finalTotalCents: 47_500,
      });
    await expect(
      page.getByText("Final job total saved.", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("$475.00 remaining")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Save final job total" }),
    ).toHaveCount(0);
    await openCompletionReview(page, appointmentId);
    await expect(page.locator('input[name="finalTotal"]')).toHaveValue(
      "475.00",
    );
  });

  test("keeps total editing available while ledger collection is disabled", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment({
      finalTotalCents: 32_500,
    });
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/payments`,
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ledgerAvailable: false,
            paymentSummary: unpaidPaymentSummary,
            payments: [],
            refunds: [],
            attempts: [],
          }),
        });
      },
    );

    await openSeededPayment(page, appointmentId, startAt);
    await expect(
      page.getByText(
        "Payment collection is not enabled yet. You can still save the correct final job total for commissions and payouts.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      openedJob(page, appointmentId)
        .locator("[data-mobile-payment]")
        .getByText("Change total", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Accept payment/u }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Record cash or check", { exact: true }),
    ).toHaveCount(0);
  });

  test("keeps a typed final total when the initial payment load finishes late", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment({
      finalTotalCents: 32_500,
    });
    let markRequestStarted!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      markRequestStarted = resolve;
    });
    let releaseInitialLoad!: () => void;
    const initialLoadGate = new Promise<void>((resolve) => {
      releaseInitialLoad = resolve;
    });
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/payments`,
      async (route) => {
        markRequestStarted();
        await initialLoadGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            paymentSummary: unpaidPaymentSummary,
            payments: [],
            attempts: [],
          }),
        });
      },
    );

    await openSeededPayment(page, appointmentId, startAt);
    await requestStarted;
    await openedJob(page, appointmentId)
      .locator("[data-mobile-payment]")
      .getByText("Change total", { exact: true })
      .click();
    const finalTotal = page.locator('input[placeholder="350.00"]');
    await finalTotal.fill("475.00");

    releaseInitialLoad();
    await expect(
      page.getByText("No payments recorded.", { exact: true }),
    ).toBeVisible();
    await expect(finalTotal).toHaveValue("475.00");
    await expect(
      page.getByRole("button", { name: "Save final job total" }),
    ).toBeEnabled();
  });

  test("does not rebase a completion edit when a newer total arrives", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment({
      finalTotalCents: 32_500,
    });
    let markRequestStarted!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      markRequestStarted = resolve;
    });
    let releasePaymentLoad!: () => void;
    const paymentLoadGate = new Promise<void>((resolve) => {
      releasePaymentLoad = resolve;
    });
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/payments`,
      async (route) => {
        markRequestStarted();
        await paymentLoadGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            paymentSummary: {
              ...unpaidPaymentSummary,
              jobTotalCents: 47_500,
              balanceCents: 47_500,
            },
            payments: [],
            attempts: [],
          }),
        });
      },
    );

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
    const card = jobSurface(page, appointmentId);
    const cardToggle = bookingCard(page, appointmentId).getByRole("button", {
      name: /E2E Contact/u,
    });
    await expect(card).toBeVisible();
    await cardToggle.click();
    await openCompletionReview(page, appointmentId);
    const completionTotal = await editCompletionTotal(page, appointmentId);
    await completionTotal.fill("500.00");

    await card.getByText("Payment", { exact: true }).click();
    await requestStarted;
    releasePaymentLoad();

    await expect(
      card.getByText(
        "The final total changed elsewhere to $475.00 while you were editing.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(completionTotal).toHaveValue("500.00");
    await expect(
      card.locator('input[name="expectedFinalTotalCents"]'),
    ).toHaveValue("32500");

    await page.evaluate(
      ({ delayedAppointmentId, delayedSummary }) => {
        window.dispatchEvent(
          new CustomEvent("stonegate:mobile-appointment-summary", {
            detail: {
              appointmentId: delayedAppointmentId,
              paymentSummary: delayedSummary,
            },
          }),
        );
      },
      {
        delayedAppointmentId: appointmentId,
        delayedSummary: unpaidPaymentSummary,
      },
    );
    await expect(
      card.getByText(
        "The final total changed elsewhere to $475.00 while you were editing.",
        { exact: true },
      ),
    ).toBeVisible();

    await card.getByRole("button", { name: "Use latest amount" }).click();
    await expect(completionTotal).toHaveValue("475.00");
    await expect(
      card.locator('input[name="expectedFinalTotalCents"]'),
    ).toHaveValue("47500");
  });

  test("creates one mocked Square handoff without calling the provider", async ({
    page,
    browserName,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );
    test.skip(
      !isMobileSquarePaymentsEnabled(),
      "Square launch controls are paused. Set MOBILE_SQUARE_PAYMENTS_ENABLED=true for both the site and E2E runner to test the mocked handoff.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    await mockPayments(page, appointmentId, () => unpaidPaymentSummary);

    const providerRequests: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      if (
        url.startsWith("square-commerce-v1:") ||
        /(^|\.)squareup\.com$/u.test(new URL(url).hostname)
      ) {
        providerRequests.push(url);
      }
    });

    let attemptPayload: Record<string, unknown> | null = null;
    let attemptRequests = 0;
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/payment-attempts`,
      async (route) => {
        attemptRequests += 1;
        attemptPayload = route.request().postDataJSON() as Record<
          string,
          unknown
        >;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            attemptId: "22222222-2222-4222-8222-222222222222",
            launchUrl:
              "/mobile/square-setup?reason=app_missing&source=e2e-handoff",
          }),
        });
      },
    );

    await openSeededPayment(page, appointmentId, startAt);
    const acceptPayment = page.getByRole("button", {
      name: "Accept payment · $325.00",
    });
    await expect(acceptPayment).toBeEnabled();
    await acceptPayment.click();

    await expect(page).toHaveURL(/\/mobile\/square-setup\?reason=app_missing/u);
    await expect(
      page.getByRole("heading", { name: "Get Tap to Pay ready" }),
    ).toBeVisible();
    expect(attemptRequests).toBe(1);
    expect(attemptPayload).toMatchObject({
      platform: browserName === "webkit" ? "ios" : "android",
    });
    const clientRequestId = attemptPayload?.["clientRequestId"];
    expect(clientRequestId).toEqual(expect.any(String));
    if (typeof clientRequestId !== "string") {
      throw new Error("The mocked Square attempt did not receive a UUID.");
    }
    expect(clientRequestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
    );
    expect(attemptPayload).not.toHaveProperty("amount");
    expect(attemptPayload).not.toHaveProperty("amountCents");
    expect(providerRequests).toEqual([]);
  });

  test("locks an active attempt and suppresses a second tap while launching", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );
    test.skip(
      !isMobileSquarePaymentsEnabled(),
      "Square launch controls are paused. Set MOBILE_SQUARE_PAYMENTS_ENABLED=true for both the site and E2E runner to test the mocked resume.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    const activeSummary: PaymentSummary = {
      ...unpaidPaymentSummary,
      activeAttemptId: "33333333-3333-4333-8333-333333333333",
    };
    await mockPayments(page, appointmentId, () => activeSummary);

    let releaseAttempt!: () => void;
    const attemptGate = new Promise<void>((resolve) => {
      releaseAttempt = resolve;
    });
    let attemptRequests = 0;
    await page.route(
      `**/api/mobile/appointments/${appointmentId}/payment-attempts`,
      async (route) => {
        attemptRequests += 1;
        await attemptGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            attemptId: activeSummary.activeAttemptId,
            launchUrl:
              "/mobile/square-setup?reason=app_missing&source=e2e-resume",
          }),
        });
      },
    );

    await openSeededPayment(page, appointmentId, startAt);
    await openedJob(page, appointmentId)
      .locator("[data-mobile-payment]")
      .getByText("Change total", { exact: true })
      .click();
    const finalTotal = page.locator('input[placeholder="350.00"]');
    await expect(finalTotal).toBeDisabled();
    await expect(
      page.getByText(
        "The final total is locked while this Square attempt is active.",
        { exact: true },
      ),
    ).toBeVisible();

    const resumePayment = page.getByRole("button", {
      name: "Resume payment in Square",
    });
    await resumePayment.click();
    await expect.poll(() => attemptRequests).toBe(1);
    const openingSquare = page.getByRole("button", {
      name: "Opening Square…",
    });
    await expect(openingSquare).toBeDisabled();
    await openingSquare.evaluate((button: HTMLButtonElement) => button.click());
    await page.waitForTimeout(100);
    expect(attemptRequests).toBe(1);

    releaseAttempt();
    await expect(page).toHaveURL(/\/mobile\/square-setup\?reason=app_missing/u);
  });

  for (const tender of ["cash", "check"] as const) {
    test(`records the full ${tender} balance without a client-entered partial amount`, async ({
      page,
      isMobile,
    }) => {
      test.skip(
        !isMobile,
        "This workflow is covered by the mobile browser projects.",
      );

      const { appointmentId, startAt } = await seededAppointment({
        finalTotalCents: 32_500,
      });

      let manualPayload: Record<string, unknown> | null = null;
      let manualRequests = 0;
      await page.route(
        `**/api/mobile/appointments/${appointmentId}/manual-payments`,
        async (route) => {
          manualRequests += 1;
          manualPayload = route.request().postDataJSON() as Record<
            string,
            unknown
          >;
          await route.continue();
        },
      );

      await openSeededPayment(page, appointmentId, startAt);
      await page.getByText("Record cash or check", { exact: true }).click();
      await page
        .getByRole("button", {
          name: tender,
          exact: true,
        })
        .click();
      await page.locator('input[placeholder="0.00"]').fill("12.50");
      await page
        .locator('input[placeholder="Check number"]')
        .fill(`${tender} received by E2E`);

      const recordButton = page.getByRole("button", {
        name: `Record full ${tender} balance`,
      });
      await expect(recordButton).toBeEnabled();
      await recordButton.click();

      await expect(
        page.getByText(
          `${tender === "cash" ? "Cash" : "Check"} payment recorded. Job completion is still separate.`,
          { exact: true },
        ),
      ).toBeVisible();
      await expect(
        page.getByText("$0.00 remaining", { exact: true }),
      ).toBeVisible();

      const card = jobSurface(page, appointmentId);
      const cardToggle = bookingCard(page, appointmentId).getByRole("button", {
        name: /E2E Contact/u,
      });
      await expect(
        card
          .locator("[data-mobile-payment]")
          .getByText("Paid", { exact: true }),
      ).toBeVisible();
      await closeBooking(page, appointmentId);
      await expect(cardToggle).toHaveAttribute("aria-expanded", "false");
      await expect(card.getByText("Paid", { exact: true })).toHaveCount(0);
      await expect(card.getByText("$325 due", { exact: true })).toHaveCount(0);

      expect(manualRequests).toBe(1);
      expect(manualPayload).toMatchObject({
        tenderType: tender,
        tipCents: 1250,
        note: `${tender} received by E2E`,
      });
      expect(manualPayload?.["clientRequestId"]).toEqual(expect.any(String));
      expect(manualPayload).not.toHaveProperty("jobAmountCents");
      expect(manualPayload).not.toHaveProperty("amount");
      expect(manualPayload).not.toHaveProperty("amountCents");
    });
  }

  test("requires owner review for an invalid Square return and explains setup failures", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    await page.goto("/mobile/payment-return?e2e=missing-signed-state");
    await expect(page).toHaveURL(
      /\/mobile\?screen=myday&payment=needs_review&paymentError=invalid_square_callback/u,
    );
    await expect(
      page.getByText(
        "Payment needs owner review before another charge is attempted.",
        { exact: true },
      ),
    ).toBeVisible();

    await page.goto("/mobile/square-setup?reason=illegal_location_id");
    if (isMobileSquarePaymentsEnabled()) {
      await expect(
        page.getByRole("heading", { name: "Get Tap to Pay ready" }),
      ).toBeVisible();
      await expect(
        page.getByText(/signed in to a different Stonegate location/u),
      ).toBeVisible();
      await expect(
        page.getByText(/No appointment has been marked paid/u),
      ).toBeVisible();
    } else {
      await expect(
        page.getByRole("heading", { name: "Square is paused" }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Return to Today" }),
      ).toHaveAttribute("href", "/mobile?screen=myday");
      await expect(page.getByRole("link", { name: "iPhone" })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Android" })).toHaveCount(0);
    }
  });

  test("renders verified, canceled, and review return states without completing the job", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const states = [
      {
        status: "verified",
        message:
          "Payment verified. The job remains open until the work is marked complete.",
      },
      {
        status: "canceled",
        message: "Square payment canceled. No payment was marked paid.",
      },
      {
        status: "needs_review",
        message:
          "Payment needs owner review before another charge is attempted.",
      },
    ] as const;

    for (const state of states) {
      await page.goto(`/mobile?screen=myday&payment=${state.status}`);
      await expect(
        page.getByText(state.message, { exact: true }),
      ).toBeVisible();
    }
  });

  test("uploads and finalizes a quoted-work photo through LocalStack", async ({
    page,
    browserName,
    isMobile,
  }, testInfo) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );
    test.setTimeout(240_000);

    const { appointmentId, startAt } = await seededAppointment();
    const photoCaption = `${browserName} blue chair ${testInfo.retry}-${Date.now()}`;

    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
    const card = jobSurface(page, appointmentId);
    const cardToggle = bookingCard(page, appointmentId).getByRole("button", {
      name: /E2E Contact/u,
    });
    await cardToggle.click();
    await page.getByText("Photos", { exact: true }).click();
    await page.getByRole("button", { name: "More photo options" }).click();

    const scope = page.locator(
      'textarea[placeholder^="Describe the agreed work"]',
    );
    await scope.fill("Remove the blue chair shown in the crew photo.");
    const scopeSaved = page.waitForResponse(
      (response) =>
        response.request().method() === "PATCH" &&
        new URL(response.url()).pathname ===
          `/api/mobile/appointments/${appointmentId}/quoted-scope` &&
        response.ok(),
      { timeout: 45_000 },
    );
    await page.getByRole("button", { name: "Save work details" }).click();
    await scopeSaved;
    await expect(page.getByText("Work details saved.")).toBeVisible({
      timeout: 30_000,
    });

    await card
      .getByText("Add a photo caption (optional)", { exact: true })
      .click();
    await page.getByPlaceholder("Items behind the shed").fill(photoCaption);
    const readyMediaLoaded = page.waitForResponse(
      async (response) => {
        if (
          response.request().method() !== "GET" ||
          new URL(response.url()).pathname !==
            `/api/mobile/appointments/${appointmentId}/media` ||
          !response.ok()
        ) {
          return false;
        }
        try {
          const payload = (await response.json()) as {
            items?: Array<{ caption?: string | null; status?: string }>;
          };
          return (
            payload.items?.some(
              (item) =>
                item.caption === photoCaption && item.status === "ready",
            ) ?? false
          );
        } catch {
          return false;
        }
      },
      { timeout: 105_000 },
    );
    await page
      .locator('input[type="file"][multiple][accept*="image/jpeg"]')
      .setInputFiles({
        name: "blue-chair.png",
        mimeType: "image/png",
        buffer: browserDecodablePng,
      });

    await readyMediaLoaded;
    const uploadedPhoto = page.getByRole("img", { name: photoCaption });
    await expect(uploadedPhoto).toBeVisible({
      timeout: 30_000,
    });
    const uploadedPhotoCard = uploadedPhoto
      .locator("xpath=..")
      .locator("xpath=..");
    await expect(
      uploadedPhotoCard.getByText("Staff photo · Photo uploaded", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText("blue-chair.jpg", { exact: true })).toHaveCount(
      0,
    );

    const photoCount = card
      .locator("[data-mobile-work-details] > summary")
      .getByText(/^\d+ photos?$/u);
    await expect(photoCount).toBeVisible();
    await expect
      .poll(async () =>
        Number.parseInt((await photoCount.textContent()) ?? "0", 10),
      )
      .toBeGreaterThan(0);
    await closeBooking(page, appointmentId);
    await expect(cardToggle).toHaveAttribute("aria-expanded", "false");
    await expect(
      card.getByText("Remove the blue chair shown in the crew photo.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(card.getByText(/^\d+ photos?$/u)).toHaveCount(0);
    await expect(card.getByText("Scope needed", { exact: true })).toHaveCount(
      0,
    );
  });

  test("keeps an unsynced photo recoverable after its job snapshot expires", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId } = await seededAppointment();

    await page.goto("/mobile/offline");
    const employeeId = await page.evaluate(async () => {
      const response = await fetch("/api/mobile/me");
      const payload = (await response.json()) as {
        teamMember?: { id?: string };
      };
      if (!payload.teamMember?.id) throw new Error("mobile employee missing");
      return payload.teamMember.id;
    });
    await page.evaluate((resolvedEmployeeId) => {
      localStorage.setItem(
        "stonegate:last-mobile-employee",
        resolvedEmployeeId,
      );
    }, employeeId);
    await page.reload();
    await expect(
      page.getByText(/No current jobs have been cached/u),
    ).toBeVisible();
    const clientId = crypto.randomUUID();

    await page.evaluate(
      async ({ appointmentId, clientId, employeeId }) => {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("stonegate-mobile", 4);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transactionDone = (transaction: IDBTransaction) =>
          new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve();
            transaction.onerror = () =>
              reject(
                transaction.error ??
                  new Error("The offline test transaction failed."),
              );
            transaction.onabort = () =>
              reject(
                transaction.error ??
                  new Error("The offline test transaction was aborted."),
              );
          });
        const now = Date.now();
        const snapshotTransaction = database.transaction(
          "appointment-snapshots",
          "readwrite",
        );
        const snapshotDone = transactionDone(snapshotTransaction);
        snapshotTransaction.objectStore("appointment-snapshots").put({
          key: `${employeeId}:${appointmentId}`,
          employeeId,
          appointmentId,
          dayKey: new Date().toISOString().slice(0, 10),
          contactName: "Expired offline job",
          address: null,
          start: new Date(now).toISOString(),
          end: new Date(now + 60 * 60 * 1000).toISOString(),
          status: "confirmed",
          canCaptureMedia: true,
          quotedScopeText: "Remove the photographed item.",
          mediaSummary: {
            readyCount: 0,
            pendingCount: 0,
            coverMediaId: null,
            needsScope: false,
          },
          paymentSummary: null,
          savedAt: now - 49 * 60 * 60 * 1000,
          expiresAt: now - 1,
        });
        await snapshotDone;

        const queueTransaction = database.transaction(
          "media-upload-queue",
          "readwrite",
        );
        const queueDone = transactionDone(queueTransaction);
        queueTransaction.objectStore("media-upload-queue").put({
          clientId,
          employeeId,
          appointmentId,
          filename: "recover-me.jpg",
          contentType: "image/jpeg",
          byteCount: 3,
          checksumSha256: "0".repeat(64),
          caption: null,
          quotedScopeText: null,
          bytes: new Uint8Array([1, 2, 3]).buffer.slice(0),
          capturedOffline: true,
          status: "finalizing",
          error: null,
          attempts: 1,
          createdAt: now - 25 * 60 * 60 * 1000,
          updatedAt: now - 11 * 60 * 1000,
        });
        await queueDone;
        database.close();
      },
      { appointmentId, clientId, employeeId },
    );

    await page.context().setOffline(true);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("stonegate:media-queue-change"));
    });

    await expect(
      page.getByText("Unsynced photos from older jobs", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("recover-me.jpg", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Upload interrupted", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Discard" })).toBeVisible();
    await expect(
      page.getByText(/been waiting more than 24 hours/u),
    ).toBeVisible();
    const expiredSnapshotExists = await page.evaluate(
      async ({ appointmentId, employeeId }) => {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("stonegate-mobile", 4);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transaction = database.transaction(
          "appointment-snapshots",
          "readonly",
        );
        const request = transaction
          .objectStore("appointment-snapshots")
          .get(`${employeeId}:${appointmentId}`);
        const exists = await new Promise<boolean>((resolve, reject) => {
          request.onsuccess = () => resolve(Boolean(request.result));
          request.onerror = () => reject(request.error);
        });
        database.close();
        return exists;
      },
      { appointmentId, employeeId },
    );
    expect(expiredSnapshotExists).toBe(false);

    await page.evaluate(async (queuedClientId) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("stonegate-mobile", 4);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = database.transaction(
        "media-upload-queue",
        "readwrite",
      );
      transaction.objectStore("media-upload-queue").delete(queuedClientId);
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
      database.close();
    }, clientId);
    await page.context().setOffline(false);
  });
});

test.describe("Mobile non-owner final-total lock", () => {
  test.use({
    storageState: "tests/e2e/storage/mobile-sales.json",
    serviceWorkers: "block",
  });

  test("does not expose total editing after a full refund", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment({
      finalTotalCents: 32_500,
    });
    const fullyRefundedSummary: PaymentSummary = {
      ...unpaidPaymentSummary,
      status: "refunded",
      paidTowardJobCents: 0,
      refundedCents: 32_500,
      balanceCents: 32_500,
    };
    await mockPayments(page, appointmentId, () => fullyRefundedSummary);

    await openSeededPayment(page, appointmentId, startAt);
    await expect(
      page.getByText("Refunded", { exact: true }).first(),
    ).toBeVisible();
    const acceptPayment = page.getByRole("button", {
      name: "Accept payment · $325.00",
    });
    if (isMobileSquarePaymentsEnabled()) {
      await expect(acceptPayment).toBeEnabled();
    } else {
      await expect(acceptPayment).toHaveCount(0);
    }
    await expect(
      openedJob(page, appointmentId)
        .locator("[data-mobile-payment]")
        .getByText("Change total", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /final job total/iu }),
    ).toHaveCount(0);
    await expect(page.locator('input[placeholder="350.00"]')).toHaveCount(0);
    await openCompletionReview(page, appointmentId);
    await expect(page.locator('input[name="finalTotal"]')).toHaveCount(0);
    await expect(page.locator('input[name="preserveFinalTotal"]')).toHaveValue(
      "1",
    );
  });
});

test.describe("Mobile payment permission boundary", () => {
  test.use({
    storageState: "tests/e2e/storage/mobile-payment-denied.json",
  });

  test("hides payment controls and rejects read and collect requests", async ({
    page,
    request,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    await page.goto(`/mobile?screen=calendar&date=${easternDayKey(startAt)}`);
    const card = jobSurface(page, appointmentId);
    await card.getByRole("button", { name: /E2E Contact/u }).click();
    await expect(card.getByText("Payment", { exact: true })).toHaveCount(0);

    const readResponse = await request.get(
      `/api/mobile/appointments/${appointmentId}/payments`,
    );
    expect(readResponse.status()).toBe(403);

    const squareResponse = await request.post(
      `/api/mobile/appointments/${appointmentId}/payment-attempts`,
      {
        data: {
          clientRequestId: crypto.randomUUID(),
          platform: "android",
        },
      },
    );
    expect(squareResponse.status()).toBe(403);

    const manualResponse = await request.post(
      `/api/mobile/appointments/${appointmentId}/manual-payments`,
      {
        data: {
          clientRequestId: crypto.randomUUID(),
          tenderType: "cash",
          tipCents: 0,
        },
      },
    );
    expect(manualResponse.status()).toBe(403);
  });
});

test.describe("Mobile appointment action permission boundary", () => {
  test.use({
    storageState: "tests/e2e/storage/mobile-appointment-update-denied.json",
  });

  test("keeps messaging available without appointment update access", async ({
    page,
    isMobile,
  }) => {
    test.skip(
      !isMobile,
      "This workflow is covered by the mobile browser projects.",
    );

    const { appointmentId, startAt } = await seededAppointment();
    const appointmentDay = easternDayKey(startAt);

    for (const screen of ["myday", "calendar"] as const) {
      await page.goto(`/mobile?screen=${screen}&date=${appointmentDay}`);
      const card = jobSurface(page, appointmentId);
      const toggle = bookingCard(page, appointmentId).getByRole("button", {
        name: /E2E Contact/u,
      });

      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await expect(
        card.getByRole("button", { name: "Message", exact: true }),
      ).toBeVisible();
      await expect(
        card.getByRole("button", { name: "Finish job", exact: true }),
      ).toHaveCount(0);
      await expect(card.getByText("More", { exact: true })).toHaveCount(0);
      await expect(card.getByText("Add note", { exact: true })).toHaveCount(0);
    }
  });
});
