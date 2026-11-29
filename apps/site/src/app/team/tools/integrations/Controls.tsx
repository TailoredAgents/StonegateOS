"use client";
import { useActionState } from "react";
import { TEAM_INPUT, teamButtonClass } from "../../components/team-ui";
import { integrationAction } from "./actions";

export function IntegrationControl({
  action,
  id,
  payloadHash,
}: {
  action:
    | "create"
    | "approve"
    | "reject"
    | "revoke"
    | "enable_individual_sms"
    | "enable_financial_actions"
    | "disable_financial_actions";
  id?: string;
  payloadHash?: string;
}) {
  const [state, formAction, pending] = useActionState(integrationAction, {
    message: "",
  });
  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="id" value={id ?? ""} />
      <input type="hidden" name="payloadHash" value={payloadHash ?? ""} />
      {action === "create" && (
        <label className="block text-sm font-medium">
          Connection name
          <input
            name="name"
            required
            minLength={2}
            maxLength={80}
            placeholder="For example, Office assistant"
            className={`${TEAM_INPUT} mt-2 block w-full`}
          />
        </label>
      )}
      <button
        disabled={pending}
        className={teamButtonClass(
          action === "reject" || action === "revoke" ? "danger" : "primary",
        )}
      >
        {pending
          ? "Saving…"
          : action === "create"
            ? "Create connection"
            : action === "approve"
              ? "Approve this exact action"
              : action === "enable_individual_sms"
                ? "Enable individual promotional SMS"
                : action === "enable_financial_actions"
                  ? "Enable payment confirmations and completion"
                  : action === "disable_financial_actions"
                    ? "Disable financial actions"
                    : action === "reject"
                      ? "Reject"
                      : "Revoke access"}
      </button>
      {state.message && (
        <p
          role="status"
          className="text-sm text-[color:var(--team-text-muted)]"
        >
          {state.message}
        </p>
      )}
      {state.token && (
        <div className="rounded-xl border border-[color:var(--team-warning-border)] bg-[color:var(--team-warning-surface)] text-[color:var(--team-warning-text)] p-4">
          <p className="mb-2 text-sm">
            Private connection token · expires in 30 days
          </p>
          <code className="break-all text-xs">{state.token}</code>
        </div>
      )}
    </form>
  );
}
