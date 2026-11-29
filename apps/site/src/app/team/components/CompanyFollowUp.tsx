"use client";
import * as React from "react";
import { responseRecord, responseMessage } from "../lib/response-detail";
import { isTeamMutationSuccessEnvelope } from "../lib/mutation-feedback";
import { Bookmark, Check } from "lucide-react";
export const COMPANY_FOLLOWUP_EVENT = "stonegate:company-followup";
export function CompanyFollowUp({
  accountId,
  marked,
  onChange,
  employeeId,
}: {
  accountId: string;
  marked: boolean;
  employeeId: string;
  onChange?: (marked: boolean) => void;
}) {
  const scope = `${employeeId}:${accountId}`;
  const currentScope = React.useRef(scope);
  currentScope.current = scope;
  const [value, setValue] = React.useState(marked);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const channel = React.useRef<BroadcastChannel | null>(null);
  React.useEffect(() => {
    if (typeof BroadcastChannel !== "undefined") {
      const c = new BroadcastChannel(`stonegate:followup:${employeeId}`);
      channel.current = c;
      c.onmessage = (event) =>
        window.dispatchEvent(
          new CustomEvent(COMPANY_FOLLOWUP_EVENT, {
            detail: event.data as unknown,
          }),
        );
      return () => {
        c.close();
        channel.current = null;
      };
    }
  }, [employeeId]);
  const operation = React.useRef<{
    marked: boolean;
    key: string;
    scope: string;
  } | null>(null);
  React.useEffect(() => setValue(marked), [marked, accountId, employeeId]);
  React.useEffect(() => {
    setPending(false);
    setError("");
  }, [scope]);
  React.useEffect(() => {
    const listener = (event: Event) => {
      const detail = responseRecord((event as CustomEvent<unknown>).detail);
      if (
        detail["accountId"] === accountId &&
        detail["employeeId"] === employeeId &&
        typeof detail["marked"] === "boolean"
      )
        setValue(detail["marked"]);
    };
    window.addEventListener(COMPANY_FOLLOWUP_EVENT, listener);
    return () => window.removeEventListener(COMPANY_FOLLOWUP_EVENT, listener);
  }, [accountId, employeeId]);
  async function toggle() {
    if (pending) return;
    const next = !value;
    if (
      operation.current?.marked !== next ||
      operation.current?.scope !== scope
    )
      operation.current = { marked: next, key: crypto.randomUUID(), scope };
    const operationKey = operation.current.key;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/team/companies", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": operationKey,
        },
        body: JSON.stringify({ action: "followup", accountId, marked: next }),
      });
      const result: unknown = await response.json();
      if (
        !response.ok ||
        !isTeamMutationSuccessEnvelope<{ followUp: boolean }>(result) ||
        result.receipt.actorId !== employeeId ||
        result.data?.followUp !== next
      )
        throw new Error(
          responseMessage(result, "Follow up could not be saved."),
        );
      if (currentScope.current === scope) setValue(next);
      if (operation.current?.key === operationKey) operation.current = null;
      window.dispatchEvent(
        new CustomEvent(COMPANY_FOLLOWUP_EVENT, {
          detail: { employeeId, accountId, marked: next },
        }),
      );
      if (currentScope.current === scope) {
        channel.current?.postMessage({ employeeId, accountId, marked: next });
        onChange?.(next);
      }
    } catch (e) {
      if (currentScope.current === scope)
        setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      if (currentScope.current === scope) setPending(false);
    }
  }
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        aria-pressed={value}
        disabled={pending}
        onClick={() => void toggle()}
        className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60 ${value ? "border-amber-300 bg-amber-50 text-amber-950" : "border-current/15 bg-transparent"}`}
      >
        {value ? <Check size={16} /> : <Bookmark size={16} />}Follow up
      </button>
      {error ? (
        <span role="alert" className="mt-1 max-w-56 text-xs text-rose-600">
          {error}
        </span>
      ) : null}
    </span>
  );
}
