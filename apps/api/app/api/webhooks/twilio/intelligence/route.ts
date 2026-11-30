import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyTwilioWebhookRequest } from "@/lib/twilio-webhook-auth";
import { receiveIntelligenceAlertStatus } from "@/lib/lead-intelligence/alerts";
import { TwilioWebhookError } from "@/lib/lead-intelligence/sms-provider";
export async function POST(request: NextRequest) {
  const verified = await verifyTwilioWebhookRequest(request);
  if (!verified.ok) return verified.response;
  const id = z
    .string()
    .uuid()
    .safeParse(request.nextUrl.searchParams.get("alertId"));
  if (!id.success)
    return NextResponse.json({ error: "Invalid alert" }, { status: 400 });
  const fields: Record<string, string> = {};
  verified.formData.forEach((v, k) => {
    if (typeof v === "string") fields[k] = v;
  });
  try {
    const found = await receiveIntelligenceAlertStatus(id.data, fields);
    return NextResponse.json({ ok: found }, { status: found ? 200 : 404 });
  } catch (error) {
    return NextResponse.json(
      { error: "Alert callback could not be verified" },
      { status: error instanceof TwilioWebhookError ? error.status : 503 },
    );
  }
}
