/** Only these public, non-sensitive selections can seed the existing quote form. */
export const HOME_PICKUPS = [
  "furniture",
  "appliances",
  "general_junk",
  "other",
] as const;
export type HomePickup = (typeof HOME_PICKUPS)[number];

export function parseHomePickup(
  value: string | string[] | undefined,
): HomePickup | undefined {
  if (typeof value !== "string") return undefined;
  return HOME_PICKUPS.find((pickup) => pickup === value);
}

/** Preserve the existing calculator handoff and only allow known homepage choices. */
export function publicEstimateHref(
  pathname: string,
  search: URLSearchParams,
): string {
  if (pathname === "/") {
    const values = search.getAll("pickup");
    const pickup = parseHomePickup(values.length === 1 ? values[0] : undefined);
    return pickup ? `/book?pickup=${pickup}` : "/book";
  }
  if (
    pathname === "/pricing" &&
    ["pe_load", "pe_mattress", "pe_paint", "pe_tire"].some((key) =>
      search.has(key),
    )
  ) {
    const params = new URLSearchParams(search);
    params.set("intent", "pricing-estimator");
    return `/book?${params.toString()}`;
  }
  return "/book";
}
