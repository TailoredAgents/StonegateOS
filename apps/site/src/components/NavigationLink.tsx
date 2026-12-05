"use client";

import Link, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";

function NavigationFeedback() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span
      data-navigation-pending
      className="pointer-events-none absolute inset-0 rounded-[inherit] ring-2 ring-inset ring-cyan-300"
    >
      <span
        aria-hidden="true"
        className="absolute right-1 top-1 h-3 w-3 animate-spin rounded-full border-2 border-cyan-300 border-t-transparent motion-reduce:animate-none"
      />
      <span role="status" className="sr-only">
        Loading…
      </span>
    </span>
  ) : null;
}

/** Keep normal Next navigation, history and modified clicks, with immediate feedback. */
export function NavigationLink({
  children,
  className,
  ...props
}: ComponentProps<typeof Link>) {
  return (
    <Link {...props} className={`relative ${className ?? ""}`}>
      {children}
      {typeof props.href === "string" && props.href.startsWith("/mobile") ? (
        <NavigationFeedback />
      ) : null}
    </Link>
  );
}
