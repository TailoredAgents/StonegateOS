"use client";
import { customerNotes } from "../lib/customer-note-presentation";
import React from "react";
import { InboxCallHistorySchema, type InboxCall } from "@myst-os/sdk";
import { teamButtonClass } from "./team-ui";
import type { ContactNoteSummary } from "./contacts.types";

const date = (value: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));

/** Each section fails independently so calls never block messages or booking. */
export function InboxConversationContextClient(props: {
  threadId: string | null;
  contactId: string | null;
  callQuery?: string;
  showNotes?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <ConversationContext
      key={`${props.threadId ?? props.contactId}:${props.callQuery ?? ""}`}
      {...props}
    />
  );
}
function ConversationContext({
  threadId,
  contactId,
  callQuery = "",
  showNotes = true,
  children,
}: React.ComponentProps<typeof InboxConversationContextClient>) {
  const [calls, setCalls] = React.useState<InboxCall[]>([]);
  const [cursor, setCursor] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notes, setNotes] = React.useState<ContactNoteSummary[] | null>(null);
  const [noteError, setNoteError] = React.useState<string | null>(null);
  const [noteAttempt, setNoteAttempt] = React.useState(0);
  const [noteLimit, setNoteLimit] = React.useState(5);
  const abort = React.useRef<AbortController | null>(null);
  const load = React.useCallback(
    async (next: string | null = null) => {
      if (!threadId) {
        setLoading(false);
        return;
      }
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setLoading(true);
      setError(null);
      try {
        const query = new URLSearchParams(callQuery);
        if (next) query.set("cursor", next);
        const response = await fetch(
          `/api/team/inbox/threads/${encodeURIComponent(threadId)}/calls?${query}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!response.ok) {
          if ([401, 403, 404].includes(response.status)) {
            setCalls([]);
            setCursor(null);
          }
          throw new Error();
        }
        const parsed = InboxCallHistorySchema.safeParse(await response.json());
        if (!parsed.success || parsed.data.threadId !== threadId)
          throw new Error();
        if (controller.signal.aborted) return;
        setCalls((previous) =>
          Array.from(
            new Map(
              [...(next ? previous : []), ...parsed.data.calls].map((call) => [
                call.id,
                call,
              ]),
            ).values(),
          ),
        );
        setCursor(parsed.data.nextCursor);
        setLoaded(true);
      } catch {
        if (!controller.signal.aborted)
          setError(
            "Call history could not load. You can still read messages and book below.",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [threadId, callQuery],
  );
  React.useEffect(() => {
    void load();
    return () => abort.current?.abort();
  }, [load]);
  React.useEffect(() => {
    if (!contactId || !showNotes) return;
    const controller = new AbortController();
    setNoteError(null);
    void (async () => {
      try {
        const response = await fetch(
          `/api/team/contacts/notes?contactId=${encodeURIComponent(contactId)}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!response.ok) {
          if ([401, 403, 404].includes(response.status)) setNotes([]);
          throw new Error();
        }
        const result = (await response.json()) as {
          ok?: boolean;
          contactId?: string;
          notes?: ContactNoteSummary[];
        };
        if (
          !result.ok ||
          result.contactId !== contactId ||
          !Array.isArray(result.notes)
        )
          throw new Error();
        if (!controller.signal.aborted)
          setNotes(
            result.notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
          );
      } catch {
        if (!controller.signal.aborted)
          setNoteError("Recent notes could not load.");
      }
    })();
    return () => controller.abort();
  }, [contactId, showNotes, noteAttempt]);
  const linkedNotes = new Set(
    calls.map((call) => call.noteTaskId).filter(Boolean),
  );
  const recentNotes = customerNotes(
    notes?.filter((note) => !linkedNotes.has(note.id)) ?? [],
  );
  return (
    <div
      className="space-y-4 border-t border-[color:var(--team-border)] pt-4"
      data-inbox-conversation-context
    >
      {threadId ? (
        <section aria-label="Call history" className="space-y-2">
          <h3 className="text-sm font-semibold">Call history</h3>
          {loading && !loaded ? (
            <p role="status" className="text-sm">
              Loading calls…
            </p>
          ) : null}
          {loaded && calls.length === 0 ? (
            <p className="text-sm text-[color:var(--team-text-muted)]">
              No calls recorded for this conversation yet.
            </p>
          ) : null}
          {calls.map((call, index) => (
            <details
              key={call.id}
              open={index === 0 ? true : undefined}
              className="rounded-xl border border-[color:var(--team-border)] p-3"
            >
              <summary className="cursor-pointer text-sm font-medium">
                {call.direction.toLowerCase().startsWith("in")
                  ? "Incoming call"
                  : "Outgoing call"}{" "}
                · {date(call.createdAt)}
                {call.durationSec != null
                  ? ` · ${Math.floor(call.durationSec / 60)}m ${call.durationSec % 60}s`
                  : ""}
              </summary>
              <div className="mt-3 space-y-3 text-sm">
                {call.summary ? (
                  <div>
                    <p className="mb-1 font-semibold">Summary</p>
                    <p className="whitespace-pre-wrap break-words">
                      {call.summary}
                    </p>
                  </div>
                ) : null}
                {call.transcript ? (
                  <div>
                    <p className="mb-1 font-semibold">Transcript</p>
                    <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                      {call.transcript}
                    </p>
                  </div>
                ) : (
                  <p className="text-[color:var(--team-text-muted)]">
                    No transcript is available for this call.
                  </p>
                )}
              </div>
            </details>
          ))}
          {error ? (
            <div role="alert" className="space-y-2 text-sm">
              <p>{error}</p>
              <button
                type="button"
                disabled={loading}
                className={teamButtonClass("secondary", "sm")}
                onClick={() => void load(cursor)}
              >
                Retry calls
              </button>
            </div>
          ) : cursor ? (
            <button
              type="button"
              disabled={loading}
              className={teamButtonClass("secondary", "sm")}
              onClick={() => void load(cursor)}
            >
              {loading ? "Loading…" : "Older calls"}
            </button>
          ) : null}
        </section>
      ) : null}
      {children}
      {showNotes && contactId ? (
        <section aria-label="Recent notes" className="space-y-2">
          <h3 className="text-sm font-semibold">Recent notes</h3>
          {noteError ? (
            <div role="alert">
              <p>{noteError}</p>
              <button
                type="button"
                className={teamButtonClass("secondary", "sm")}
                onClick={() => setNoteAttempt((n) => n + 1)}
              >
                Retry notes
              </button>
            </div>
          ) : !notes ? (
            <p role="status">Loading notes…</p>
          ) : recentNotes.length ? (
            recentNotes.slice(0, noteLimit).map((note) => (
              <article
                key={note.id}
                className="rounded-xl border border-[color:var(--team-border)] p-3 text-sm"
              >
                <time className="text-xs text-[color:var(--team-text-muted)]">
                  {date(note.createdAt)}
                </time>
                <p className="mt-2 whitespace-pre-wrap break-words">
                  {note.body}
                </p>
              </article>
            ))
          ) : (
            <p className="text-sm text-[color:var(--team-text-muted)]">
              No other notes yet.
            </p>
          )}
          {recentNotes.length > noteLimit ? (
            <button
              type="button"
              className={teamButtonClass("secondary", "sm")}
              onClick={() => setNoteLimit((n) => n + 5)}
            >
              More notes
            </button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
