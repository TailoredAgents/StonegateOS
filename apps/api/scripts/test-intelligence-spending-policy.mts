import type * as CollectionPolicy from "../src/lib/lead-intelligence/collection-policy";
import type * as CollectionRecovery from "../src/lib/lead-intelligence/collection-recovery";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { test } from "node:test";
const require = createRequire(import.meta.url);
const { nextCollectionAt, collectionWindowOpen } =
  require("../src/lib/lead-intelligence/collection-policy") as typeof CollectionPolicy;
const { inspectUnknownStart } =
  require("../src/lib/lead-intelligence/collection-recovery") as typeof CollectionRecovery;
await test("Eastern daytime slots, overnight, winter and summer DST", () => {
  for (const [from, to] of [
    ["2026-11-30T13:00:00Z", "2026-11-30T14:00:00.000Z"],
    ["2026-11-30T14:00:00Z", "2026-11-30T17:00:00.000Z"],
    ["2026-11-30T17:00:00Z", "2026-11-30T20:00:00.000Z"],
    ["2026-11-30T20:00:00Z", "2026-12-01T14:00:00.000Z"],
    ["2026-07-01T12:00:00Z", "2026-07-01T13:00:00.000Z"],
    ["2026-03-08T06:00:00Z", "2026-03-08T13:00:00.000Z"],
    ["2026-11-01T05:00:00Z", "2026-11-01T14:00:00.000Z"],
  ])
    assert.equal(nextCollectionAt(new Date(from!), 30).toISOString(), to);
  assert.equal(
    collectionWindowOpen(new Date("2026-11-30T23:01:00Z"), 30),
    false,
  );
});
const created = "2026-11-30T15:31:00.000Z",
  now = new Date("2026-11-30T20:00:00Z"),
  urls = ["https://www.facebook.com/groups/123/"];
const run = {
  id: "run12345",
  actId: "k2EGGSGLdqsrWoS6q",
  startedAt: created,
  defaultDatasetId: "data12345",
  defaultKeyValueStoreId: "store12345",
};
await test("read-only reconciliation retains uncertain or ambiguous starts and matches exact sources", async () => {
  let calls = 0;
  const empty = () => {
    calls++;
    return Promise.resolve({ data: { total: 0, items: [] } });
  };
  assert.equal(
    await inspectUnknownStart(
      created,
      urls,
      empty,
      new Date("2026-11-30T15:40:00Z"),
    ),
    null,
  );
  assert.equal(calls, 0);
  assert.deepEqual(await inspectUnknownStart(created, urls, empty, now), {
    kind: "absent",
  });
  const read = (path: string) =>
    Promise.resolve(
      path.includes("/runs?")
        ? { data: { total: 1, items: [run] } }
        : { startUrls: urls.map((url) => ({ url })) },
    );
  assert.deepEqual(await inspectUnknownStart(created, urls, read, now), {
    kind: "found",
    providerId: run.id,
    datasetId: run.defaultDatasetId,
  });
  const ambiguous = (path: string) =>
    Promise.resolve(
      path.includes("/runs?")
        ? { data: { total: 2, items: [run, { ...run, id: "run67890" }] } }
        : { startUrls: urls.map((url) => ({ url })) },
    );
  assert.equal(await inspectUnknownStart(created, urls, ambiguous, now), null);
  await assert.rejects(() =>
    inspectUnknownStart(
      created,
      urls,
      () => Promise.resolve({ data: { items: [] } }),
      now,
    ),
  );
  const other = (path: string) =>
    Promise.resolve(
      path.includes("/runs?")
        ? { data: { total: 1, items: [run] } }
        : { startUrls: [{ url: "https://www.facebook.com/groups/999/" }] },
    );
  assert.deepEqual(await inspectUnknownStart(created, urls, other, now), {
    kind: "absent",
  });
});
