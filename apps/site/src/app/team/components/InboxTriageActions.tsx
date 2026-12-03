"use client";
import React from "react";
import { useRouter } from "next/navigation";
import { TEAM_INPUT_COMPACT, teamButtonClass } from "./team-ui";

export function InboxTriageActions({ threadId }: { threadId: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState("");
  const [followUp, setFollowUp] = React.useState("");
  async function save(payload: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(
        `/api/team/inbox/threads/${encodeURIComponent(threadId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          message?: unknown;
        } | null;
        throw new Error(
          typeof data?.message === "string"
            ? data.message
            : "Could not save. Please retry.",
        );
      }
      setNotice("Saved. Conversation history is preserved.");
      router.refresh();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not save. Please retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="space-y-3 rounded-lg border border-[color:var(--team-border)] p-3"
      aria-label="Conversation follow-up"
    >
      <h3 className="font-semibold">Next step</h3>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          className={teamButtonClass("secondary", "sm")}
          onClick={() => void save({ action: "mark_handled" })}
        >
          Mark handled / resolve delivery issue
        </button>
        <button
          type="button"
          disabled={busy}
          className={teamButtonClass("secondary", "sm")}
          onClick={() => void save({ closeReason: "closed" })}
        >
          Archive
        </button>
        <button
          type="button"
          disabled={busy}
          className={teamButtonClass("secondary", "sm")}
          onClick={() => void save({ closeReason: "spam" })}
        >
          Mark as spam
        </button>
        <button
          type="button"
          disabled={busy}
          className={teamButtonClass("secondary", "sm")}
          onClick={() => void save({ status: "open" })}
        >
          Reopen
        </button>
      </div>
      <label className="block text-sm">
        Remind me to follow up (your local time)
        <input
          type="datetime-local"
          value={followUp}
          onChange={(event) => setFollowUp(event.target.value)}
          className={TEAM_INPUT_COMPACT + " mt-1 w-full"}
        />
      </label>
      <button
        type="button"
        disabled={busy || !followUp}
        className={teamButtonClass("secondary", "sm")}
        onClick={() => {
          const date = new Date(followUp);
          if (Number.isFinite(date.getTime()))
            void save({
              action: "set_follow_up",
              followUpAt: date.toISOString(),
            });
        }}
      >
        Set follow-up
      </button>
      <p className="text-xs text-[color:var(--team-text-muted)]">
        This reminder is for staff. It does not send a customer message.
        Resolving an issue keeps the original delivery result in history.
      </p>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
