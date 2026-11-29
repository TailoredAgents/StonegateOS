import { z } from "zod";
import { parseManualPaymentMutationResult } from "../payment-collection-mutation";

export const ReceivedPaymentCandidateSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    startAt: z.string().datetime().nullable(),
    version: z.string().datetime(),
    balanceCents: z.number().int().positive(),
    blocked: z.boolean(),
  })
  .strict();
export const ReceivedPaymentPageSchema = z
  .object({
    records: z.array(ReceivedPaymentCandidateSchema).max(100),
    nextAfter: z.string().uuid().nullable(),
  })
  .strict();
export type ReceivedPaymentCandidate = z.infer<
  typeof ReceivedPaymentCandidateSchema
>;

// Stable for the same owner, appointment version and balance across retries,
// reloads and tabs. A refreshed version is a new decision, never an auto-retry.
export async function receivedPaymentRequest(
  ownerId: string,
  job: ReceivedPaymentCandidate,
) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      `received-payment:v1:${ownerId}:${job.id}:${job.version}:${job.balanceCents}`,
    ),
  );
  const uuid = new Uint8Array(bytes).slice(0, 16);
  uuid[6] = (uuid[6]! & 0x0f) | 0x50;
  uuid[8] = (uuid[8]! & 0x3f) | 0x80;
  const hex = Array.from(uuid, (b) => b.toString(16).padStart(2, "0")).join("");
  const clientRequestId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return {
    key: `mobile-received:${clientRequestId}`,
    body: {
      clientRequestId,
      tenderType: "unspecified" as const,
      tipCents: 0 as const,
      acknowledgeReceived: true as const,
      expectedBalanceCents: job.balanceCents,
      note: "Owner confirms this completed job's remaining balance was already received. Receipt date and method were not supplied.",
    },
  };
}

export function confirmedReceivedPayment(
  payload: unknown,
  job: ReceivedPaymentCandidate,
  ownerId: string,
  clientRequestId: string,
): boolean {
  const result = parseManualPaymentMutationResult(payload, job.id);
  return Boolean(
    result?.ok &&
      result.receipt.actorId === ownerId &&
      result.data.clientRequestId === clientRequestId &&
      result.data.tenderType === "unspecified" &&
      result.data.jobAmountCents === job.balanceCents &&
      result.data.tipCents === 0 &&
      result.data.paymentSummary.balanceCents === 0 &&
      result.data.paymentSummary.status === "paid",
  );
}
