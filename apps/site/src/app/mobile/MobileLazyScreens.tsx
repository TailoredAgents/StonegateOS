"use client";

import dynamic from "next/dynamic";

function LoadingScreen() {
  return (
    <p role="status" className="p-4 text-sm text-slate-300">
      Loading…
    </p>
  );
}

// A client boundary lets Next load only the tools the current screen uses.
export const CallsWorkspace = dynamic(
  () =>
    import("@/components/calls/CallsWorkspace").then(
      (module) => module.CallsWorkspace,
    ),
  { loading: LoadingScreen },
);
export const MobileSpendV2 = dynamic(
  () => import("./MobileSpendV2").then((module) => module.MobileSpendV2),
  { loading: LoadingScreen },
);
export const MobileAppointmentDetail = dynamic(
  () =>
    import("./MobileAppointmentDetail").then(
      (module) => module.MobileAppointmentDetail,
    ),
  { loading: LoadingScreen },
);
export const CompanyWorkspace = dynamic(
  () =>
    import("../team/components/CompanyWorkspace").then(
      (module) => module.CompanyWorkspace,
    ),
  { loading: LoadingScreen },
);
