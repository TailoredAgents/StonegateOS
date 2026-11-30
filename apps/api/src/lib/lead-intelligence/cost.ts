/** Usage-based estimate, not an invoice. Default estimates match the local TA rate table (November 29, 2026). Override when model/rates change; never describe this estimate as provider-confirmed. */
export function modelCost(input: number, output: number): number | null {
  const inputRate = Number(
    process.env["LEAD_INTELLIGENCE_INPUT_USD_PER_MILLION"] ?? "0.125",
  );
  const outputRate = Number(
    process.env["LEAD_INTELLIGENCE_OUTPUT_USD_PER_MILLION"] ?? "0.5",
  );
  if (
    !Number.isFinite(inputRate) ||
    !Number.isFinite(outputRate) ||
    inputRate <= 0 ||
    outputRate <= 0
  )
    return null;
  const cost = Math.ceil(input * inputRate + output * outputRate);
  return Number.isSafeInteger(cost) && cost >= 0 ? cost : null;
}
