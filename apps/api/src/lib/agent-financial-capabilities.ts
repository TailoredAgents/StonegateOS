/** Financial writes require a separate, explicit owner opt-in. */
export const AGENT_FINANCIAL_TOOLS = [
  "appointment_confirm_payment",
  "appointment_complete",
] as const;

export function isAgentFinancialTool(name: string): boolean {
  return (AGENT_FINANCIAL_TOOLS as readonly string[]).includes(name);
}

export function defaultAgentTools(names: readonly string[]): string[] {
  return names.filter((name) => !isAgentFinancialTool(name));
}

export function updateFinancialTools(
  current: readonly string[],
  enabled: boolean,
): string[] {
  return Array.from(
    new Set([
      ...defaultAgentTools(current),
      ...(enabled ? AGENT_FINANCIAL_TOOLS : []),
    ]),
  );
}
