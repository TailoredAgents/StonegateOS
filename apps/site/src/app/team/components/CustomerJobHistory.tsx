"use client";
import React from "react";
import Link from "next/link";
import type { Route } from "next";
import type { CustomerWorkspace } from "../lib/customer-workspace";
import { formatCalendarDayKey } from "../lib/calendar-time";
import { mobileBookingHref } from "../../mobile/lib/booking-presentation";

export function CustomerJobHistory({
  contactId,
  mobile = true,
}: {
  contactId: string;
  mobile?: boolean;
}) {
  const [data, setData] = React.useState<CustomerWorkspace | null>(null);
  const [error, setError] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(false);
    fetch(
      `/api/team/contacts/workspace?contactId=${encodeURIComponent(contactId)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const result = (await response.json()) as CustomerWorkspace | null;
        if (!response.ok || !result?.ok || result.contact?.id !== contactId)
          throw new Error();
        setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [contactId, attempt]);
  return (
    <section className="mt-4 space-y-2" aria-label="Customer jobs and quotes">
      <h3 className="font-semibold">Jobs and quotes</h3>
      {error ? (
        <button
          type="button"
          className="min-h-11 underline"
          onClick={() => setAttempt((value) => value + 1)}
        >
          History could not load. Retry
        </button>
      ) : !data ? (
        <p role="status">Loading history…</p>
      ) : (
        <>
          {(data.appointments ?? data.upcomingAppointments).map(
            (appointment) => {
              const day = appointment.startAt
                ? formatCalendarDayKey(new Date(appointment.startAt))
                : "";
              const href = mobile
                ? mobileBookingHref("calendar", day, appointment.id)
                : `/team/calendar?cal=${day}&calView=day&eventId=db%3A${appointment.id}`;
              return (
                <Link
                  key={appointment.id}
                  href={href as Route}
                  className="block min-h-11 rounded-lg border border-[color:var(--team-border)] p-3 text-sm"
                >
                  {appointment.startAt
                    ? new Intl.DateTimeFormat("en-US", {
                        timeZone: "America/New_York",
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(appointment.startAt))
                    : "Date pending"}{" "}
                  · {appointment.status ?? "Appointment"}
                  <span className="block font-semibold">View job</span>
                </Link>
              );
            },
          )}
          {data.quotes.map((quote) => (
            <Link
              key={quote.id}
              href={
                (quote.shareToken
                  ? `/quote/${quote.shareToken}?preview=1`
                  : mobile
                    ? "/mobile?screen=quotes"
                    : "/team/quotes/manage") as Route
              }
              className="block min-h-11 rounded-lg border border-[color:var(--team-border)] p-3 text-sm"
            >
              {quote.quoteNumber ?? "Quote"} ·{" "}
              {quote.displayStatus ?? quote.status}
            </Link>
          ))}
          {!data.appointments?.length &&
          !data.upcomingAppointments.length &&
          !data.quotes.length ? (
            <p className="text-sm">No saved jobs or quotes.</p>
          ) : null}
        </>
      )}
    </section>
  );
}
