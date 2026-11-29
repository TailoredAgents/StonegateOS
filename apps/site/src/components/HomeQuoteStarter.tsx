"use client";

import {
  ArrowRight,
  Box,
  Check,
  MessageSquare,
  MoreHorizontal,
  Phone,
  Sofa,
  WashingMachine,
} from "lucide-react";
import { trackWebEvent } from "@/lib/web-analytics";
import { readConsentedUtm, useUTM } from "@/lib/use-utm";
import { isAnalyticsAllowed, isPublicTrackingPath } from "@/lib/cookie-consent";
import styles from "./HomePage.module.css";

const choices = [
  { value: "furniture", label: "Furniture", icon: Sofa },
  { value: "appliances", label: "Appliances", icon: WashingMachine },
  { value: "general_junk", label: "Cleanout", icon: Box },
  { value: "other", label: "Something else", icon: MoreHorizontal },
] as const;

// Retain the existing hero GA event labels for comparison with the old homepage.
function trackHeroEvent(type: "schedule" | "call" | "text") {
  const gaId = process.env["NEXT_PUBLIC_GA4_ID"]?.trim();
  if (
    typeof window === "undefined" ||
    !isAnalyticsAllowed() ||
    !isPublicTrackingPath(window.location.pathname) ||
    !gaId ||
    !/^G-[A-Z0-9]+$/u.test(gaId) ||
    gaId === "G-E2ETEST"
  )
    return;
  try {
    window.gtag?.("event", "click", {
      event_category: "hero",
      event_label: `hero_${type}_cta`,
      send_to: gaId,
    });
  } catch {
    /* Analytics must not block the customer action. */
  }
}

export function HomeContactLinks({
  phoneE164,
  phoneDisplay,
}: {
  phoneE164: string;
  phoneDisplay: string;
}) {
  return (
    <div className={styles["contactLinks"]}>
      <a
        href={`tel:${phoneE164}`}
        data-cta="hero-call"
        onClick={() => trackHeroEvent("call")}
      >
        <Phone size={15} aria-hidden="true" />
        {phoneDisplay}
      </a>
      <a
        href={`sms:${phoneE164}`}
        data-cta="hero-text"
        onClick={() => trackHeroEvent("text")}
      >
        <MessageSquare size={15} aria-hidden="true" />
        Text the crew
      </a>
    </div>
  );
}

export function HomeQuoteStarter() {
  // Preserve the same consent-gated attribution capture as the former inline form.
  useUTM();
  return (
    <form
      action="/book"
      method="get"
      className={styles["starter"]}
      id="schedule-estimate"
      onSubmit={(event) => {
        readConsentedUtm();
        trackHeroEvent("schedule");
        const pickup = new FormData(event.currentTarget).get("pickup");
        trackWebEvent({
          event: "cta_click",
          path: "/",
          key: "home_estimate_start",
          meta: { pickup: typeof pickup === "string" ? pickup : "unspecified" },
        });
      }}
    >
      <fieldset>
        <legend>
          <span className={styles["eyebrow"]}>Let’s get started</span>
          <span className={styles["starterTitle"]}>What needs to go?</span>
        </legend>
        <div className={styles["choices"]}>
          {choices.map(({ value, label, icon: Icon }) => (
            <label key={value} className={styles["choice"]}>
              <input type="radio" name="pickup" value={value} />
              <span className={styles["choiceFace"]}>
                <Icon size={25} strokeWidth={1.5} aria-hidden="true" />
                <span>{label}</span>
                <Check
                  className={styles["choiceCheck"]}
                  size={17}
                  aria-hidden="true"
                />
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit" className={styles["primaryAction"]}>
        Continue to estimate <ArrowRight size={18} aria-hidden="true" />
      </button>
      <p className={styles["starterNote"]}>
        A few details next. Final price confirmed before loading.
      </p>
    </form>
  );
}
