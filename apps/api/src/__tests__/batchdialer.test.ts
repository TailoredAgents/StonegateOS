import {
  batchConfigSchema,
  mapBatchHandoff,
  batchPage,
  BatchApiError,
} from "@/lib/batchdialer";
import {
  nextCallingWeekday,
  planCallOutcome,
  callOutcomeSchema,
} from "@/lib/outbound-calls-policy";
const config = batchConfigSchema.parse({
  campaignIds: ["10"],
  assigneeId: "11111111-1111-4111-8111-111111111111",
});
const raw = {
  id: 1,
  customerNumber: "4045550123",
  disposition: "Ready for owner",
  campaign: { id: 10, name: "Stonegate" },
  agent: { firstname: "VA", lastname: "One" },
  contact: { id: 20, firstname: "Pat", lastname: "Lee" },
  client: { name: "Stonegate account" },
  comments: ["Business: Example Business", "Notes: Asked the owner to call"],
};
it("maps a handoff once from Batch call notes and captures VA attribution", () => {
  expect(mapBatchHandoff(raw, {}, config)).toMatchObject({
    business: "Example Business",
    phone: "+14045550123",
    vaName: "VA One",
    sourceEventId: "1",
    sourceContactId: "20",
    errors: [],
  });
});
it("does not use the tenant name as the prospect business", () => {
  expect(
    mapBatchHandoff({ ...raw, comments: ["Interested"] }, {}, config)?.errors,
  ).toContain("Missing business name");
});
it("requires an explicit allowed result and campaign", () => {
  expect(
    mapBatchHandoff({ ...raw, disposition: "No answer" }, {}, config),
  ).toBeNull();
  expect(
    mapBatchHandoff({ ...raw, campaign: { id: 99 } }, {}, config),
  ).toBeNull();
});
it("reads configured custom fields and preserves phone-level DNC evidence", () => {
  expect(
    mapBatchHandoff(
      { ...raw, disposition: "Owner callback requested" },
      {
        customfields: {
          company: "Custom business",
          callback: "2026-10-05 09:00",
        },
        phonenumbers: [{ phonenumber: "4045550123", dnc: 1 }],
      },
      config,
    ),
  ).toMatchObject({
    business: "Custom business",
    callbackAt: "2026-10-05T13:00:00.000Z",
    dncPhones: ["+14045550123"],
    errors: [],
  });
});
it("keeps incomplete callbacks out of callable work", () => {
  expect(
    mapBatchHandoff(
      { ...raw, disposition: "Owner callback requested" },
      {},
      config,
    )?.errors,
  ).toContain("Missing or invalid callback time");
});
it("uses opaque pagination and rejects unexpected provider pages", () => {
  expect(batchPage({ items: [raw], nextPage: "opaque==" }).nextPage).toBe(
    "opaque==",
  );
  expect(() => batchPage({ msg: "Wrong API key" })).toThrow(BatchApiError);
});
it("rejects contradictory result mappings", () => {
  expect(
    batchConfigSchema.safeParse({ ...config, dncResults: ["Ready for owner"] })
      .success,
  ).toBe(false);
});
it("schedules Monday at 9 Eastern across the fall daylight-saving change", () => {
  expect(
    nextCallingWeekday(new Date("2026-10-30T20:00:00Z")).toISOString(),
  ).toBe("2026-11-02T14:00:00.000Z");
  expect(
    nextCallingWeekday(new Date("2026-03-06T20:00:00Z")).toISOString(),
  ).toBe("2026-03-09T13:00:00.000Z");
});
it("stops after three unanswered attempts and separates quote tasks from callbacks", () => {
  const base = { operationId: config.assigneeId, notes: "" };
  expect(
    planCallOutcome({ ...base, disposition: "no_answer" }, 2),
  ).toMatchObject({ review: true, nextKind: null, attempts: 3 });
  expect(
    planCallOutcome(
      { ...base, disposition: "interested", nextStep: "quote" },
      2,
    ),
  ).toMatchObject({
    review: false,
    nextKind: null,
    nextStep: "quote",
    attempts: 0,
  });
  expect(
    callOutcomeSchema.safeParse({ ...base, disposition: "callback" }).success,
  ).toBe(false);
});
it("supports an account-specific result path and rejects notes containing only labels", () => {
  expect(
    mapBatchHandoff(
      { ...raw, disposition: "ANSWER", result: { label: "Ready for owner" } },
      {},
      { ...config, resultField: "result.label" },
    )?.kind,
  ).toBe("handoff");
  expect(
    mapBatchHandoff(
      { ...raw, comments: ["Business: Example", "Contact: Pat"] },
      {},
      config,
    )?.errors,
  ).toContain("Missing handoff notes");
});
it("cannot create a callback by attaching a next step to a DNC outcome", () => {
  expect(
    callOutcomeSchema.safeParse({
      operationId: config.assigneeId,
      disposition: "dnc",
      nextStep: "call",
      callbackAt: "2026-11-01T12:00:00Z",
    }).success,
  ).toBe(false);
});
