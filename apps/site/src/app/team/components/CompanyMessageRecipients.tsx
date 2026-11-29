"use client";
import * as React from "react";
import { responseMessage, caughtMessage } from "../lib/response-detail";
import { readCompanyItems } from "../lib/company-response";
import Link from "next/link";
import type { Route } from "next";
import { TeamWorkflowDrawer } from "./TeamWorkflowDrawer";
import { TEAM_INPUT_COMPACT, teamButtonClass } from "./team-ui";
type Company = {
  id: string;
  name: string;
  contacts: Array<{
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
  }>;
};
export function CompanyMessageRecipients({
  href,
  onClose,
}: {
  href: string;
  onClose: () => void;
}) {
  const [query, setQuery] = React.useState("");
  const [items, setItems] = React.useState<Company[]>([]);
  const [company, setCompany] = React.useState<Company | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError("");
      fetch(`/api/team/companies?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (r) => {
          const p: unknown = await r.json();
          if (!r.ok)
            throw new Error(
              responseMessage(p, "Companies could not be loaded."),
            );
          if (!controller.signal.aborted) setItems(readCompanyItems(p));
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(caughtMessage(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  async function choose(id: string) {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/team/companies?accountId=${id}`, {
        cache: "no-store",
      });
      const payload: unknown = await response.json();
      const items = readCompanyItems(payload);
      if (!response.ok || !items[0])
        throw new Error(
          responseMessage(payload, "Contacts could not be loaded."),
        );
      setCompany(items[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <TeamWorkflowDrawer title="New partner message" onClose={onClose}>
      {company ? (
        <>
          <button
            className={teamButtonClass("secondary", "sm")}
            onClick={() => setCompany(null)}
          >
            ← Companies
          </button>
          <h3 className="mt-4 font-semibold">{company.name}</h3>
          <ul className="mt-3 divide-y divide-[color:var(--team-border)]">
            {company.contacts.map((contact) => (
              <li key={contact.id} className="py-3">
                <p className="font-medium">{contact.name}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {(["sms", "email"] as const)
                    .filter((channel) =>
                      channel === "sms" ? contact.phone : contact.email,
                    )
                    .map((channel) => {
                      const url = new URL(href, "https://inbox.invalid");
                      [
                        "threadId",
                        "inbox_message_cursor",
                        "inbox_message_limit",
                      ].forEach((key) => url.searchParams.delete(key));
                      url.searchParams.set("segment", "partners");
                      url.searchParams.set("accountId", company.id);
                      url.searchParams.set("contactId", contact.id);
                      url.searchParams.set("channel", channel);
                      return (
                        <Link
                          key={channel}
                          className={teamButtonClass("secondary", "sm")}
                          onClick={onClose}
                          href={`${url.pathname}${url.search}` as Route}
                        >
                          {channel === "sms" ? "Text message" : "Email"}
                        </Link>
                      );
                    })}
                  {!contact.phone && !contact.email ? (
                    <p className="text-sm opacity-65">
                      Add a phone or email in the company record.
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {!company.contacts.length ? (
            <p className="my-4 text-sm">
              Add a contact to start a conversation.
            </p>
          ) : null}
          <Link
            className="inline-flex min-h-11 items-center text-sm underline"
            href={
              `${href.startsWith("/mobile") ? "/mobile?screen=partners&companyId=" : "/team/partners?p_admin=accounts&p_company="}${company.id}` as Route
            }
          >
            Open company record
          </Link>
        </>
      ) : (
        <>
          <label className="block text-sm">
            Find a company
            <input
              autoFocus
              className={`${TEAM_INPUT_COMPACT} mt-1 w-full`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Company, contact, phone or email"
            />
          </label>
          <ul className="mt-4 divide-y divide-[color:var(--team-border)]">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  disabled={loading}
                  onClick={() => void choose(item.id)}
                  className="min-h-14 w-full py-3 text-left text-sm font-semibold"
                >
                  {item.name}
                </button>
              </li>
            ))}
          </ul>
          {!loading && !items.length ? (
            <p className="my-4 text-sm opacity-65">No matching companies.</p>
          ) : null}
          <Link
            className="inline-flex min-h-11 items-center text-sm underline"
            href={
              (href.startsWith("/mobile")
                ? "/mobile?screen=partners&p_setup=create"
                : "/team/partners?p_admin=accounts&p_setup=create") as Route
            }
          >
            Add company
          </Link>
        </>
      )}
      {loading ? (
        <p role="status" className="mt-3 text-sm opacity-65">
          Loading…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-rose-600">
          {error}
        </p>
      ) : null}
    </TeamWorkflowDrawer>
  );
}
