"use client";
import { useEffect, useRef, useState } from "react";
import { NavigationLink as Link } from "@/components/NavigationLink";
import type { Route } from "next";
import {
  customerLabel,
  incompleteCustomerName,
  propertyLabel,
  type MobileCustomer,
} from "./lib/customer-display";

export type MobileCustomerPage = {
  contacts: MobileCustomer[];
  pagination?: { nextOffset: number | null; total: number };
};
const field =
  "min-h-11 w-full rounded-lg border border-white/20 bg-slate-950 px-3 py-2 text-base";
export function MobileCustomers({
  picker = false,
  initialQuery = "",
  restoreOffset = 0,
  initialPage,
}: {
  picker?: boolean;
  initialQuery?: string;
  restoreOffset?: number;
  initialPage?: MobileCustomerPage;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [search, setSearch] = useState(initialQuery);
  const [rows, setRows] = useState<MobileCustomer[]>(
    initialPage?.contacts ?? [],
  );
  const [next, setNext] = useState<number | null>(
    initialPage?.pagination?.nextOffset ?? null,
  );
  const [offset, setOffset] = useState(0);
  const restore = useRef(
    Math.max(
      0,
      Math.min(10000, Number.isFinite(restoreOffset) ? restoreOffset : 0),
    ),
  );
  const [loadedOffset, setLoadedOffset] = useState(0);
  const [busy, setBusy] = useState(!initialPage);
  const initialPageRef = useRef(initialPage);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<MobileCustomer | null>(null);
  const [propertyId, setPropertyId] = useState("");
  const request = useRef(0);
  useEffect(() => {
    if (initialPageRef.current) {
      initialPageRef.current = undefined;
      return;
    }
    const controller = new AbortController();
    const id = ++request.current;
    setBusy(true);
    setError("");
    const params = new URLSearchParams({
      q: search,
      limit: "25",
      offset: String(offset),
    });
    if (picker) params.set("purpose", "quote");
    void fetch(`/api/team/contacts?${params}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(
            response.status === 403
              ? "You do not have access to these customers."
              : "Customers could not be loaded. Please retry.",
          );
        const page = (await response.json()) as MobileCustomerPage;
        if (!Array.isArray(page.contacts))
          throw new Error("Customers could not be loaded. Please retry.");
        let lastOffset = offset;
        while (
          !picker &&
          offset === 0 &&
          page.pagination?.nextOffset != null &&
          page.pagination.nextOffset > lastOffset &&
          page.pagination.nextOffset <= restore.current
        ) {
          lastOffset = page.pagination.nextOffset;
          params.set("offset", String(lastOffset));
          const more = await fetch(`/api/team/contacts?${params}`, {
            signal: controller.signal,
            cache: "no-store",
          });
          if (!more.ok)
            throw new Error(
              "The previous customer list could not be restored. Please retry.",
            );
          const extra = (await more.json()) as MobileCustomerPage;
          if (!Array.isArray(extra.contacts))
            throw new Error("Customers could not be loaded. Please retry.");
          page.contacts.push(...extra.contacts);
          page.pagination = extra.pagination;
        }
        if (id !== request.current) return;
        setLoadedOffset(lastOffset);
        setRows((current) =>
          offset === 0
            ? page.contacts
            : [
                ...new Map(
                  [...current, ...page.contacts].map((row) => [row.id, row]),
                ).values(),
              ],
        );
        setNext(page.pagination?.nextOffset ?? null);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setError(
            failure instanceof Error
              ? failure.message
              : "Customers could not be loaded.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted && id === request.current)
          setBusy(false);
      });
    return () => controller.abort();
  }, [search, offset, revision, picker]);
  const find = () => {
    restore.current = 0;
    setLoadedOffset(0);
    setOffset(0);
    setRows([]);
    setNext(null);
    setSearch(query.trim());
    setRevision((value) => value + 1);
    if (!picker) {
      const url = new URL(window.location.href);
      url.searchParams.set("q", query.trim());
      url.searchParams.delete("contact_offset");
      url.hash = "";
      window.history.replaceState(window.history.state, "", url);
    }
  };
  useEffect(() => {
    if (busy || picker || !rows.length) return;
    const hash = window.location.hash.slice(1);
    if (hash.startsWith("customer-"))
      document.getElementById(hash)?.scrollIntoView({ block: "center" });
  }, [busy, rows, picker]);
  return (
    <div
      className="space-y-3"
      aria-label={picker ? "Choose quote customer" : "People"}
    >
      <label className="block text-sm">
        {picker ? "Find customer" : "Search people"}
        <input
          className={`${field} mt-1`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Name, phone, email, or address"
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              find();
            }
          }}
        />
      </label>
      <button
        type="button"
        onClick={find}
        className="min-h-11 rounded-lg bg-cyan-300 px-4 text-sm font-semibold text-slate-950"
      >
        Search
      </button>
      {error ? (
        <div role="alert">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => setRevision((value) => value + 1)}
            className="min-h-11 underline"
          >
            Retry customers
          </button>
        </div>
      ) : null}
      <div
        className={picker ? "max-h-60 space-y-2 overflow-y-auto" : "space-y-2"}
      >
        {rows.map((customer) => {
          const label = customerLabel(customer);
          const detail =
            customer.phoneE164 ||
            customer.phone ||
            customer.email ||
            "Contact details needed";
          const content = (
            <>
              <span className="block font-semibold">{label}</span>
              {detail !== label ? (
                <span className="block text-sm text-slate-300">{detail}</span>
              ) : null}
              {incompleteCustomerName(customer.name) ? (
                <span className="text-xs text-amber-200">
                  Name needs review
                </span>
              ) : null}
            </>
          );
          return picker ? (
            <button
              key={customer.id}
              type="button"
              aria-pressed={selected?.id === customer.id}
              onClick={() => {
                setSelected(customer);
                setPropertyId("");
              }}
              className={`w-full rounded-lg border p-3 text-left ${selected?.id === customer.id ? "border-cyan-300" : "border-white/10"}`}
            >
              {content}
            </button>
          ) : (
            <Link
              id={`customer-${customer.id}`}
              key={customer.id}
              onClick={() => {
                const url = new URL(window.location.href);
                url.searchParams.set("contact_offset", String(loadedOffset));
                url.hash = `customer-${customer.id}`;
                window.history.replaceState(window.history.state, "", url);
              }}
              href={
                `/mobile?screen=contacts&contactId=${encodeURIComponent(customer.id)}&q=${encodeURIComponent(search)}&contact_offset=${loadedOffset}` as Route
              }
              className="block rounded-lg border border-white/10 bg-slate-900 p-3"
            >
              {content}
              {customer.properties?.[0] ? (
                <span className="block text-xs text-slate-400">
                  {propertyLabel(customer.properties[0])}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
      {busy ? (
        <p role="status">Loading customers…</p>
      ) : !error && !rows.length ? (
        <p>No customers match this search.</p>
      ) : null}
      {next !== null ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => setOffset(next)}
          className="min-h-11 w-full rounded-lg border border-white/20"
        >
          Load more customers
        </button>
      ) : null}
      {picker ? (
        <label className="block text-sm">
          {selected
            ? `Property for ${customerLabel(selected)}`
            : "Select a customer, then a property"}
          <select
            className={`${field} mt-1`}
            name="contactProperty"
            required
            disabled={!selected}
            value={propertyId}
            onChange={(event) => setPropertyId(event.target.value)}
          >
            <option value="">Choose property</option>
            {selected?.properties?.map((property) => (
              <option key={property.id} value={`${selected.id}:${property.id}`}>
                {propertyLabel(property)} · {property.id.slice(-4)}
              </option>
            ))}
          </select>
          {selected && !selected.properties?.length ? (
            <p className="mt-2 text-amber-200">
              This customer needs a property before a quote can be created.
            </p>
          ) : null}
        </label>
      ) : null}
    </div>
  );
}
