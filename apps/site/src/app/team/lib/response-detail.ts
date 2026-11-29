/** Keep malformed responses out of UI state and give users a readable fallback. */
export function responseRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export function responseMessage(value: unknown, fallback: string): string {
  const record = responseRecord(value);
  const message = record["message"] ?? record["error"];
  return typeof message === "string" && message.trim() ? message : fallback;
}
export function caughtMessage(
  error: unknown,
  fallback = "Please try again.",
): string {
  return error instanceof Error ? error.message : fallback;
}
