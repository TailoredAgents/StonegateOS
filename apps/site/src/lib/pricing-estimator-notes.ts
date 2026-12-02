import {
  ADDONS,
  PRICING_ESTIMATOR_QUERY_KEYS,
  computeAddonTotal,
  getTierById,
  normalizeTierId,
} from "./pricing-estimator";

function normalizeString(
  value: string | string[] | undefined,
): string | undefined {
  if (!value) return undefined;
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length ? trimmed : undefined;
}

function parseCount(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(99, Math.max(0, parsed));
}

function formatUsd(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

export function pricingEstimatorNotes(
  resolvedSearchParams: Record<string, string | string[] | undefined>,
): string | undefined {
  const intent =
    typeof resolvedSearchParams["intent"] === "string"
      ? resolvedSearchParams["intent"].trim().toLowerCase()
      : "";
  const peLoadRaw = normalizeString(
    resolvedSearchParams[PRICING_ESTIMATOR_QUERY_KEYS.load],
  );
  const peLoad = normalizeTierId(peLoadRaw ?? null);
  const hasEstimatorParams =
    typeof resolvedSearchParams[PRICING_ESTIMATOR_QUERY_KEYS.load] !==
      "undefined" ||
    typeof resolvedSearchParams[PRICING_ESTIMATOR_QUERY_KEYS.mattress] !==
      "undefined" ||
    typeof resolvedSearchParams[PRICING_ESTIMATOR_QUERY_KEYS.paint] !==
      "undefined" ||
    typeof resolvedSearchParams[PRICING_ESTIMATOR_QUERY_KEYS.tire] !==
      "undefined";

  const addonCounts = {
    mattress: parseCount(
      normalizeString(
        resolvedSearchParams[PRICING_ESTIMATOR_QUERY_KEYS.mattress],
      ),
    ),
    paint: parseCount(
      normalizeString(resolvedSearchParams[PRICING_ESTIMATOR_QUERY_KEYS.paint]),
    ),
    tire: parseCount(
      normalizeString(resolvedSearchParams[PRICING_ESTIMATOR_QUERY_KEYS.tire]),
    ),
  };

  return (() => {
    if (!hasEstimatorParams && !intent.includes("pricing")) {
      return undefined;
    }

    const tier = getTierById(peLoad ?? "quarter");
    const addonTotal = computeAddonTotal(addonCounts);
    const totalMin = tier.min + addonTotal;
    const totalMax = tier.max + addonTotal;
    const addonUnitPrices = Object.fromEntries(
      ADDONS.map((addon) => [addon.id, addon.unitPrice]),
    ) as Record<string, number>;
    const addonParts: string[] = [];
    if (addonCounts.mattress > 0)
      addonParts.push(
        `${addonCounts.mattress} mattress${addonCounts.mattress === 1 ? "" : "es"} (+${formatUsd(addonCounts.mattress * (addonUnitPrices["mattress"] ?? 40))})`,
      );
    if (addonCounts.paint > 0)
      addonParts.push(
        `${addonCounts.paint} paint can${addonCounts.paint === 1 ? "" : "s"} (+${formatUsd(addonCounts.paint * (addonUnitPrices["paint"] ?? 10))})`,
      );
    if (addonCounts.tire > 0)
      addonParts.push(
        `${addonCounts.tire} tire${addonCounts.tire === 1 ? "" : "s"} (+${formatUsd(addonCounts.tire * (addonUnitPrices["tire"] ?? 10))})`,
      );

    return [
      "Pricing estimator selection:",
      `Load size: ${tier.label} (${formatUsd(tier.min)}–${formatUsd(tier.max)})`,
      `Add-ons: ${addonParts.length ? addonParts.join(", ") : "none"}`,
      `Estimated range: ${formatUsd(totalMin)}–${formatUsd(totalMax)}`,
    ].join("\n");
  })();
}
