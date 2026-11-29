import { proxyMobileAppointmentRequest } from "@/app/api/mobile/lib/appointment-proxy";

export async function GET(request: Request): Promise<Response> {
  return proxyMobileAppointmentRequest(
    request,
    `/api/admin/payments/received${new URL(request.url).search}`,
    { permission: "payments.manage" },
  );
}
