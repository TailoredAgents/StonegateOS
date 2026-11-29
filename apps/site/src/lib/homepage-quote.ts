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
