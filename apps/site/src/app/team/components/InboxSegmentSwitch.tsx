"use client";
import * as React from "react";
import Link from "next/link";
import type { Route } from "next";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
export function InboxSegmentSwitch({
  segment,
  employeeId,
  mobile = false,
  counts,
}: {
  segment: string;
  employeeId: string;
  mobile?: boolean;
  counts?: { residential: number; partners: number; unassigned: number };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  function href(next: string) {
    const p = new URLSearchParams();
    if (mobile) p.set("screen", "inbox");
    p.set("segment", next);
    return `${mobile ? "/mobile" : "/team/inbox"}?${p}`;
  }
  React.useEffect(() => {
    if (segment === "residential" || segment === "partners")
      document.cookie = `stonegate-inbox-${employeeId}=${segment}; Path=/; Max-Age=31536000; SameSite=Lax`;
    try {
      if (!params.get("threadId"))
        sessionStorage.setItem(
          `stonegate:inbox-view:${employeeId}:${mobile}:${segment}`,
          `${pathname}?${params.toString()}`,
        );
    } catch {
      /* Storage may be unavailable in private browsing. */
    }
  }, [segment, employeeId, mobile, pathname, params]);
  function switchTo(event: React.MouseEvent<HTMLAnchorElement>, next: string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    let destination = href(next);
    try {
      const remembered = sessionStorage.getItem(
        `stonegate:inbox-view:${employeeId}:${mobile}:${next}`,
      );
      if (remembered?.startsWith(mobile ? "/mobile?" : "/team/inbox?")) {
        const url = new URL(remembered, window.location.origin);
        url.searchParams.set("segment", next);
        destination = `${url.pathname}${url.search}`;
      }
    } catch {
      /* Storage may be unavailable in private browsing. */
    }
    router.push(destination as Route, { scroll: false });
  }
  return (
    <div className="px-3 pt-3">
      <nav
        aria-label="Inbox type"
        className="grid grid-cols-2 gap-1 rounded-xl bg-slate-400/10 p-1"
      >
        {["residential", "partners"].map((key) => (
          <Link
            key={key}
            href={href(key) as Route}
            onClick={(e) => switchTo(e, key)}
            aria-current={segment === key ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 ${segment === key ? "bg-[color:var(--team-card)] shadow-sm" : "opacity-65 hover:opacity-100"}`}
          >
            {key === "partners" ? "Partners" : "Residential"}
            {(counts?.[key as "residential" | "partners"] ?? 0) > 0 ? (
              <span className="rounded-full bg-slate-400/15 px-1.5 text-xs">
                {counts![key as "residential" | "partners"]}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
      {(counts?.unassigned ?? 0) > 0 || segment === "unassigned" ? (
        <Link
          href={href("unassigned") as Route}
          className="mt-1 flex min-h-11 items-center px-2 text-sm underline underline-offset-4"
        >
          Unassigned conversations
          {counts?.unassigned ? ` · ${counts.unassigned}` : ""}
        </Link>
      ) : null}
    </div>
  );
}
