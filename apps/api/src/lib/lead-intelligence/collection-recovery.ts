import { z } from "zod";
const runSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9]{5,40}$/),
  actId: z.literal("k2EGGSGLdqsrWoS6q"),
  startedAt: z.string().datetime(),
  defaultDatasetId: z.string().regex(/^[A-Za-z0-9]{5,40}$/),
  defaultKeyValueStoreId: z.string().regex(/^[A-Za-z0-9]{5,40}$/),
});
type ReadProvider = (path: string) => Promise<unknown>;
/** Read-only reconciliation. No replacement POST; incomplete/ambiguous evidence stays held. */
export async function inspectUnknownStart(
  createdAt: Date | string,
  urls: string[],
  read: ReadProvider,
  now = new Date(),
): Promise<
  | { kind: "absent" }
  | { kind: "found"; providerId: string; datasetId: string }
  | null
> {
  const created = new Date(createdAt).getTime();
  if (!Number.isFinite(created) || now.getTime() - created < 3600000)
    return null;
  const min = created - 300000,
    max = created + 300000;
  const expected = [...urls].sort();
  const candidates: z.infer<typeof runSchema>[] = [];
  let complete = false,
    previousTime = Infinity;
  for (let offset = 0; offset < 1000; offset += 100) {
    const page = z
      .object({
        data: z.object({
          total: z.number().int().nonnegative(),
          items: z.array(runSchema).max(100),
        }),
      })
      .parse(
        await read(
          "acts/memo23~facebook-public-group-posts-scraper/runs?limit=100&desc=true&offset=" +
            offset,
        ),
      ).data;
    for (const run of page.items) {
      const started = Date.parse(run.startedAt);
      if (started > previousTime) throw Error("collection_history_order");
      previousTime = started;
      if (started >= min && started <= max) candidates.push(run);
    }
    if (previousTime < min || offset + page.items.length >= page.total) {
      complete = true;
      break;
    }
    if (page.items.length === 0) break;
  }
  if (!complete) return null;
  const matches: z.infer<typeof runSchema>[] = [];
  for (const run of candidates) {
    const input = z
      .object({ startUrls: z.array(z.object({ url: z.string().url() })) })
      .parse(
        await read(
          "key-value-stores/" + run.defaultKeyValueStoreId + "/records/INPUT",
        ),
      );
    const actual = input.startUrls.map((s) => s.url).sort();
    if (JSON.stringify(actual) === JSON.stringify(expected)) matches.push(run);
  }
  if (matches.length > 1) return null;
  const match = matches[0];
  return match
    ? { kind: "found", providerId: match.id, datasetId: match.defaultDatasetId }
    : { kind: "absent" };
}
