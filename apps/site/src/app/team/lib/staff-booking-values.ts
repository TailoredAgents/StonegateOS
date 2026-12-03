import type { AppointmentBookingDetails } from "./booking-details";

/** The same field values are used when turning a saved quote into a job. */
export function staffBookingValues(
  details?: AppointmentBookingDetails | null,
  total?: number | null,
): Record<string, string> {
  const dollars = (value?: number | null) =>
    value == null ? "" : String(value / 100);
  return {
    serviceType: details?.serviceType ?? "junk_removal",
    sourceType: details?.source.type ?? "team_member",
    sourceTeamMemberId: details?.source.teamMemberId ?? "",
    sourceReferralName: details?.source.referralName ?? "",
    priceInputMode:
      details?.pricing.mode ?? (total != null ? "exact" : "range"),
    quotedTotal: dollars(total),
    priceRangeMin: dollars(details?.pricing.rangeMinCents),
    priceRangeMax: dollars(details?.pricing.rangeMaxCents),
    loadSize: details?.loadSize?.kind ?? "quarter_to_half",
    customLoads: String(details?.loadSize?.customLoads ?? ""),
    movingDestinationAddress: details?.moving?.destinationAddress ?? "",
    landClearingAreaScope: details?.landClearing?.areaScope ?? "",
    landClearingAccessDifficulty:
      details?.landClearing?.accessDifficulty ?? "moderate",
    landClearingHaulAway:
      details?.landClearing?.haulAway === false ? "no" : "yes",
    demolitionType: details?.demolition?.demoType ?? "shed",
    demolitionScopeSize: details?.demolition?.scopeSize ?? "",
    demolitionHaulAway: details?.demolition?.haulAway === false ? "no" : "yes",
    dumpsterSize: details?.rentalDumpster?.dumpsterSize ?? "15_yard",
    dumpsterPickupDate: details?.rentalDumpster?.pickupDate ?? "",
    dumpsterPlacementLocation: details?.rentalDumpster?.placementLocation ?? "",
  };
}
