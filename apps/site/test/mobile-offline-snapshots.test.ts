import assert from "node:assert/strict";
import test from "node:test";
import { mobileOfflineSnapshots } from "../src/app/mobile/lib/offline-snapshots";
import { getCalendarUtcRange } from "../src/app/team/lib/calendar-time";

const job = {
  id: "db:job-1",
  title: "Fixture",
  source: "db",
  start: "2026-12-05T03:00:00Z",
  end: "2026-12-05T04:00:00Z",
  status: "confirmed",
};
void test("offline day includes late Eastern jobs and excludes canceled jobs, estimates and other days", () => {
  const result = mobileOfflineSnapshots(
    [
      job,
      { ...job, id: "canceled", status: " cancelled " },
      { ...job, id: "quote", appointmentType: "in_person_estimate" },
      { ...job, id: "google", source: "google" },
      { ...job, id: "tomorrow", start: "2026-12-05T15:00:00Z" },
    ],
    "2026-12-04",
    false,
  );
  assert.equal(result.length, 1);
  assert.equal(result[0]?.appointmentId, "job-1");
  assert.equal(result[0]?.canCaptureMedia, false);
  assert.equal(
    result[0]?.mediaKnownEmpty,
    false,
    "Missing summaries still fetch media",
  );
  const empty = mobileOfflineSnapshots(
    [
      {
        ...job,
        mediaSummary: {
          readyCount: 0,
          pendingCount: 0,
          coverMediaId: null,
          needsScope: false,
        },
      },
    ],
    "2026-12-04",
    true,
  );
  assert.equal(empty[0]?.mediaKnownEmpty, true);
});
void test("offline calendar requests cover the full local day across daylight saving transitions", () => {
  for (const [day, hours] of [
    ["2026-03-08", 23],
    ["2026-11-01", 25],
    ["2026-12-04", 24],
  ] as const) {
    const range = getCalendarUtcRange(day, "day")!;
    assert.equal(
      (range.end.getTime() - range.start.getTime()) / 3_600_000,
      hours,
    );
  }
});
