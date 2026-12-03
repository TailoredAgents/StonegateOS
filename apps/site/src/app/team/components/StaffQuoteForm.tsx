"use client";
import React, { useMemo, useState } from "react";
import { formatPropertyAddress } from "@/lib/property-address";
import type {
  CustomerWorkspace,
  CustomerWorkspaceProperty,
} from "../lib/customer-workspace";
import { TEAM_INPUT_COMPACT, TEAM_SELECT, teamButtonClass } from "./team-ui";
type QuoteServiceOption = {
  id: string;
  label: string;
  description?: string | null;
  allowCustomPrice: boolean;
};
type QuoteZoneOption = { id: string; name: string };
function propertyLabel(
  property: CustomerWorkspaceProperty | null | undefined,
): string {
  return formatPropertyAddress(property);
}
export function Checklist({
  items,
}: {
  items: Array<{ label: string; done: boolean }>;
}): React.ReactElement {
  return (
    <div className="rounded-xl border border-[color:var(--team-border)] bg-[color:var(--team-surface-muted)] p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-[color:var(--team-text-muted)]">
        Required info
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {items.map((item) => (
          <span
            key={item.label}
            className={`rounded-full border px-2 py-1 font-medium ${
              item.done
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-amber-200 bg-amber-50 text-amber-700"
            }`}
          >
            {item.done ? "OK" : "Needs"} {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function StaffQuoteForm({
  workspace,
  services,
  zones,
  isPending,
  onSubmit,
}: {
  workspace: CustomerWorkspace;
  services: QuoteServiceOption[];
  zones: QuoteZoneOption[];
  isPending: boolean;
  onSubmit: (formData: FormData) => void;
}): React.ReactElement {
  const [propertyId, setPropertyId] = useState(
    workspace.properties[0]?.id ?? "__new",
  );
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [servicePrices, setServicePrices] = useState<Record<string, string>>(
    {},
  );
  const [clientScope, setClientScope] = useState("");
  const [notes, setNotes] = useState("");
  const [mutationKey] = useState(
    () =>
      `quote-inbox-create:${workspace.contact.id}:${globalThis.crypto.randomUUID()}`,
  );
  const [newAddress, setNewAddress] = useState({
    addressLine1: "",
    addressLine2: "",
    city: "",
    state: "",
    postalCode: "",
  });
  const zoneId = zones[0]?.id ?? "";

  const usingNewAddress = propertyId === "__new";
  const selectedProperty =
    workspace.properties.find((property) => property.id === propertyId) ?? null;
  const hasAddress = usingNewAddress
    ? Boolean(
        newAddress.addressLine1.trim() &&
          newAddress.city.trim() &&
          newAddress.state.trim() &&
          newAddress.postalCode.trim(),
      )
    : Boolean(propertyId);
  const serviceOverrides = useMemo(() => {
    const overrides: Record<string, number> = {};
    for (const serviceId of selectedServices) {
      const raw = servicePrices[serviceId] ?? "";
      const value = Number(raw);
      if (Number.isFinite(value) && value > 0) overrides[serviceId] = value;
    }
    return overrides;
  }, [selectedServices, servicePrices]);
  const canSubmit =
    Boolean(hasAddress && zoneId && selectedServices.length) &&
    selectedServices.every((serviceId) => {
      const value = Number(servicePrices[serviceId] ?? "");
      return Number.isFinite(value) && value > 0;
    });

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        formData.set("services", JSON.stringify(selectedServices));
        formData.set("serviceOverrides", JSON.stringify(serviceOverrides));
        formData.set("contactId", workspace.contact.id);
        formData.set("contactName", workspace.contact.name);
        formData.set("zoneId", zoneId);
        onSubmit(formData);
      }}
    >
      <input type="hidden" name="idempotencyKey" value={mutationKey} />
      <input type="hidden" name="confirmation" value="create_quote" />
      <Checklist
        items={[
          { label: "customer", done: true },
          { label: "address", done: hasAddress },
          { label: "service", done: selectedServices.length > 0 },
          { label: "price", done: canSubmit },
          {
            label: "send method",
            done: Boolean(workspace.contact.phone || workspace.contact.email),
          },
        ]}
      />
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Property</span>
        <select
          name="propertyId"
          value={propertyId}
          onChange={(event) => setPropertyId(event.target.value)}
          className={TEAM_SELECT}
        >
          {workspace.properties.length
            ? workspace.properties.map((property) => (
                <option key={property.id} value={property.id}>
                  {propertyLabel(property)}
                </option>
              ))
            : null}
          <option value="__new">Use a new address...</option>
        </select>
      </label>
      {usingNewAddress ? (
        <div className="rounded-xl border border-[color:var(--team-border)] bg-[color:var(--team-surface-muted)] p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-[color:var(--team-text)]">
            New quote address
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)] sm:col-span-2">
              <span>Street address</span>
              <input
                name="newAddressLine1"
                required
                value={newAddress.addressLine1}
                onChange={(event) =>
                  setNewAddress((current) => ({
                    ...current,
                    addressLine1: event.target.value,
                  }))
                }
                className={TEAM_INPUT_COMPACT}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)] sm:col-span-2">
              <span>Address line 2</span>
              <input
                name="newAddressLine2"
                value={newAddress.addressLine2}
                onChange={(event) =>
                  setNewAddress((current) => ({
                    ...current,
                    addressLine2: event.target.value,
                  }))
                }
                className={TEAM_INPUT_COMPACT}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
              <span>City</span>
              <input
                name="newCity"
                required
                value={newAddress.city}
                onChange={(event) =>
                  setNewAddress((current) => ({
                    ...current,
                    city: event.target.value,
                  }))
                }
                className={TEAM_INPUT_COMPACT}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
              <span>State</span>
              <input
                name="newState"
                required
                maxLength={2}
                value={newAddress.state}
                onChange={(event) =>
                  setNewAddress((current) => ({
                    ...current,
                    state: event.target.value.toUpperCase(),
                  }))
                }
                className={TEAM_INPUT_COMPACT}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
              <span>ZIP</span>
              <input
                name="newPostalCode"
                required
                value={newAddress.postalCode}
                onChange={(event) =>
                  setNewAddress((current) => ({
                    ...current,
                    postalCode: event.target.value,
                  }))
                }
                className={TEAM_INPUT_COMPACT}
              />
            </label>
          </div>
        </div>
      ) : null}
      <input
        type="hidden"
        name="propertyLabel"
        value={propertyLabel(selectedProperty)}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        {services.map((service) => {
          const checked = selectedServices.includes(service.id);
          return (
            <div
              key={service.id}
              className={`rounded-xl border p-3 ${checked ? "border-[color:var(--team-border-strong)] bg-[color:var(--team-surface-muted)]" : "border-[color:var(--team-border)] bg-[color:var(--team-surface)]"}`}
            >
              <label className="flex items-start gap-2 text-sm font-semibold text-[color:var(--team-text)]">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelectedServices((current) =>
                      current.includes(service.id)
                        ? current.filter((item) => item !== service.id)
                        : [...current, service.id],
                    )
                  }
                />
                <span>{service.label}</span>
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                placeholder="Total price"
                disabled={!checked}
                value={servicePrices[service.id] ?? ""}
                onChange={(event) =>
                  setServicePrices((current) => ({
                    ...current,
                    [service.id]: event.target.value,
                  }))
                }
                className={`${TEAM_INPUT_COMPACT} mt-2 w-full disabled:opacity-60`}
              />
            </div>
          );
        })}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
          <span>Duration</span>
          <select
            name="jobDurationMinutes"
            defaultValue="120"
            className={TEAM_SELECT}
          >
            <option value="60">1 hour</option>
            <option value="120">2 hours</option>
            <option value="180">3 hours</option>
            <option value="240">Half day</option>
            <option value="480">Full day</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
          <span>Deposit</span>
          <select name="depositRate" defaultValue="0" className={TEAM_SELECT}>
            <option value="0">No deposit</option>
            <option value="0.1">10%</option>
            <option value="0.25">25%</option>
            <option value="0.5">50%</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
          <span>Expires in days</span>
          <input
            name="expiresInDays"
            type="number"
            min="1"
            max="90"
            defaultValue="7"
            className={TEAM_INPUT_COMPACT}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Scope shown to customer</span>
        <textarea
          name="clientScope"
          value={clientScope}
          onChange={(event) => setClientScope(event.target.value)}
          rows={4}
          className={TEAM_INPUT_COMPACT}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-[color:var(--team-text)]">
        <span>Internal notes</span>
        <textarea
          name="notes"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={3}
          className={TEAM_INPUT_COMPACT}
        />
      </label>
      <button
        type="submit"
        disabled={!canSubmit || isPending}
        className={teamButtonClass("primary", "md")}
      >
        {isPending ? "Creating..." : "Create quote and draft reply"}
      </button>
    </form>
  );
}
