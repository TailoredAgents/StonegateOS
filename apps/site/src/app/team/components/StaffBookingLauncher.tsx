"use client";
import type { CustomerWorkspace } from "../lib/customer-workspace";
import React from "react";
import { StaffBookingForm } from "./StaffBookingForm";
import { TeamWorkflowDrawer } from "./TeamWorkflowDrawer";
import { teamButtonClass } from "./team-ui";
type Props = React.ComponentProps<typeof StaffBookingForm>;
export function StaffBookingLauncher(
  props: Omit<Props, "properties"> & { properties?: Props["properties"] },
) {
  const [open, setOpen] = React.useState(false);
  const [properties, setProperties] = React.useState<
    Props["properties"] | null
  >(props.properties ?? null);
  const [error, setError] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (!open || props.properties) return;
    const controller = new AbortController();
    setError(false);
    setProperties(null);
    fetch(
      `/api/team/contacts/workspace?contactId=${encodeURIComponent(props.contactId)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const data = (await response.json()) as CustomerWorkspace | null;
        if (
          !response.ok ||
          !data?.ok ||
          data.contact?.id !== props.contactId ||
          !Array.isArray(data.properties)
        )
          throw Error();
        setProperties(data.properties);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [open, props.contactId, props.properties, attempt]);
  return (
    <div>
      <button
        type="button"
        className={teamButtonClass("primary")}
        onClick={() => setOpen(true)}
      >
        Book job
      </button>
      {open ? (
        <TeamWorkflowDrawer title="Book job" onClose={() => setOpen(false)}>
          {error ? (
            <button onClick={() => setAttempt((value) => value + 1)}>
              Customer details could not load. Retry
            </button>
          ) : properties ? (
            <StaffBookingForm {...props} properties={properties} />
          ) : (
            <p role="status">Loading customer…</p>
          )}
        </TeamWorkflowDrawer>
      ) : null}
    </div>
  );
}
