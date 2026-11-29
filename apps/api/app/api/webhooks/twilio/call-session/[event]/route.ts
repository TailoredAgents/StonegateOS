import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { verifyTwilioWebhookRequest } from "@/lib/twilio-webhook-auth";
import {
  callingAgentTwiml,
  callingCustomerTwiml,
  callingStatus,
  callingRecording,
} from "@/lib/outbound-call-webhooks";
export const dynamic = "force-dynamic";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ event: string }> },
) {
  const verified = await verifyTwilioWebhookRequest(request);
  if (!verified.ok) return verified.response;
  const { event } = await params,
    form = verified.formData;
  const key =
    request.nextUrl.searchParams.get("requestKey") ??
    (typeof form.get("requestKey") === "string"
      ? (form.get("requestKey") as string)
      : "");
  const leg = request.nextUrl.searchParams.get("leg") ?? "agent";
  if (
    !z.string().uuid().safeParse(key).success ||
    !["agent", "customer"].includes(leg)
  )
    return new NextResponse("Invalid callback", { status: 400 });
  try {
    if (event === "agent" || event === "customer") {
      const xml =
        event === "agent"
          ? await callingAgentTwiml(key, form)
          : await callingCustomerTwiml(key, form);
      return new NextResponse(xml, { headers: { "Content-Type": "text/xml" } });
    }
    if (event === "status") await callingStatus(key, leg, form);
    else if (event === "recording" && leg === "customer")
      await callingRecording(key, form);
    else return new NextResponse(null, { status: 404 });
    return new NextResponse(null, { status: 204 });
  } catch {
    return new NextResponse("Callback could not be applied", { status: 503 });
  }
}
