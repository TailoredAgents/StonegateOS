import {
  hasTeamPermission,
  requireCurrentTeamPrincipal,
} from "@/lib/team-principal";
import { isStaffDailyWorkflowEnabled } from "@/lib/staff-daily-workflow";
import { callAdminApiAs } from "../team/lib/api";
import { MobileCustomers, type MobileCustomerPage } from "./MobileCustomers";

/** Render the first customer page with the screen, without a hydration/fetch waterfall. */
export async function MobileCustomersSection({
  initialQuery,
  restoreOffset,
}: {
  initialQuery: string;
  restoreOffset: number;
}) {
  const principal = await requireCurrentTeamPrincipal();
  let initialPage: MobileCustomerPage | undefined;
  // Keep the existing paginated restoration and permission-error behavior.
  if (restoreOffset === 0 && hasTeamPermission(principal, "contacts.read")) {
    const params = new URLSearchParams({ limit: "25", offset: "0" });
    if (initialQuery.trim()) params.set("q", initialQuery.trim());
    if (isStaffDailyWorkflowEnabled()) params.set("scope", "customers");
    try {
      const response = await callAdminApiAs(
        principal,
        `/api/admin/contacts?${params}`,
      );
      const payload = response.ok
        ? ((await response.json()) as MobileCustomerPage)
        : null;
      if (Array.isArray(payload?.contacts)) initialPage = payload;
    } catch {
      // The client retains its existing error and retry controls.
    }
  }
  return (
    <MobileCustomers
      initialQuery={initialQuery}
      restoreOffset={restoreOffset}
      initialPage={initialPage}
    />
  );
}
