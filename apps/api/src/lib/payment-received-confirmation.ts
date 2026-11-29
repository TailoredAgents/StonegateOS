import { z } from "zod";
import type { NextRequest } from "next/server";
import { getIntegrationContext } from "./agent-integration-context";

export const ConfirmReceivedPaymentSchema = z
  .object({
    clientRequestId: z.string().uuid(),
    tenderType: z.literal("unspecified"),
    tipCents: z.literal(0),
    acknowledgeReceived: z.literal(true),
    expectedBalanceCents: z.number().int().positive().max(2_147_483_647),
    note: z.string().trim().min(10).max(500),
  })
  .strict();

type PaymentActor = {
  id?: string | null;
  role?: string | null;
  authMethod?: string | null;
  sessionId?: string | null;
};

export function isPaymentConfirmationDelegate(
  request: NextRequest,
  actor: PaymentActor,
): boolean {
  const context = getIntegrationContext(request);
  return Boolean(
    context?.mutationAllowed &&
      context.toolName === "appointment_confirm_payment" &&
      context.ownerId === actor.id &&
      actor.authMethod === "service" &&
      context.permissions.includes("payments.collect") &&
      context.permissions.includes("payments.manage"),
  );
}

export function canConfirmReceivedPayment(
  request: NextRequest,
  actor: PaymentActor,
): boolean {
  return (
    (actor.role === "owner" &&
      Boolean(actor.id) &&
      Boolean(actor.sessionId) &&
      (actor.authMethod === "team_session" ||
        actor.authMethod === "break_glass")) ||
    isPaymentConfirmationDelegate(request, actor)
  );
}
