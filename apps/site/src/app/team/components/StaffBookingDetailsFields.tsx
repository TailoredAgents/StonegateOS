"use client";

import React from "react";
import {
  APPOINTMENT_SERVICE_TYPE_OPTIONS,
  type AppointmentServiceType,
} from "../lib/booking-details";

type AppointmentType = "job" | "in_person_quote";
type ServiceType = AppointmentServiceType;
type PriceMode = "range" | "exact" | "both" | "pending";

const inputClass =
  "mt-1 w-full rounded-md border border-[color:var(--team-border,#334155)] bg-[color:var(--team-input,#0f172a)] px-3 py-2 text-base text-[color:var(--team-text,#f1f5f9)] outline-none focus:border-cyan-300";
const labelClass = "block";

export function StaffBookingDetailsFields({
  sourceTeamMemberId,
  fixedAppointmentType,
  values = {},
  onFieldsChange,
}: {
  sourceTeamMemberId: string;
  fixedAppointmentType?: AppointmentType;
  values?: Record<string, string>;
  onFieldsChange?: () => void;
}) {
  const [appointmentType, setAppointmentType] = React.useState<AppointmentType>(
    fixedAppointmentType ??
      (values["appointmentType"] as AppointmentType) ??
      "job",
  );
  const [serviceType, setServiceType] = React.useState<ServiceType>(
    (values["serviceType"] as ServiceType) ?? "junk_removal",
  );
  const [priceMode, setPriceMode] = React.useState<PriceMode>(
    (values["priceInputMode"] as PriceMode) ?? "pending",
  );
  const [loadSize, setLoadSize] = React.useState(values["loadSize"] ?? "");

  React.useEffect(() => {
    if (fixedAppointmentType) {
      setAppointmentType(fixedAppointmentType);
    }
  }, [fixedAppointmentType]);

  React.useEffect(() => {
    onFieldsChange?.();
  }, [appointmentType, serviceType, priceMode, loadSize, onFieldsChange]);
  React.useEffect(() => {
    if (
      serviceType === "rental_dumpster" &&
      (priceMode === "range" || priceMode === "both")
    )
      setPriceMode("pending");
  }, [serviceType, priceMode]);
  const isJob = appointmentType === "job";
  const effectivePriceMode = priceMode;
  const showExact =
    isJob && (effectivePriceMode === "exact" || effectivePriceMode === "both");
  const showRange =
    isJob && (effectivePriceMode === "range" || effectivePriceMode === "both");

  return (
    <div className="space-y-3 rounded-lg border border-[color:var(--team-border,#334155)] bg-[color:var(--team-surface,#0f172a)] p-3">
      <input
        type="hidden"
        name="sourceType"
        value={values["sourceType"] || "team_member"}
      />
      <input
        type="hidden"
        name="sourceTeamMemberId"
        value={values["sourceTeamMemberId"] || sourceTeamMemberId}
      />

      <input
        type="hidden"
        name="sourceReferralName"
        value={values["sourceReferralName"] ?? ""}
      />

      {!fixedAppointmentType ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={appointmentType === "job"}
            onClick={() => setAppointmentType("job")}
            className={`rounded-md border px-3 py-2 text-sm font-semibold ${
              appointmentType === "job"
                ? "border-cyan-300 bg-cyan-300 text-slate-950"
                : "border-[color:var(--team-border,#334155)] bg-[color:var(--team-input,#0f172a)] text-[color:var(--team-text,#f1f5f9)]"
            }`}
          >
            Job
          </button>
          <button
            type="button"
            aria-pressed={appointmentType === "in_person_quote"}
            onClick={() => setAppointmentType("in_person_quote")}
            className={`rounded-md border px-3 py-2 text-sm font-semibold ${
              appointmentType === "in_person_quote"
                ? "border-cyan-300 bg-cyan-300 text-slate-950"
                : "border-[color:var(--team-border,#334155)] bg-[color:var(--team-input,#0f172a)] text-[color:var(--team-text,#f1f5f9)]"
            }`}
          >
            Quote visit
          </button>
        </div>
      ) : null}
      <input type="hidden" name="appointmentType" value={appointmentType} />

      {isJob ? (
        <>
          <label className={labelClass}>
            <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
              Job type
            </span>
            <select
              name="serviceType"
              value={serviceType}
              onChange={(event) =>
                setServiceType(event.target.value as ServiceType)
              }
              className={inputClass}
              required
            >
              {APPOINTMENT_SERVICE_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <div>
            <p className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
              Price
            </p>
            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {[
                ...(serviceType !== "rental_dumpster"
                  ? [["range", "Range"]]
                  : []),
                ["exact", "Exact"],
                ["pending", "Confirm on site"],
                ...(priceMode === "both" ? [["both", "Range + exact"]] : []),
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={effectivePriceMode === value}
                  onClick={() => setPriceMode(value as PriceMode)}
                  className={`rounded-md border px-2 py-2 text-xs font-semibold ${
                    effectivePriceMode === value
                      ? "border-cyan-300 bg-cyan-300 text-slate-950"
                      : "border-[color:var(--team-border,#334155)] bg-[color:var(--team-input,#0f172a)] text-[color:var(--team-text,#f1f5f9)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <input
            type="hidden"
            name="priceInputMode"
            value={effectivePriceMode}
          />

          <div
            className={
              showRange && showExact ? "grid grid-cols-2 gap-2" : "space-y-2"
            }
          >
            {showRange ? (
              <>
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Range min $
                  </span>
                  <input
                    name="priceRangeMin"
                    defaultValue={values["priceRangeMin"] ?? ""}
                    inputMode="decimal"
                    required={showRange}
                    placeholder="Minimum"
                    className={inputClass}
                  />
                </label>
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Range max $
                  </span>
                  <input
                    name="priceRangeMax"
                    defaultValue={values["priceRangeMax"] ?? ""}
                    inputMode="decimal"
                    required={showRange}
                    placeholder="Amount"
                    className={inputClass}
                  />
                </label>
              </>
            ) : null}
            {showExact ? (
              <label className={showRange ? "col-span-2 block" : labelClass}>
                <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                  {serviceType === "rental_dumpster"
                    ? "Exact price $"
                    : "Exact quote $"}
                </span>
                <input
                  name="quotedTotal"
                  defaultValue={values["quotedTotal"] ?? ""}
                  inputMode="decimal"
                  required={showExact}
                  placeholder="Amount"
                  className={inputClass}
                />
              </label>
            ) : null}
          </div>

          {serviceType === "junk_removal" ? (
            <div className="grid grid-cols-2 gap-2">
              <label className={labelClass}>
                <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                  Load size (optional)
                </span>
                <select
                  name="loadSize"
                  value={loadSize}
                  onChange={(event) => setLoadSize(event.target.value)}
                  className={inputClass}
                >
                  <option value="">Not estimated yet</option>
                  <option value="quarter_to_half">1/4 - 1/2</option>
                  <option value="half_to_three_quarters">1/2 - 3/4</option>
                  <option value="three_quarters_to_full">3/4 - Full</option>
                  <option value="custom">Custom</option>
                </select>
              </label>
              {loadSize === "custom" ? (
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Loads
                  </span>
                  <input
                    name="customLoads"
                    defaultValue={values["customLoads"] ?? ""}
                    type="number"
                    min={0.25}
                    step={0.25}
                    required
                    className={inputClass}
                    placeholder="1.5"
                  />
                </label>
              ) : null}
            </div>
          ) : null}

          {serviceType === "land_clearing" ? (
            <div className="space-y-2">
              <label className={labelClass}>
                <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                  Area / scope
                </span>
                <input
                  name="landClearingAreaScope"
                  defaultValue={values["landClearingAreaScope"] ?? ""}
                  required
                  className={inputClass}
                  placeholder="Backyard brush line"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Access
                  </span>
                  <select
                    name="landClearingAccessDifficulty"
                    required
                    className={inputClass}
                    defaultValue={
                      values["landClearingAccessDifficulty"] ?? "moderate"
                    }
                  >
                    <option value="easy">Easy</option>
                    <option value="moderate">Moderate</option>
                    <option value="hard">Hard</option>
                  </select>
                </label>
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Haul away
                  </span>
                  <select
                    name="landClearingHaulAway"
                    required
                    className={inputClass}
                    defaultValue={values["landClearingHaulAway"] ?? "yes"}
                  >
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                </label>
              </div>
            </div>
          ) : null}

          {serviceType === "demolition" ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Demo type
                  </span>
                  <select
                    name="demolitionType"
                    required
                    className={inputClass}
                    defaultValue={values["demolitionType"] ?? "shed"}
                  >
                    <option value="shed">Shed</option>
                    <option value="deck">Deck</option>
                    <option value="fence">Fence</option>
                    <option value="interior">Interior</option>
                    <option value="concrete">Concrete</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Haul away
                  </span>
                  <select
                    name="demolitionHaulAway"
                    required
                    className={inputClass}
                    defaultValue={values["demolitionHaulAway"] ?? "yes"}
                  >
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                </label>
              </div>
              <label className={labelClass}>
                <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                  Scope size
                </span>
                <input
                  name="demolitionScopeSize"
                  defaultValue={values["demolitionScopeSize"] ?? ""}
                  required
                  className={inputClass}
                  placeholder="10x12 shed"
                />
              </label>
            </div>
          ) : null}

          {serviceType === "moving" ? (
            <label className={labelClass}>
              <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                Destination address (optional)
              </span>
              <input
                name="movingDestinationAddress"
                defaultValue={values["movingDestinationAddress"] ?? ""}
                maxLength={240}
                className={inputClass}
                placeholder="Street, city, state, ZIP"
              />
              <span className="mt-1 block text-xs text-[color:var(--team-text-muted,#a8b6c9)]">
                Leave blank for a move at the same property. Enter crew hours
                and hourly pay at completion.
              </span>
            </label>
          ) : null}

          {serviceType === "rental_dumpster" ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Dumpster
                  </span>
                  <select
                    name="dumpsterSize"
                    required
                    className={inputClass}
                    defaultValue={values["dumpsterSize"] ?? "15_yard"}
                  >
                    <option value="10_yard">10-yard</option>
                    <option value="15_yard">15-yard</option>
                    <option value="20_yard">20-yard</option>
                  </select>
                </label>
                <label className={labelClass}>
                  <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                    Pickup
                  </span>
                  <input
                    name="dumpsterPickupDate"
                    defaultValue={values["dumpsterPickupDate"] ?? ""}
                    type="date"
                    required
                    className={inputClass}
                  />
                </label>
              </div>
              <label className={labelClass}>
                <span className="text-xs font-semibold text-[color:var(--team-text,#f1f5f9)]">
                  Placement
                </span>
                <input
                  name="dumpsterPlacementLocation"
                  defaultValue={values["dumpsterPlacementLocation"] ?? ""}
                  required
                  className={inputClass}
                  placeholder="Driveway, right side"
                />
              </label>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
