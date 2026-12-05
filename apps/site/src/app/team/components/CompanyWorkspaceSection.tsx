import {
  hasTeamPermission,
  requireCurrentTeamPrincipal,
} from "@/lib/team-principal";
import { CompanyWorkspace } from "../../mobile/MobileLazyScreens";
export async function CompanyWorkspaceSection({
  mobile = false,
}: {
  mobile?: boolean;
}) {
  const principal = await requireCurrentTeamPrincipal();
  if (!hasTeamPermission(principal, "partners.accounts.read"))
    return <p role="alert">You do not have access to companies.</p>;
  return (
    <CompanyWorkspace
      memberId={principal.memberId}
      mobile={mobile}
      access={{
        book: hasTeamPermission(principal, "bookings.manage"),
        quote: hasTeamPermission(principal, "quotes.write"),
        jobs: hasTeamPermission(principal, "appointments.read"),
        billing: hasTeamPermission(principal, "partners.commercial.read"),
        people:
          hasTeamPermission(principal, "partners.memberships.read") ||
          hasTeamPermission(principal, "partners.invitations.read"),
        calls:
          hasTeamPermission(principal, "outbound.read") &&
          hasTeamPermission(principal, "outbound.write"),
        manage: hasTeamPermission(principal, "partners.accounts.manage"),
        contacts: hasTeamPermission(principal, "contacts.write"),
        messages: hasTeamPermission(principal, "messages.write"),
        invite: hasTeamPermission(principal, "partners.invitations.send"),
        rates: hasTeamPermission(principal, "partners.rates"),
        readRates: hasTeamPermission(principal, "partners.rates"),
        configureBilling: hasTeamPermission(
          principal,
          "partners.commercial.manage",
        ),
      }}
    />
  );
}
