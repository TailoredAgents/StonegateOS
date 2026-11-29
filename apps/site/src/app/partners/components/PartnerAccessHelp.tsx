import { PARTNER_SUPPORT } from "../lib/partner-support";

export function PartnerAccessHelp({ className = "" }: { className?: string }) {
  return (
    <aside
      aria-label="Partner access and help"
      className={`text-sm leading-6 text-slate-600 ${className}`}
    >
      <p className="font-semibold text-slate-900">Need access or help?</p>
      <div className="mt-1 flex flex-col items-start">
        <a
          href={`mailto:${PARTNER_SUPPORT.email}`}
          aria-label={`Email ${PARTNER_SUPPORT.email}`}
          className="inline-flex min-h-11 max-w-full items-center break-all text-sm font-semibold text-primary-900 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2"
          data-partner-analytics="landing_email_support"
        >
          {PARTNER_SUPPORT.email}
        </a>
        <a
          href={`tel:${PARTNER_SUPPORT.phoneE164}`}
          aria-label={`Call ${PARTNER_SUPPORT.phoneDisplay}`}
          className="inline-flex min-h-11 items-center whitespace-nowrap text-sm font-semibold text-primary-900 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2"
          data-partner-analytics="landing_call_support"
        >
          {PARTNER_SUPPORT.phoneDisplay}
        </a>
      </div>
    </aside>
  );
}
