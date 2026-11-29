import { NextRequest } from "next/server";
import {
  ConfirmReceivedPaymentSchema,
  canConfirmReceivedPayment,
} from "@/lib/payment-received-confirmation";
import {
  bindIntegrationContext,
  type IntegrationContext,
} from "@/lib/agent-integration-context";
import {
  AGENT_FINANCIAL_TOOLS,
  defaultAgentTools,
  updateFinancialTools,
} from "@/lib/agent-financial-capabilities";
import { catalogTool } from "@/lib/agent-tool-catalog";

const id = "11111111-1111-4111-8111-111111111111";
const body = {
  clientRequestId: id,
  tenderType: "unspecified",
  tipCents: 0,
  acknowledgeReceived: true,
  expectedBalanceCents: 34000,
  note: "Owner confirms this payment was already received.",
};

describe("owner payment confirmations", () => {
  it("requires an explicit confirmation and exact balance without inventing payment details", () => {
    expect(ConfirmReceivedPaymentSchema.parse(body)).toEqual(body);
    for (const change of [
      { acknowledgeReceived: false },
      { acknowledgeReceived: undefined },
      { expectedBalanceCents: 0 },
      { expectedBalanceCents: 1.1 },
      { tenderType: "cash" },
      { tipCents: 100 },
      { paidAt: "2026-11-27T00:00:00Z" },
    ]) {
      expect(
        ConfirmReceivedPaymentSchema.safeParse({ ...body, ...change }).success,
      ).toBe(false);
    }
  });
  it("requires a verified owner or an approved, specifically scoped delegate", () => {
    const request = new NextRequest("https://test.invalid", {
      headers: { "x-actor-role": "owner" },
    });
    expect(
      canConfirmReceivedPayment(request, {
        id,
        role: "owner",
        authMethod: "service",
      }),
    ).toBe(false);
    expect(
      canConfirmReceivedPayment(request, {
        id,
        role: "owner",
        sessionId: id,
        authMethod: "team_session",
      }),
    ).toBe(true);
    expect(
      canConfirmReceivedPayment(request, {
        id,
        role: "crew",
        sessionId: id,
        authMethod: "team_session",
      }),
    ).toBe(false);
    const context: IntegrationContext = {
      integrationId: id,
      ownerId: id,
      label: "test",
      permissions: ["payments.collect", "payments.manage"],
      mutationAllowed: true,
      toolName: "appointment_confirm_payment",
    };
    for (const change of [
      { mutationAllowed: false },
      { toolName: "appointment_status" },
      { ownerId: "another-owner" },
      {
        permissions: ["payments.collect"] as IntegrationContext["permissions"],
      },
    ]) {
      bindIntegrationContext(request, { ...context, ...change });
      expect(
        canConfirmReceivedPayment(request, { id, authMethod: "service" }),
      ).toBe(false);
    }
    bindIntegrationContext(request, context);
    expect(
      canConfirmReceivedPayment(request, { id, authMethod: "service" }),
    ).toBe(true);
    expect(
      canConfirmReceivedPayment(new NextRequest(request), {
        id,
        authMethod: "service",
      }),
    ).toBe(false);
  });
  it("requires explicit financial opt-in without changing unrelated capabilities", () => {
    const normal = ["records", "appointment_status"];
    expect(defaultAgentTools([...normal, ...AGENT_FINANCIAL_TOOLS])).toEqual(
      normal,
    );
    const enabled = updateFinancialTools(normal, true);
    expect(enabled).toEqual([...normal, ...AGENT_FINANCIAL_TOOLS]);
    expect(updateFinancialTools(enabled, true)).toEqual(enabled);
    expect(updateFinancialTools(enabled, false)).toEqual(normal);
  });
  it("rejects unversioned, unkeyed or unrelated financial actions", () => {
    const schema = catalogTool("appointment_confirm_payment").inputSchema!;
    const input = {
      params: { id },
      query: {},
      body,
      requestKey: "owner-confirmation-test",
      expectedVersion: "2026-11-27T00:00:00.000Z",
    };
    expect(schema.safeParse(input).success).toBe(true);
    for (const change of [
      { requestKey: undefined },
      { expectedVersion: undefined },
      { expectedVersion: "*" },
      { query: { sendReceipt: true } },
      { body: { ...body, sendReceipt: true } },
    ]) {
      expect(schema.safeParse({ ...input, ...change }).success).toBe(false);
    }
    const completion = catalogTool("appointment_complete").inputSchema!;
    expect(
      completion.safeParse({ ...input, body: { status: "canceled" } }).success,
    ).toBe(false);
    expect(
      completion.safeParse({
        ...input,
        body: {
          status: "completed",
          finalTotalCents: 34000,
          expectedFinalTotalCents: null,
          completedAt: "2026-11-26T10:00:00Z",
          sendCustomerNotification: true,
        },
      }).success,
    ).toBe(false);
  });
});
