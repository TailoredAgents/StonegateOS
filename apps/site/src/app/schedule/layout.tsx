import type { ReactNode } from "react";
import "../customer-theme.css";

export default function ScheduleLayout({ children }: { children: ReactNode }) {
  // Scheduling handoffs can contain private request identifiers in the URL.
  return <div className="customer-theme min-h-screen">{children}</div>;
}
