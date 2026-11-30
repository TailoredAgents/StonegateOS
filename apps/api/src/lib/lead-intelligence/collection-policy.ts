const HOUR = 60 * 60 * 1000;
const easternHour = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hour: "numeric",
  hourCycle: "h23",
});
/** 30 selects the daytime schedule; legacy fixed intervals retain their meaning. */
export function nextCollectionAt(now: Date, intervalMinutes: number): Date {
  if (intervalMinutes !== 30)
    return new Date(now.getTime() + intervalMinutes * 60000);
  const hour = Number(easternHour.format(now));
  const next = new Date(
    now.getTime() + (hour >= 9 && hour < 18 ? 30 : 180) * 60000,
  );
  // Never let an overnight interval skip the 9 AM opening, including DST changes.
  for (let time = now.getTime() + 60000; time < next.getTime(); time += 60000) {
    const candidate = new Date(time);
    if (
      Number(easternHour.format(candidate)) === 9 &&
      Number(easternHour.format(new Date(time - 60000))) !== 9
    )
      return candidate;
  }
  return next;
}
/** A one-hour overlap, rounded up, allows delayed feed visibility. Recovery stays bounded. */
export function collectionHours(
  checkpoints: Array<Date | string | null>,
  now = new Date(),
): number {
  if (!checkpoints.length || checkpoints.some((value) => !value)) return 48;
  const oldest = Math.min(
    ...checkpoints.map((value) => new Date(value!).getTime()),
  );
  if (!Number.isFinite(oldest)) return 48;
  return Math.max(
    2,
    Math.min(48, Math.ceil((now.getTime() - oldest) / HOUR) + 1),
  );
}
/** Unverified or future provider timestamps must not jump the queue. */
export const freshOpportunityOrder =
  "COALESCE(CASE WHEN o.time_verified AND o.posted_at<=now() THEN o.posted_at END,o.created_at) DESC,o.created_at DESC,o.id";
