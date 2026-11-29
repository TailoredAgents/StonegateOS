type Operation = { tool: string; payload: unknown };
export type OperationSubjects = {
  contacts: ReadonlyMap<string, string>;
  appointments: ReadonlyMap<string, string>;
  companies: ReadonlyMap<string, string>;
  threads: ReadonlyMap<string, string>;
  quotes: ReadonlyMap<string, string>;
};
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const uuid = (value: unknown): string | null =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
    value,
  )
    ? value
    : null;

export function operationSubjectIds(operation: Operation) {
  const payload = record(operation.payload);
  const params = record(payload["params"]),
    body = record(payload["body"]);
  return {
    contactId: uuid(params["contactId"] ?? body["contactId"]),
    appointmentId: uuid(
      params["appointmentId"] ??
        (operation.tool.startsWith("appointment_") ? params["id"] : null),
    ),
    accountId: uuid(params["accountId"] ?? body["accountId"]),
    threadId: uuid(params["threadId"]),
    quoteId: uuid(
      params["quoteId"] ??
        (operation.tool.startsWith("quote_") ? params["id"] : null),
    ),
  };
}

const titles: Record<string, string> = {
  contact_create: "Create customer",
  contact_update: "Update customer details",
  booking_create: "Book appointment",
  appointment_update: "Update appointment",
  appointment_status: "Change appointment status",
  appointment_complete: "Complete job",
  appointment_confirm_payment: "Record payment already received",
  message_send: "Send message",
  message_draft: "Save message draft",
  promotional_sms_release: "Send approved promotional text",
  promotional_sms_import: "Import prepared text drafts",
  quote_create: "Create quote",
  quote_update: "Update quote",
  quote_finalize: "Finalize quote",
  quote_send: "Send quote",
};
const labels: Record<string, string> = {
  firstName: "First name",
  lastName: "Last name",
  email: "Email",
  phone: "Phone",
  preferredContactMethod: "Preferred contact method",
  source: "Source",
  startAt: "Appointment time",
  durationMinutes: "Duration (minutes)",
  appointmentType: "Appointment type",
  notes: "Notes",
  body: "Message",
  text: "Message",
  message: "Message",
  subject: "Subject",
  to: "Destination",
  channel: "Channel",
  status: "New status",
  finalTotalCents: "Final total (USD)",
  amountCents: "Amount (USD)",
  quotedTotalCents: "Quoted total (USD)",
  completedAt: "Completion time",
  finalTotalChangeReason: "Reason for total change",
  acknowledgeReceived: "Payment received confirmation",
  tenderType: "Payment method",
  tipCents: "Tip (USD)",
  title: "Title",
};
const technicalFields = new Set([
  "contactId",
  "accountId",
  "appointmentId",
  "clientRequestId",
  "expectedVersion",
]);

export function presentAgentOperation(
  operation: Operation,
  subjects: OperationSubjects,
) {
  const payload = record(operation.payload),
    body = record(payload["body"]);
  const ids = operationSubjectIds(operation);
  const subject = ids.contactId
    ? (subjects.contacts.get(ids.contactId) ?? "Customer unavailable")
    : ids.appointmentId
      ? (subjects.appointments.get(ids.appointmentId) ??
        "Appointment unavailable")
      : ids.threadId
        ? (subjects.threads.get(ids.threadId) ?? "Conversation unavailable")
        : ids.quoteId
          ? (subjects.quotes.get(ids.quoteId) ?? "Quote unavailable")
          : ids.accountId
            ? (subjects.companies.get(ids.accountId) ?? "Company unavailable")
            : operation.tool === "contact_create"
              ? [body["firstName"], body["lastName"]]
                  .filter((v): v is string => typeof v === "string")
                  .join(" ") || "New customer"
              : "Review the destination in the action details";
  const changes = Object.entries(body).flatMap(([key, value]) => {
    const label = labels[key];
    if (!label) return [];
    const display =
      value === null
        ? "Clear this value"
        : typeof value === "string"
          ? ["startAt", "completedAt"].includes(key) &&
            Number.isFinite(Date.parse(value))
            ? new Intl.DateTimeFormat("en-US", {
                timeZone: "America/New_York",
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(value)) + " Eastern"
            : value || "Clear this value"
          : typeof value === "number" && key.endsWith("Cents")
            ? new Intl.NumberFormat("en-US", {
                style: "currency",
                currency: "USD",
              }).format(value / 100)
            : typeof value === "boolean"
              ? value
                ? "Yes"
                : "No"
              : JSON.stringify(value);
    return [{ label, value: display }];
  });
  const requiresDetails =
    subject.endsWith("unavailable") ||
    subject === "Review the destination in the action details" ||
    !titles[operation.tool] ||
    !changes.length ||
    Object.keys(body).some((key) => !labels[key] && !technicalFields.has(key));
  return {
    title: titles[operation.tool] ?? "Review proposed action",
    subject,
    summary: requiresDetails
      ? "Review the proposed values and complete technical details before approving."
      : "These are the proposed values. Approving authorizes this exact action.",
    changes,
    requiresDetails,
  };
}
