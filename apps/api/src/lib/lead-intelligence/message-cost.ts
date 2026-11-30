/** Twilio debits are commonly negative. Null/foreign-currency prices remain unknown. */
export function messageCostMicros(
  price: unknown,
  currency: unknown,
): number | null {
  if (
    typeof currency !== "string" ||
    currency.toLowerCase() !== "usd" ||
    typeof price !== "string"
  )
    return null;
  const match = /^-?(\d{1,9})(?:\.(\d{1,12}))?$/.exec(price);
  if (!match) return null;
  const fraction = (match[2] ?? "").padEnd(6, "0");
  const micros =
    BigInt(match[1]!) * 1000000n +
    BigInt(fraction.slice(0, 6)) +
    (/[1-9]/.test(fraction.slice(6)) ? 1n : 0n);
  return micros <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(micros) : null;
}
