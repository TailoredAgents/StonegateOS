export type StaffBookingConfirmation = {
  mode: "send" | "none";
  channel?: "sms" | "email";
  recipient?: string;
  preview?: string;
};

/** Deterministic customer copy. Internal notes are deliberately not an input. */
export function staffBookingConfirmationText(input: {
  localStartAt: string;
  address: string;
  price: string;
  estimateVisit?: boolean;
}): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u.test(input.localStartAt)) return null;
  const start = new Date(`${input.localStartAt.slice(0, 16)}:00Z`);
  if (!Number.isFinite(start.getTime())) return null;
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(start);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Stonegate: Your ${input.estimateVisit ? "estimate visit" : "job"} is booked for ${date}. Arrival: ${time.format(start)}–${time.format(new Date(start.getTime() + 30 * 60_000))} Eastern.\nAddress: ${input.address}\n${input.estimateVisit ? "We’ll confirm your quote during the visit." : input.price}\nReply here if you need changes.`;
}

export function staffBookingAddress(property: {
  addressLine1: string;
  addressLine2?: string | null;
  city: string;
  state: string;
  postalCode: string;
}): string {
  return [
    property.addressLine1,
    property.addressLine2,
    property.city,
    `${property.state} ${property.postalCode}`,
  ]
    .filter(Boolean)
    .join(", ");
}

export function staffBookingPrice(
  mode: string,
  exact?: number | null,
  min?: number | null,
  max?: number | null,
): string {
  const money = (cents: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 2,
    }).format(cents / 100);
  if ((mode === "exact" || mode === "both") && exact != null)
    return `Quoted price: ${money(exact)}.`;
  if ((mode === "range" || mode === "both") && min != null && max != null)
    return `Estimated price: ${money(min)}–${money(max)}.`;
  return "Price will be confirmed on site before work begins.";
}
