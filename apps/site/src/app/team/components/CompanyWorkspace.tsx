"use client";
import * as React from "react";
import { StaffBookingLauncher } from "./StaffBookingLauncher";
import {
  customerNoteText,
  isImportedNote,
} from "../lib/customer-note-presentation";
import { callingApi } from "@/components/calls/calls-client";
import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  ChevronRight,
  MoreHorizontal,
  Plus,
  Search,
  X,
  Phone,
  MessageSquare,
} from "lucide-react";
import { CompanyFollowUp, COMPANY_FOLLOWUP_EVENT } from "./CompanyFollowUp";
import { openCompanyConversation } from "../actions/company-workspace";
import { PartnerRelationshipSetup } from "./PartnerRelationshipSetup";
import { isTeamMutationSuccessEnvelope } from "../lib/mutation-feedback";

import {
  readCompanyData,
  readCompanyItems,
  type Company,
  type CompanyData,
  type CompanyContact as Contact,
} from "../lib/company-response";
import {
  responseRecord,
  responseMessage,
  caughtMessage,
} from "../lib/response-detail";

type Access = {
  book?: boolean;
  quote?: boolean;
  jobs?: boolean;
  billing?: boolean;
  people?: boolean;
  calls?: boolean;
  manage: boolean;
  contacts: boolean;
  messages: boolean;
  invite: boolean;
  rates: boolean;
  readRates: boolean;
  configureBilling: boolean;
};
const field =
  "mt-1 min-h-11 w-full rounded-xl border border-[color:var(--team-border)] bg-transparent px-3 py-2 text-base outline-offset-2";
const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[color:var(--team-border)] px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";
const primary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#365f72] px-4 py-2 text-sm font-semibold text-white hover:bg-[#294c5d] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50";
function date(value: string | null) {
  return value
    ? new Date(value).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })
    : "";
}
export function CompanyWorkspace({
  mobile = false,
  access,
  memberId,
}: {
  mobile?: boolean;
  access: Access;
  memberId: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const accountId = searchParams.get(mobile ? "companyId" : "p_company") ?? "";
  const query = searchParams.get("company_q") ?? "";
  const offset = Number(searchParams.get("company_offset")) || 0;
  const archived = searchParams.get("company_archived") === "1";
  const [data, setData] = React.useState<CompanyData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [search, setSearch] = React.useState(query);
  const [reload, setReload] = React.useState(0);
  const [form, setForm] = React.useState<
    | "create"
    | "contact"
    | "update"
    | "portal-prepare"
    | "contact-update"
    | "owner"
    | null
  >(searchParams.get("p_setup") === "create" ? "create" : null);
  const [busy, setBusy] = React.useState(false);
  const [formError, setFormError] = React.useState("");
  const [duplicate, setDuplicate] = React.useState<{
    contactId?: string;
    accountId?: string;
  }>({});
  const [linkedContactId, setLinkedContactId] = React.useState("");
  const [editingContact, setEditingContact] = React.useState<Contact | null>(
    null,
  );
  const [note, setNote] = React.useState("");
  const [selectedContact, setSelectedContact] = React.useState("");
  const [portalSetup, setPortalSetup] = React.useState(false);
  const [suggestions, setSuggestions] = React.useState<Company[]>([]);
  const [formName, setFormName] = React.useState("");
  const dialog = React.useRef<HTMLDialogElement>(null);
  const operation = React.useRef<{
    fingerprint: string;
    key: string;
    version?: number;
  } | null>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const company = accountId
    ? data?.items.find((item) => item.id === accountId)
    : undefined;
  const contact =
    company?.contacts.find((c) => c.id === selectedContact) ??
    company?.contacts[0];
  function href(patch: Record<string, string | number | null> = {}) {
    const params = new URLSearchParams(searchParams.toString());
    if (mobile) params.set("screen", "partners");
    else params.set("p_admin", "accounts");
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") params.delete(key);
      else params.set(key, String(value));
    }
    return `${mobile ? "/mobile" : "/team/partners"}?${params}`;
  }
  function companyHref(id: string) {
    return href({
      [mobile ? "companyId" : "p_company"]: id,
      p_company_section: null,
      p_setup: null,
    });
  }
  function inboxHref(threadId: string) {
    return `${mobile ? "/mobile?screen=inbox&" : "/team/inbox?"}segment=partners&threadId=${threadId}`;
  }
  const refresh = () => setReload((n) => n + 1);
  React.useEffect(() => {
    setSearch(query);
  }, [query]);
  React.useEffect(() => {
    const update = () => refresh();
    window.addEventListener("focus", update);
    window.addEventListener(COMPANY_FOLLOWUP_EVENT, update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener(COMPANY_FOLLOWUP_EVENT, update);
    };
  }, []);
  React.useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      q: accountId ? "" : query,
      offset: String(accountId ? 0 : offset),
      archived: archived ? "1" : "0",
    });
    if (accountId) params.set("accountId", accountId);
    fetch(`/api/team/companies?${params}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const raw: unknown = await response.json();
        if (!response.ok)
          throw new Error(
            responseMessage(raw, "Companies could not be loaded."),
          );
        const payload = readCompanyData(raw);
        if (
          accountId &&
          !payload.items.some((item: Company) => item.id === accountId)
        )
          throw new Error(
            "This company could not be loaded. No other company has been opened in its place.",
          );
        if (!controller.signal.aborted) setData(payload);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(caughtMessage(e, "Companies could not be loaded."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [accountId, query, offset, archived, reload]);
  React.useEffect(() => {
    setSelectedContact("");
    setPortalSetup(false);
    setNote("");
  }, [accountId]);
  React.useEffect(() => {
    if (!form) return;
    const fit = () => {
      if (!dialog.current) return;
      const height = window.visualViewport?.height ?? innerHeight;
      dialog.current.style.maxHeight = `${height}px`;
      if (innerWidth < 640) dialog.current.style.height = `${height}px`;
    };
    const reveal = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && dialog.current?.contains(active))
        requestAnimationFrame(() =>
          active.scrollIntoView({ block: "nearest" }),
        );
    };
    fit();
    window.visualViewport?.addEventListener("resize", fit);
    dialog.current?.addEventListener("focusin", reveal);
    const element = dialog.current;
    return () => {
      window.visualViewport?.removeEventListener("resize", fit);
      element?.removeEventListener("focusin", reveal);
    };
  }, [form]);
  React.useEffect(() => {
    if (form) {
      dialog.current?.showModal();
      setFormError("");
      setDuplicate({});
      setLinkedContactId("");
      setFormName(form === "update" ? (company?.name ?? "") : "");
    } else dialog.current?.close();
  }, [form]);
  React.useEffect(() => {
    if (form !== "create" || formName.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/team/companies?q=${encodeURIComponent(formName.trim())}`, {
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok) throw new Error("Company suggestions unavailable");
          const items = readCompanyItems(await r.json());
          if (!controller.signal.aborted) setSuggestions(items.slice(0, 3));
        })
        .catch(() => {});
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [formName, form]);
  React.useEffect(() => {
    if (!loading && !accountId && listRef.current) {
      try {
        window.scrollTo(
          0,
          Number(
            sessionStorage.getItem(
              `companies:${memberId}:${mobile}:${query}:${offset}:${archived}`,
            ) ?? 0,
          ),
        );
      } catch {
        /* Storage may be unavailable in private browsing. */
      }
    }
  }, [loading, accountId, query, offset, archived, mobile, memberId]);
  function rememberScroll() {
    try {
      sessionStorage.setItem(
        `companies:${memberId}:${mobile}:${query}:${offset}:${archived}`,
        String(window.scrollY),
      );
    } catch {
      /* Storage may be unavailable in private browsing. */
    }
  }
  async function mutate(body: Record<string, unknown>) {
    const payload = {
      ...body,
      ...(body["action"] !== "create" ? { accountId } : {}),
    };
    const fingerprint = JSON.stringify(payload);
    if (operation.current?.fingerprint !== fingerprint)
      operation.current = {
        fingerprint,
        key: crypto.randomUUID(),
        version: company?.revision,
      };
    const response = await fetch("/api/team/companies", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": operation.current.key,
        ...(operation.current.version
          ? { "If-Match": `"${operation.current.version}"` }
          : {}),
      },
      body: JSON.stringify(payload),
    });
    const result: unknown = await response.json();
    if (
      !response.ok ||
      !isTeamMutationSuccessEnvelope<{ accountId: string }>(result)
    ) {
      const fields = responseRecord(responseRecord(result)["fieldErrors"]);
      if (fields["version"]) {
        operation.current = null;
        refresh();
      }
      setDuplicate({
        contactId:
          typeof fields["existingContactId"] === "string"
            ? fields["existingContactId"]
            : undefined,
        accountId:
          typeof fields["existingAccountId"] === "string"
            ? fields["existingAccountId"]
            : undefined,
      });
      throw new Error(
        responseMessage(
          result,
          "This change could not be confirmed. Please retry.",
        ),
      );
    }
    operation.current = null;
    return result.data;
  }
  async function action(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await mutate(body);
      if (body["action"] === "note") setNote("");
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  async function saveForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFormError("");
    const values: Record<string, string> = {};
    new FormData(event.currentTarget).forEach((value, key) => {
      if (typeof value === "string") values[key] = value;
    });
    try {
      const result = await mutate({
        action: form === "owner" ? "update" : form,
        ...values,
        ...(form === "owner" ? { ownerId: values["ownerId"] || null } : {}),
        ...(form === "contact-update" && editingContact
          ? {
              contactId: editingContact.id,
              contactVersion: editingContact.updatedAt,
            }
          : {}),
        ...(linkedContactId ? { contactId: linkedContactId } : {}),
      });
      const setup = form === "portal-prepare";
      setForm(null);
      if (form === "create")
        router.push(companyHref(result.accountId) as Route);
      else refresh();
      if (setup) setPortalSetup(true);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  async function message() {
    if (!company || !contact) return;
    setBusy(true);
    setError("");
    try {
      const result = await openCompanyConversation(
        company.id,
        contact.id,
        contact.phone ? "sms" : "email",
      );
      if (result.threadId) router.push(inboxHref(result.threadId) as Route);
      else setError(result.error ?? "Please retry.");
    } catch {
      setError("The conversation could not be opened. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      data-company-workspace
      aria-label="Companies"
      style={
        mobile
          ? ({
              "--team-card": "#0f172a",
              "--team-text": "#f1f5f9",
              "--team-surface-muted": "#1e293b",
              "--team-border": "#334155",
            } as React.CSSProperties)
          : undefined
      }
      className={`min-w-0 ${mobile ? "text-slate-100" : "text-[color:var(--team-text)]"}`}
    >
      <header className="mb-5 flex items-center justify-between gap-3">
        <div>
          {accountId ? (
            <Link
              href={
                href({
                  [mobile ? "companyId" : "p_company"]: null,
                  p_company_section: null,
                }) as Route
              }
              className="inline-flex min-h-11 items-center gap-2 text-sm"
            >
              <ArrowLeft size={16} />
              Companies
            </Link>
          ) : (
            <h1 className="text-2xl font-semibold tracking-tight">
              {archived ? "Archived companies" : "Companies"}
            </h1>
          )}
        </div>
        {!accountId && access.manage ? (
          <button className={primary} onClick={() => setForm("create")}>
            <Plus size={17} />
            Add company
          </button>
        ) : null}
      </header>
      {error ? (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-rose-400/40 p-4 text-sm"
        >
          {error}{" "}
          <button className="ml-2 min-h-11 underline" onClick={refresh}>
            Retry
          </button>
        </div>
      ) : null}
      {!accountId ? (
        <>
          <div className="mb-4 flex items-center gap-2">
            <form
              className="flex min-w-0 flex-1 items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                router.push(
                  href({ company_q: search, company_offset: null }) as Route,
                );
              }}
            >
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">Search companies or contacts</span>
                <Search
                  className="absolute left-3 top-3.5 opacity-50"
                  size={18}
                />
                <input
                  className={`${field} !mt-0 pl-10`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search companies or contacts"
                  type="search"
                />
              </label>
              <button className="sr-only" type="submit">
                Search
              </button>
            </form>
            <details className="relative">
              <summary
                aria-label="Company list options"
                className={`${button} list-none cursor-pointer px-3`}
              >
                <MoreHorizontal size={20} />
              </summary>
              <Link
                className="absolute right-0 z-10 mt-2 w-48 rounded-xl border border-[color:var(--team-border)] bg-[color:var(--team-card)] p-4 text-sm text-[color:var(--team-text)] shadow-lg"
                href={
                  href({
                    company_archived: archived ? null : "1",
                    company_offset: null,
                  }) as Route
                }
              >
                {archived ? "Current companies" : "Archived companies"}
              </Link>
            </details>
          </div>
          <div
            ref={listRef}
            className="overflow-hidden rounded-2xl border border-[color:var(--team-border)]"
            aria-busy={loading}
          >
            {loading ? (
              <p className="p-6 text-sm opacity-65">Loading companies…</p>
            ) : error && !data ? (
              <p className="p-6 text-sm opacity-65">
                Companies are unavailable. Use Retry above.
              </p>
            ) : data?.items.length ? (
              data.items.map((item) => (
                <Link
                  key={item.id}
                  href={companyHref(item.id) as Route}
                  onClick={rememberScroll}
                  className="flex min-h-24 items-center gap-3 border-b border-[color:var(--team-border)] px-4 py-4 transition-colors last:border-0 hover:bg-slate-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset"
                >
                  <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-slate-400/10 sm:flex">
                    <Building2 size={19} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-semibold">
                      {item.name}
                    </span>
                    <span className="mt-1 block truncate text-sm opacity-65">
                      {item.contacts[0]?.name ??
                        "Add a contact when you’re ready"}
                    </span>
                    <span className="mt-1 flex flex-wrap gap-2 text-xs">
                      {item.relationshipActive ? (
                        <span className="opacity-65">Partner</span>
                      ) : null}
                      {item.followUp ? (
                        <span className="rounded-md bg-amber-100 px-2 py-0.5 font-medium text-amber-950">
                          Follow up
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs opacity-55">
                    {date(item.lastActivityAt)}
                  </span>
                  <ChevronRight size={16} className="shrink-0 opacity-50" />
                </Link>
              ))
            ) : (
              <div className="px-5 py-12 text-center">
                <Building2 className="mx-auto mb-3 opacity-40" size={28} />
                <p className="font-medium">
                  {query
                    ? "No matching companies"
                    : archived
                      ? "No archived companies"
                      : "Your company relationships start here"}
                </p>
                <p className="mt-2 text-sm opacity-65">
                  {query
                    ? "Try a company name, contact, phone, or email."
                    : "Save a company now. Add the details as you learn them."}
                </p>
              </div>
            )}
          </div>
          {data && !loading && (offset > 0 || data.page.nextOffset !== null) ? (
            <nav
              aria-label="Company pages"
              className="mt-4 flex justify-between"
            >
              {offset > 0 ? (
                <Link
                  className={button}
                  href={
                    href({ company_offset: Math.max(0, offset - 25) }) as Route
                  }
                >
                  Previous
                </Link>
              ) : (
                <span />
              )}
              {data.page.nextOffset !== null ? (
                <Link
                  className={button}
                  href={href({ company_offset: data.page.nextOffset }) as Route}
                >
                  Next
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      ) : company && !loading ? (
        <>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="break-words text-2xl font-semibold tracking-tight">
                {company.name}
              </h2>
              {company.relationshipActive ? (
                <p className="mt-1 text-sm opacity-65">Partner</p>
              ) : null}
            </div>
            {access.manage ? (
              <details className="relative">
                <summary
                  className={`${button} list-none cursor-pointer px-3`}
                  aria-label="Company options"
                >
                  <MoreHorizontal size={20} />
                </summary>
                <div className="absolute right-0 z-10 mt-2 w-52 rounded-xl border border-[color:var(--team-border)] bg-[color:var(--team-card)] p-2 text-[color:var(--team-text)] shadow-lg">
                  <button
                    className="min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-[color:var(--team-panel-alt)]"
                    onClick={() => setForm("update")}
                  >
                    Edit company
                  </button>
                  <button
                    className="min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-[color:var(--team-panel-alt)]"
                    onClick={() => setForm("owner")}
                  >
                    Relationship owner
                  </button>
                  <button
                    disabled={busy}
                    className="min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-[color:var(--team-panel-alt)]"
                    onClick={() =>
                      void action({
                        action: "archive",
                        archived: !company.archivedAt,
                      })
                    }
                  >
                    {company.archivedAt
                      ? "Restore to company list"
                      : "Archive company"}
                  </button>
                </div>
              </details>
            ) : null}
          </div>
          <div className="my-5 flex flex-wrap gap-2">
            {contact && access.book ? (
              <StaffBookingLauncher
                key={contact.id}
                employeeId={memberId}
                contactId={contact.id}
                mobile={mobile}
              />
            ) : null}
            {contact && access.quote ? (
              <Link
                className={button}
                href={
                  (mobile
                    ? `/mobile?screen=quotes&contactId=${contact.id}`
                    : `/team/quotes?contactId=${contact.id}`) as Route
                }
              >
                Create quote
              </Link>
            ) : null}
            {contact?.phone ? (
              access.calls ? (
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    void (async () => {
                      setBusy(true);
                      setError("");
                      try {
                        await callingApi("outbound/calls/manage", {
                          action: "schedule",
                          companyId: company.id,
                          contactId: contact.id,
                          reason: "Owner follow-up",
                        });
                        router.push(
                          (mobile
                            ? "/mobile?screen=calls"
                            : "/team/sales/outbound?view=calls") as Route,
                        );
                      } catch (e) {
                        setError(
                          e instanceof Error
                            ? e.message
                            : "The call could not be scheduled.",
                        );
                      } finally {
                        setBusy(false);
                      }
                    })();
                  }}
                >
                  <Phone size={16} />
                  Add to Calls
                </button>
              ) : (
                <a className={button} href={`tel:${contact.phone}`}>
                  <Phone size={16} />
                  Call
                </a>
              )
            ) : (
              <button
                className={button}
                onClick={() => setForm("contact")}
                disabled={!access.contacts}
              >
                Add phone
              </button>
            )}
            <button
              className={primary}
              onClick={() => void message()}
              disabled={
                busy ||
                !access.messages ||
                !contact ||
                (!contact.phone && !contact.email)
              }
            >
              <MessageSquare size={16} />
              Message
            </button>
            <CompanyFollowUp
              employeeId={memberId}
              accountId={company.id}
              marked={company.followUp}
            />
          </div>
          {company.contacts.length > 1 ? (
            <label className="mb-5 block max-w-md text-sm">
              Contact
              <select
                className={field}
                value={contact?.id ?? ""}
                onChange={(e) => setSelectedContact(e.target.value)}
              >
                {company.contacts.map((c) => (
                  <option key={c.id} value={c.id} className="text-slate-900">
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {!contact?.phone && !contact?.email ? (
            <p className="mb-5 text-sm opacity-65">
              Add a phone number or email to start a conversation.
            </p>
          ) : null}
          <div
            className={`grid min-w-0 gap-5 ${mobile ? "grid-cols-1" : "lg:grid-cols-[minmax(0,1fr)_minmax(260px,0.7fr)]"}`}
          >
            <div className="min-w-0 space-y-5">
              <section className="rounded-2xl border border-[color:var(--team-border)] p-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">Contacts</h3>
                  {access.manage && access.contacts ? (
                    <button
                      className="min-h-11 px-2 text-sm font-medium underline underline-offset-4"
                      onClick={() => setForm("contact")}
                    >
                      Add contact
                    </button>
                  ) : null}
                </div>
                {company.contacts.length ? (
                  company.contacts.map((c) => (
                    <div
                      key={c.id}
                      className="border-t border-[color:var(--team-border)] py-3 first:border-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="break-words text-sm font-medium">
                          {c.name}
                          {c.primary ? (
                            <span className="ml-2 text-xs font-normal opacity-55">
                              Primary
                            </span>
                          ) : null}
                        </p>
                        {access.contacts && access.manage ? (
                          <details className="relative">
                            <summary
                              aria-label={`Options for ${c.name}`}
                              className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center"
                            >
                              <MoreHorizontal size={16} />
                            </summary>
                            <div className="absolute right-0 z-10 w-48 rounded-xl bg-[color:var(--team-card)] p-2 text-[color:var(--team-text)] shadow-lg">
                              <button
                                className="min-h-11 w-full px-3 text-left text-sm"
                                onClick={() => {
                                  setEditingContact(c);
                                  setForm("contact-update");
                                }}
                              >
                                Edit contact
                              </button>
                              {!c.primary ? (
                                <button
                                  className="min-h-11 w-full px-3 text-left text-sm"
                                  onClick={() =>
                                    void action({
                                      action: "primary",
                                      contactId: c.id,
                                    })
                                  }
                                >
                                  Make primary
                                </button>
                              ) : null}
                            </div>
                          </details>
                        ) : null}
                      </div>
                      {c.phone ? (
                        <a
                          href={`tel:${c.phone}`}
                          className="mt-1 block text-sm opacity-70"
                        >
                          {c.phone}
                        </a>
                      ) : null}
                      {c.email ? (
                        <a
                          href={`mailto:${c.email}`}
                          className="mt-1 block break-all text-sm opacity-70"
                        >
                          {c.email}
                        </a>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <p className="py-3 text-sm opacity-65">
                    No contacts added yet.
                  </p>
                )}
              </section>
              <section className="rounded-2xl border border-[color:var(--team-border)] p-4">
                <h3 className="font-semibold">Notes</h3>
                {access.manage ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void action({ action: "note", note });
                    }}
                    className="mt-3"
                  >
                    <label>
                      <span className="sr-only">Add a company note</span>
                      <textarea
                        className={`${field} min-h-24`}
                        maxLength={5000}
                        placeholder="What should we remember?"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </label>
                    <div className="mt-2 flex justify-end">
                      <button
                        className={button}
                        disabled={busy || !note.trim()}
                      >
                        Save note
                      </button>
                    </div>
                  </form>
                ) : null}
                {data?.notes
                  ?.filter((n) => !isImportedNote(n.body))
                  .map((n) => (
                    <article
                      key={n.id}
                      className="mt-4 border-t border-[color:var(--team-border)] pt-4"
                    >
                      <p className="whitespace-pre-wrap break-words text-sm leading-6 [overflow-wrap:anywhere]">
                        {n.body}
                      </p>
                      <p className="mt-2 text-xs opacity-55">
                        {n.author ?? "Stonegate"} · {date(n.createdAt)}
                      </p>
                    </article>
                  ))}
                {data?.notes?.some((n) => isImportedNote(n.body)) ? (
                  <details className="mt-3">
                    <summary className="min-h-11 cursor-pointer text-sm">
                      Original import details
                    </summary>{" "}
                    {data?.notes
                      ?.filter((n) => isImportedNote(n.body))
                      .map((n) => (
                        <article
                          key={n.id}
                          className="mt-4 border-t border-[color:var(--team-border)] pt-4"
                        >
                          <p className="whitespace-pre-wrap break-words text-sm leading-6 [overflow-wrap:anywhere]">
                            {n.body}
                          </p>
                          <p className="mt-2 text-xs opacity-55">
                            {n.author ?? "Stonegate"} · {date(n.createdAt)}
                          </p>
                        </article>
                      ))}
                  </details>
                ) : null}
              </section>
            </div>
            <div className="min-w-0 space-y-5">
              <section className="rounded-2xl border border-[color:var(--team-border)] p-4">
                <h3 className="font-semibold">Relationship</h3>
                {!company.relationshipActive ? (
                  <>
                    <p className="my-3 text-sm leading-6 opacity-65">
                      Saved as a company lead. Activate when you start working
                      together.
                    </p>
                    {access.manage ? (
                      <button
                        className={primary}
                        disabled={busy}
                        onClick={() => void action({ action: "activate" })}
                      >
                        Activate partner
                      </button>
                    ) : null}
                  </>
                ) : (
                  <>
                    <p className="my-3 text-sm opacity-65">
                      {company.portalLifecycle !== "active"
                        ? "Portal access unavailable"
                        : company.portalEnabled && company.portalAccepted
                          ? "Portal access available"
                          : company.invitationPending
                            ? "Portal invitation pending"
                            : company.portalEnabled
                              ? "Portal setup incomplete"
                              : company.portalSetupStarted &&
                                  company.portalSetupStatus === "rates_required"
                                ? "Portal setup incomplete"
                                : "Portal access off"}
                    </p>
                    {access.manage ? (
                      <button
                        className={button}
                        onClick={() => {
                          if (company.portalEnabled) setPortalSetup(true);
                          else setForm("portal-prepare");
                        }}
                      >
                        Set up portal access
                      </button>
                    ) : null}
                  </>
                )}
              </section>
              <section className="rounded-2xl border border-[color:var(--team-border)] p-4">
                <h3 className="mb-2 font-semibold">Recent activity</h3>
                {data?.outbound?.map((item) => (
                  <article
                    key={item.id}
                    className="border-t border-[color:var(--team-border)] py-3"
                  >
                    {isImportedNote(item.body) ? (
                      <details>
                        <summary className="min-h-11 cursor-pointer text-sm font-medium">
                          Imported history
                        </summary>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm opacity-65">
                          {customerNoteText(item.body)}
                        </p>
                      </details>
                    ) : (
                      <>
                        <p className="text-sm font-medium">{item.title}</p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm opacity-65">
                          {customerNoteText(item.body)}
                        </p>
                      </>
                    )}
                    <p className="mt-1 text-xs opacity-50">
                      {date(item.createdAt)}
                    </p>
                  </article>
                ))}
                {data?.threads?.length ? (
                  data.threads.map((t) => (
                    <Link
                      key={t.id}
                      href={inboxHref(t.id) as Route}
                      className="block min-h-16 border-t border-[color:var(--team-border)] py-3"
                    >
                      <p className="truncate text-sm font-medium">
                        {t.subject ??
                          (t.kind === "portal_job"
                            ? "Job conversation"
                            : t.channel === "sms"
                              ? "Text conversation"
                              : "Email conversation")}
                      </p>
                      <p className="mt-1 line-clamp-2 text-sm opacity-65">
                        {t.preview ?? "Start a conversation"}
                      </p>
                      <p className="mt-1 text-xs opacity-50">
                        {date(t.createdAt)}
                      </p>
                    </Link>
                  ))
                ) : (
                  <p className="py-3 text-sm opacity-65">
                    Conversations will appear here.
                  </p>
                )}
              </section>
              <nav
                aria-label="Company tools"
                className="flex flex-wrap gap-3 text-sm"
              >
                {[
                  ["Jobs", "jobs"],
                  ["Billing", "billing"],
                  ["Portal access", "people"],
                  ["Settings", "settings"],
                ]
                  .filter(
                    ([, key]) =>
                      !mobile ||
                      (key === "jobs"
                        ? access.jobs
                        : key === "billing"
                          ? access.billing
                          : key === "people"
                            ? access.people
                            : access.manage),
                  )
                  .map(([label, key]) => (
                    <Link
                      key={key}
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                      href={
                        `${mobile ? "/mobile?screen=partners&companyId=" + company.id + "&" : "/team/partners?"}p_admin=${key === "billing" ? "commercial" : key === "jobs" ? "operations" : key === "people" ? "memberships" : "accounts"}&p_company=${company.id}&p_company_section=${key}` as Route
                      }
                    >
                      {label}
                    </Link>
                  ))}
              </nav>
            </div>
          </div>
          {portalSetup ? (
            <div className="mt-5 rounded-2xl bg-white text-slate-900">
              <PartnerRelationshipSetup
                initialAccountId={company.id}
                canCreate={false}
                canInvite={access.invite}
                canConfigure={access.manage}
                canConfigureBilling={access.configureBilling}
                canViewRates={access.readRates}
                canConfigureRates={access.rates}
                canCompleteSetup={
                  access.manage && access.invite && access.rates
                }
              />
            </div>
          ) : null}
        </>
      ) : loading ? (
        <p className="py-8 text-sm opacity-65">Loading company…</p>
      ) : null}
      <dialog
        ref={dialog}
        aria-labelledby="company-form-title"
        onCancel={() => setForm(null)}
        className="m-0 h-dvh max-h-dvh w-screen max-w-none bg-[color:var(--team-card)] p-0 text-[color:var(--team-text)] backdrop:bg-slate-950/45 sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-lg sm:rounded-2xl sm:shadow-xl overflow-y-auto"
      >
        <div className="sticky top-0 flex items-center justify-between border-b border-[color:var(--team-border)] bg-[color:var(--team-card)] px-5 py-3">
          <h2 className="text-lg font-semibold" id="company-form-title">
            {form === "create"
              ? "Add company"
              : form === "contact"
                ? "Add contact"
                : form === "portal-prepare"
                  ? "Portal administrator"
                  : form === "owner"
                    ? "Relationship owner"
                    : form === "contact-update"
                      ? "Edit contact"
                      : "Edit company"}
          </h2>
          <button
            type="button"
            className="inline-flex size-11 items-center justify-center rounded-xl"
            aria-label="Close company form"
            onClick={() => setForm(null)}
            disabled={busy}
          >
            <X size={20} />
          </button>
        </div>
        <form
          aria-labelledby="company-form-title"
          onSubmit={(event) => {
            void saveForm(event);
          }}
          className="space-y-4 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          key={`${form}:${accountId}`}
        >
          {form === "create" || form === "update" ? (
            <label className="block text-sm font-medium">
              Company name
              <input
                name="name"
                autoFocus
                required
                maxLength={160}
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className={field}
              />
            </label>
          ) : null}
          {suggestions.length && form === "create" ? (
            <div className="rounded-xl bg-[color:var(--team-surface-muted)] p-3 text-sm">
              <p className="mb-1 text-slate-500">Already saved</p>
              {suggestions.map((c) => (
                <Link
                  className="flex min-h-11 items-center justify-between gap-2 font-medium"
                  key={c.id}
                  href={companyHref(c.id) as Route}
                  onClick={() => setForm(null)}
                >
                  {c.name}
                  <ChevronRight size={16} />
                </Link>
              ))}
            </div>
          ) : null}
          {form !== "update" && form !== "owner" && access.contacts ? (
            <>
              <label className="block text-sm font-medium">
                {form === "portal-prepare"
                  ? "Administrator name"
                  : "Contact name (optional)"}
                <input
                  name="contactName"
                  required={form === "portal-prepare"}
                  defaultValue={
                    form === "portal-prepare"
                      ? contact?.general
                        ? ""
                        : contact?.name
                      : form === "contact-update"
                        ? editingContact?.general
                          ? ""
                          : editingContact?.name
                        : ""
                  }
                  className={field}
                  maxLength={160}
                />
              </label>
              {form !== "portal-prepare" ? (
                <label className="block text-sm font-medium">
                  Phone (optional)
                  <input
                    name="phone"
                    type="tel"
                    defaultValue={
                      form === "contact-update"
                        ? (editingContact?.phone ?? "")
                        : ""
                    }
                    className={field}
                  />
                </label>
              ) : null}
              <label className="block text-sm font-medium">
                {form === "portal-prepare"
                  ? "Administrator email"
                  : "Email (optional)"}
                <input
                  name="email"
                  type="email"
                  required={form === "portal-prepare"}
                  defaultValue={
                    form === "portal-prepare"
                      ? (contact?.email ?? "")
                      : form === "contact-update"
                        ? (editingContact?.email ?? "")
                        : ""
                  }
                  className={field}
                />
              </label>
            </>
          ) : null}
          {form === "contact-update" ? (
            <p className="text-sm text-slate-500">
              Contact details are shared wherever this person is linked.
              Conversation history stays in its original context.
            </p>
          ) : null}
          {form === "owner" ? (
            <label className="block text-sm font-medium">
              Employee
              <select
                name="ownerId"
                className={field}
                defaultValue={company?.ownerId ?? ""}
              >
                <option value="">Unassigned</option>
                {data?.owners?.map((owner) => (
                  <option key={owner.id} value={owner.id}>
                    {owner.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {form === "create" ? (
            <label className="block text-sm font-medium">
              Note (optional)
              <textarea
                name="note"
                className={`${field} min-h-24`}
                maxLength={5000}
              />
            </label>
          ) : null}
          {formError ? (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 p-3 text-sm text-rose-900"
            >
              {formError}
              {duplicate.contactId ? (
                <button
                  type="button"
                  className="mt-2 block min-h-11 font-semibold underline"
                  onClick={() => {
                    setLinkedContactId(duplicate.contactId!);
                    setFormError("");
                  }}
                >
                  Use existing contact
                </button>
              ) : null}
              {duplicate.accountId ? (
                <Link
                  className="mt-2 block min-h-11 font-semibold underline"
                  href={companyHref(duplicate.accountId) as Route}
                  onClick={() => setForm(null)}
                >
                  Open existing company
                </Link>
              ) : null}
            </div>
          ) : null}
          {linkedContactId ? (
            <p className="text-sm text-emerald-800">
              Existing contact selected. Their saved details will be kept.
            </p>
          ) : null}
          <div className="sticky bottom-0 flex justify-end gap-2 bg-[color:var(--team-card)] py-2">
            <button
              type="button"
              className={button}
              onClick={() => setForm(null)}
              disabled={busy}
            >
              Cancel
            </button>
            <button className={primary} disabled={busy}>
              {busy
                ? "Saving…"
                : form === "portal-prepare"
                  ? "Continue to portal setup"
                  : form === "create"
                    ? "Save company"
                    : "Save"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
