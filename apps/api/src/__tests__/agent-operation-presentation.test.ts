import {
  operationSubjectIds,
  presentAgentOperation,
  type OperationSubjects,
} from "@/lib/agent-operation-presentation";
const contactId = "11111111-1111-4111-8111-111111111111";
const threadId = "22222222-2222-4222-8222-222222222222";
const quoteId = "33333333-3333-4333-8333-333333333333";
const subjects: OperationSubjects = {
  contacts: new Map([[contactId, "Casey Customer"]]),
  appointments: new Map(),
  companies: new Map(),
  threads: new Map([[threadId, "Casey Customer"]]),
  quotes: new Map([[quoteId, "Quote Q-104 for Casey Customer"]]),
};
it("summarizes proposed values without changing the approved payload", () => {
  const operation = {
    tool: "contact_update",
    payload: {
      params: { contactId },
      body: { email: "casey@example.test", phone: null },
    },
  };
  const before = JSON.stringify(operation);
  expect(presentAgentOperation(operation, subjects)).toMatchObject({
    title: "Update customer details",
    subject: "Casey Customer",
    changes: [
      { label: "Email", value: "casey@example.test" },
      { label: "Phone", value: "Clear this value" },
    ],
    requiresDetails: false,
  });
  expect(JSON.stringify(operation)).toBe(before);
});
it("resolves conversation and quote subjects through their own identifiers", () => {
  expect(
    presentAgentOperation(
      {
        tool: "message_send",
        payload: {
          params: { threadId },
          body: { channel: "sms", body: "Your appointment is confirmed." },
        },
      },
      subjects,
    ),
  ).toMatchObject({
    title: "Send message",
    subject: "Casey Customer",
    requiresDetails: false,
  });
  expect(
    presentAgentOperation(
      { tool: "quote_send", payload: { params: { id: quoteId }, body: {} } },
      subjects,
    ),
  ).toMatchObject({
    title: "Send quote",
    subject: "Quote Q-104 for Casey Customer",
    requiresDetails: true,
  });
});
it("keeps complete details visible for unknown actions, missing records and unrecognized values", () => {
  expect(
    presentAgentOperation(
      {
        tool: "contact_update",
        payload: { params: { contactId }, body: { unrecognized: true } },
      },
      subjects,
    ).requiresDetails,
  ).toBe(true);
  expect(
    presentAgentOperation({ tool: "new_future_action", payload: {} }, subjects)
      .requiresDetails,
  ).toBe(true);
  expect(
    presentAgentOperation(
      {
        tool: "appointment_update",
        payload: { params: { id: quoteId }, body: { notes: "Review" } },
      },
      subjects,
    ),
  ).toMatchObject({
    subject: "Appointment unavailable",
    requiresDetails: true,
  });
  expect(
    operationSubjectIds({
      tool: "contact_update",
      payload: { params: { contactId: "invalid uuid" } },
    }).contactId,
  ).toBeNull();
});
it("formats received payment amounts in dollars without implying a new charge", () => {
  expect(
    presentAgentOperation(
      {
        tool: "appointment_confirm_payment",
        payload: {
          params: { id: quoteId },
          body: { amountCents: 12345, acknowledgeReceived: true },
        },
      },
      subjects,
    ),
  ).toMatchObject({
    title: "Record payment already received",
    changes: [
      { label: "Amount (USD)", value: "$123.45" },
      { label: "Payment received confirmation", value: "Yes" },
    ],
  });
});
