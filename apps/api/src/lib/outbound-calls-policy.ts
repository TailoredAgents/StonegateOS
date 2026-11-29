import { DateTime } from "luxon";
import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js";

export const CALLS_TIMEZONE = "America/New_York";
export const callOutcomeSchema = z
  .object({
    operationId: z.string().uuid(),
    disposition: z.enum([
      "interested",
      "callback",
      "no_answer",
      "left_voicemail",
      "not_interested",
      "dnc",
      "wrong_number",
    ]),
    notes: z.string().trim().max(5000).default(""),
    nextStep: z.enum(["quote", "meeting", "call"]).optional(),
    callbackAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.disposition !== "interested" && v.nextStep)
      ctx.addIssue({
        code: "custom",
        path: ["nextStep"],
        message: "Next steps apply only to interested calls.",
      });
    if (v.disposition === "interested" && !v.nextStep)
      ctx.addIssue({
        code: "custom",
        path: ["nextStep"],
        message: "Choose a next step.",
      });
    if (
      (v.disposition === "callback" ||
        (v.disposition === "interested" && v.nextStep === "call")) &&
      !v.callbackAt
    )
      ctx.addIssue({
        code: "custom",
        path: ["callbackAt"],
        message: "Choose a callback time.",
      });
  });
export type CallOutcome = z.infer<typeof callOutcomeSchema>;
export function nextCallingWeekday(now = new Date()): Date {
  let day = DateTime.fromJSDate(now)
    .setZone(CALLS_TIMEZONE)
    .plus({ days: 1 })
    .startOf("day")
    .set({ hour: 9 });
  while (day.weekday > 5) day = day.plus({ days: 1 });
  return day.toJSDate();
}
export function callPhone(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const phone = parsePhoneNumberFromString(String(value), "US");
  return phone?.isValid() ? phone.number : null;
}
export function callsFeatures(env: NodeJS.ProcessEnv = process.env) {
  const on = (key: string) =>
    ["true", "1", "on"].includes(env[key]?.toLowerCase() ?? "");
  return {
    intake: on("BATCHDIALER_INTAKE_ENABLED"),
    phone: on("OUTBOUND_PHONE_SESSIONS_ENABLED"),
    browser: on("OUTBOUND_BROWSER_CALLING_ENABLED"),
  };
}
export function planCallOutcome(
  input: CallOutcome,
  unanswered: number,
  now = new Date(),
) {
  const retry =
    input.disposition === "no_answer" || input.disposition === "left_voicemail";
  const attempts = retry ? Math.min(3, unanswered + 1) : 0;
  const review =
    input.disposition === "wrong_number" || (retry && attempts >= 3);
  const nextKind = review
    ? null
    : retry
      ? "retry"
      : input.disposition === "callback" ||
          (input.disposition === "interested" && input.nextStep === "call")
        ? "callback"
        : null;
  const callbackAt = nextKind
    ? input.callbackAt
      ? new Date(input.callbackAt)
      : nextCallingWeekday(now)
    : null;
  if (callbackAt && callbackAt <= now)
    throw new Error("Choose a callback time in the future.");
  return {
    attempts,
    review,
    nextKind,
    callbackAt,
    nextStep:
      input.disposition === "interested" && input.nextStep !== "call"
        ? input.nextStep
        : null,
  };
}
