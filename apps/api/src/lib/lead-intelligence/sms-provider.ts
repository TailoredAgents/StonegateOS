import {
  createTwilioProviderMessage,
  fetchTwilioProviderMessage,
  inspectTwilioProviderConfiguration,
  getTwilioProviderSenderNumber,
} from "@/lib/twilio-provider";
import { getTwilioWebhookPublicBaseUrl } from "@/lib/twilio-webhook-auth";
import { messageCostMicros } from "./message-cost";
export const TWILIO_MESSAGE_SID = /^SM[0-9a-f]{32}$/i;
export function getTwilioConfiguration() {
  const base =
    process.env["LEAD_INTELLIGENCE_REVIEW_ORIGIN"] ||
    process.env["NEXT_PUBLIC_SITE_URL"] ||
    "https://stonegatejunkremoval.com";
  let callbackReady = false;
  try {
    getTwilioWebhookPublicBaseUrl();
    callbackReady = true;
  } catch {
    /* shown in configuration */
  }
  const ready = inspectTwilioProviderConfiguration(process.env).ok;
  return {
    ready,
    enabled:
      ready &&
      callbackReady &&
      process.env["TEAM_KILL_EXTERNAL_SENDS"] !== "true",
    accountSid: process.env["TWILIO_ACCOUNT_SID"] || "",
    phoneNumber: getTwilioProviderSenderNumber() || "",
    baseUrl: new URL(base).origin,
  };
}
export class TwilioProviderError extends Error {
  constructor(public outcome: "rejected" | "unknown") {
    super("SMS provider outcome requires review");
  }
}
export class TwilioWebhookError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function createSms(input: {
  from: string;
  to: string;
  text: string;
  attemptId: string;
}) {
  const r = await createTwilioProviderMessage({
    to: input.to,
    body: input.text,
    intelligenceAlertId: input.attemptId,
  });
  if (!r.ok)
    throw new TwilioProviderError(
      r.certainty === "uncertain" ? "unknown" : "rejected",
    );
  return {
    sid: r.messageSid,
    accountSid: getTwilioConfiguration().accountSid,
    from: input.from,
    to: input.to,
    status: "accepted",
  };
}
export async function fetchSms(sid: string) {
  const r = await fetchTwilioProviderMessage(sid);
  if (!r.ok) throw Error("SMS lookup unavailable");
  return r;
}
export async function fetchSmsCost(sid: string) {
  const r = await fetchSms(sid);
  return { ...r, costMicros: messageCostMicros(r.price, r.currency) };
}
