import { getPublicCompanyProfile } from "@/lib/company";
import { PartnerPublicShell } from "../components/PartnerPublicShell";
import { PartnerProductAnalyticsClient } from "../components/PartnerProductAnalyticsClient";
import "../../customer-theme.css";

export default function PartnerPublicLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="customer-theme">
      <PartnerProductAnalyticsClient />
      <PartnerPublicShell company={getPublicCompanyProfile()}>
        {children}
      </PartnerPublicShell>
    </div>
  );
}
