"use client";
import React from "react";
import { flushSync } from "react-dom";
import {
  parseInboxThreadPagePayload,
  type InboxThreadMessagePage,
} from "../inbox-thread-page";
import type { MessageDetail } from "../inbox-loader";
import { InboxMessage } from "./InboxMessage";
import { teamButtonClass } from "./team-ui";

function merge(older: MessageDetail[], current: MessageDetail[]) {
  return Array.from(
    new Map(
      [...older, ...current].map((message) => [message.id, message]),
    ).values(),
  ).sort(
    (a, b) =>
      (a.createdAt ?? "").localeCompare(b.createdAt ?? "") ||
      a.id.localeCompare(b.id),
  );
}
/** Prepend older pages without removing the page the reader is looking at. */
export function InboxMessageHistoryClient({
  messages,
  page,
  query = "",
  ...context
}: {
  messages: MessageDetail[];
  page?: InboxThreadMessagePage;
  query?: string;
} & Omit<React.ComponentProps<typeof InboxMessage>, "message">) {
  const [older, setOlder] = React.useState<MessageDetail[]>([]);
  const [cursor, setCursor] = React.useState(page?.olderCursor ?? null);
  const [error, setError] = React.useState<string | null>(null);
  const [denied, setDenied] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);
  React.useEffect(() => {
    if (!older.length) setCursor(page?.olderCursor ?? null);
  }, [page?.olderCursor, older.length]);
  async function load() {
    if (!cursor || pending) return;
    const controller = new AbortController();
    abort.current = controller;
    setPending(true);
    setError(null);
    try {
      const params = new URLSearchParams(query);
      params.set("cursor", cursor);
      params.set("limit", String(page?.limit ?? 50));
      const response = await fetch(
        `/api/team/inbox/threads/${encodeURIComponent(context.threadId)}?${params}`,
        { cache: "no-store", signal: controller.signal },
      );
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) {
          setDenied(true);
          setOlder([]);
        }
        throw new Error(
          [409, 422].includes(response.status)
            ? "History changed. Return to Latest messages, then try again."
            : "Older messages could not load. Your current messages are still here.",
        );
      }
      const parsed = parseInboxThreadPagePayload(
        await response.json(),
        context.threadId,
        page?.limit ?? 50,
        "history",
      );
      if (
        !parsed ||
        parsed.thread["channel"] !== context.channel ||
        (parsed.thread["inboxSegment"] ?? "residential") !==
          (context.segment ?? "residential") ||
        (parsed.thread["partnerAccountId"] ?? null) !==
          (context.accountId ?? null)
      )
        throw new Error(
          "This conversation changed. Refresh before loading more messages.",
        );
      if (controller.signal.aborted) return;
      const container = document.getElementById("inbox-thread-scroll");
      const first = container?.querySelector("[data-message-id]");
      const top = first?.getBoundingClientRect().top;
      const pageMessages = (
        parsed.messages as unknown as MessageDetail[]
      ).filter((message) => message.metadata?.["draft"] !== true);
      // Use the existing message as the anchor; unrelated call/image layout changes
      // during the request must not be counted as newly prepended history.
      flushSync(() => {
        setOlder((previous) => merge(pageMessages, previous));
        setCursor(parsed.messagePage.olderCursor);
      });
      if (container && first && top !== undefined)
        container.scrollTop += first.getBoundingClientRect().top - top;
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : "Older messages could not load. Try again.",
        );
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <div data-inbox-message-history className="space-y-3">
      {cursor && !denied ? (
        <div className="text-center">
          <button
            type="button"
            onClick={() => void load()}
            disabled={pending}
            className={teamButtonClass("secondary", "sm")}
          >
            {pending
              ? "Loading older messages…"
              : error
                ? "Retry older messages"
                : "Older messages"}
          </button>
        </div>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900"
        >
          {denied
            ? "This conversation is no longer available. Return to the inbox."
            : error}
        </p>
      ) : null}
      {!denied
        ? merge(older, messages).map((message) => (
            <InboxMessage key={message.id} message={message} {...context} />
          ))
        : null}
    </div>
  );
}
