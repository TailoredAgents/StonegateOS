"use client";
import React from "react";
import { StaffQuoteForm } from "./StaffQuoteForm";
import { createInboxQuoteAction } from "../actions";
import type { CustomerWorkspace } from "../lib/customer-workspace";
import { TEAM_INPUT_COMPACT, teamButtonClass } from "./team-ui";

export function StaffQuoteLauncher({
  initialContactId,
  services,
  zones,
}: {
  initialContactId?: string;
  services: React.ComponentProps<typeof StaffQuoteForm>["services"];
  zones: React.ComponentProps<typeof StaffQuoteForm>["zones"];
}) {
  const [selected, setSelected] = React.useState(initialContactId ?? "");
  const [query, setQuery] = React.useState("");
  const [customers, setCustomers] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [workspace, setWorkspace] = React.useState<CustomerWorkspace | null>(
    null,
  );
  const [notice, setNotice] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setWorkspace(null);
    setNotice("");
    setSaved(false);
    fetch(
      `/api/team/contacts/workspace?contactId=${encodeURIComponent(selected)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const data = (await response.json()) as CustomerWorkspace | null;
        if (!response.ok || !data?.ok || data.contact?.id !== selected)
          throw new Error();
        setWorkspace(data);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setNotice(
            "Customer details could not load. Choose the customer again to retry.",
          );
      });
    return () => controller.abort();
  }, [selected, attempt]);
  async function search(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(
        `/api/team/contacts?purpose=quote&q=${encodeURIComponent(query)}&limit=20`,
        { cache: "no-store" },
      );
      const data = (await response.json()) as {
        contacts?: Array<Record<string, unknown>>;
      } | null;
      if (!response.ok || !Array.isArray(data?.contacts)) throw new Error();
      setCustomers(
        data.contacts.flatMap((contact) => {
          if (!contact || typeof contact["id"] !== "string") return [];
          const value = (key: string) =>
            typeof contact[key] === "string" ? contact[key] : "";
          return [
            {
              id: contact["id"],
              name:
                value("name") ||
                [value("firstName"), value("lastName")]
                  .filter(Boolean)
                  .join(" ") ||
                value("phoneE164") ||
                value("email") ||
                "Customer",
            },
          ];
        }),
      );
    } catch {
      setNotice("Customer search could not load. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4 text-[color:var(--team-text)]">
      <form onSubmit={(event) => void search(event)} className="flex gap-2">
        <input
          aria-label="Find a customer for this quote"
          placeholder="Customer name, phone, or email"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className={TEAM_INPUT_COMPACT + " min-w-0 flex-1"}
        />
        <button disabled={busy} className={teamButtonClass("secondary", "sm")}>
          Search
        </button>
      </form>
      {customers.length ? (
        <div className="flex flex-col gap-2">
          {customers.map((customer) => (
            <button
              key={customer.id}
              type="button"
              className={teamButtonClass(
                selected === customer.id ? "primary" : "secondary",
                "sm",
              )}
              onClick={() => {
                setSelected(customer.id);
                setAttempt((value) => value + 1);
              }}
            >
              {customer.name}
            </button>
          ))}
        </div>
      ) : null}
      {workspace ? (
        <h3 className="font-semibold">
          Quote for{" "}
          {workspace.contact["name"] || workspace.contact.phone || "Customer"}
        </h3>
      ) : selected && !notice ? (
        <p role="status">Loading customer…</p>
      ) : null}
      {notice ? (
        <p role="status" className="whitespace-pre-wrap text-sm">
          {notice}
        </p>
      ) : null}
      {workspace && !saved ? (
        <StaffQuoteForm
          key={selected}
          workspace={workspace}
          services={services}
          zones={zones}
          isPending={busy}
          onSubmit={(form) => {
            setBusy(true);
            void createInboxQuoteAction(form)
              .then((result) => {
                setNotice(
                  result.ok
                    ? `Quote saved. ${result.draftText ?? "Open the saved quote to review and send it."}`
                    : (result.error ??
                        "Could not save. Your entries are still here."),
                );
                setSaved(result.ok);
              })
              .catch(() =>
                setNotice(
                  "Could not confirm the result. Retry with the same form to recover it.",
                ),
              )
              .finally(() => setBusy(false));
          }}
        />
      ) : null}
    </div>
  );
}
