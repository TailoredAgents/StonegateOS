"use client";
import * as React from "react";
import { responseMessage, caughtMessage } from "../lib/response-detail";
import { readCompanyItems } from "../lib/company-response";
import { MoreHorizontal } from "lucide-react";
import { TeamWorkflowDrawer } from "./TeamWorkflowDrawer";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { isTeamMutationSuccessEnvelope } from "../lib/mutation-feedback";
export function InboxContextAssignment({
  threadId,
  messages,
  complete,
  mobile = false,
}: {
  threadId: string;
  messages: Array<{ id: string; body: string }>;
  complete: boolean;
  mobile?: boolean;
}) {
  const router = useRouter();
  const [segment, setSegment] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [companies, setCompanies] = React.useState<
    Array<{ id: string; name: string }>
  >([]);
  const [accountId, setAccountId] = React.useState("");
  const [ids, setIds] = React.useState(messages.map((m) => m.id));
  const [wholeThread, setWholeThread] = React.useState(false);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const op = React.useRef<{ body: string; key: string } | null>(null);
  React.useEffect(() => {
    if (segment !== "partners") return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      fetch(`/api/team/companies?q=${encodeURIComponent(query)}`, {
        signal: controller.signal,
      })
        .then(async (r) => {
          const p: unknown = await r.json();
          if (!r.ok)
            throw new Error(
              responseMessage(p, "Companies could not be loaded."),
            );
          if (!controller.signal.aborted) setCompanies(readCompanyItems(p));
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(caughtMessage(e));
        });
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [segment, query]);
  async function assign() {
    setBusy(true);
    setError("");
    const body = JSON.stringify({
      threadId,
      segment,
      accountId: segment === "partners" ? accountId : null,
      messageIds: ids,
      wholeThread: wholeThread && complete && ids.length === messages.length,
    });
    if (op.current?.body !== body)
      op.current = { body, key: crypto.randomUUID() };
    try {
      const r = await fetch("/api/team/inbox/context", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": op.current.key,
        },
        body,
      });
      const p: unknown = await r.json();
      if (!r.ok || !isTeamMutationSuccessEnvelope<{ threadId: string }>(p))
        throw new Error(
          responseMessage(p, "Assignment could not be confirmed."),
        );
      router.push(
        `${mobile ? "/mobile?screen=inbox&" : "/team/inbox?"}segment=${segment}&threadId=${p.data.threadId}` as Route,
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3 border-t border-[color:var(--team-border)] p-4">
      <p className="text-sm font-semibold">
        Choose where these messages belong
      </p>
      <div className="flex flex-wrap gap-2">
        {["residential", "partners"].map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={segment === key}
            onClick={() => setSegment(key)}
            className={`min-h-11 rounded-xl border px-4 text-sm ${segment === key ? "border-sky-500 bg-sky-100 text-slate-900" : "border-current/20"}`}
          >
            {key === "partners" ? "Company" : "Residential"}
          </button>
        ))}
      </div>
      {segment === "partners" ? (
        <div className="space-y-2">
          <label className="block text-sm">
            Company
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-current/20 bg-transparent px-3"
              placeholder="Search companies"
            />
          </label>
          <select
            aria-label="Choose company"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="min-h-11 w-full rounded-xl border border-current/20 bg-transparent px-3"
          >
            <option value="">Select company</option>
            {companies.map((c) => (
              <option className="text-slate-900" key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <a
            className="inline-flex min-h-11 items-center text-sm underline"
            href={
              mobile
                ? "/mobile?screen=partners&p_setup=create"
                : "/team/partners?p_admin=accounts&p_setup=create"
            }
          >
            Add company
          </a>
        </div>
      ) : null}
      <details>
        <summary className="min-h-11 cursor-pointer content-center text-sm">
          {ids.length} messages selected
        </summary>
        <div className="max-h-48 overflow-auto">
          {messages.map((m) => (
            <label
              key={m.id}
              className="flex min-h-11 items-start gap-2 py-2 text-sm"
            >
              <input
                className="mt-1"
                type="checkbox"
                checked={ids.includes(m.id)}
                onChange={(e) =>
                  setIds((current) =>
                    e.target.checked
                      ? [...current, m.id]
                      : current.filter((id) => id !== m.id),
                  )
                }
              />
              <span className="line-clamp-2">{m.body}</span>
            </label>
          ))}
        </div>
      </details>
      {complete && ids.length === messages.length ? (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={wholeThread}
            onChange={(event) => setWholeThread(event.target.checked)}
          />
          I verified the whole conversation belongs here
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-rose-600">
          {error}
        </p>
      ) : null}
      <button
        type="button"
        disabled={
          busy ||
          !segment ||
          (segment === "partners" && !accountId) ||
          !ids.length
        }
        onClick={() => void assign()}
        className="min-h-11 rounded-xl bg-[#365f72] px-4 text-sm font-semibold text-white disabled:opacity-50"
      >
        {busy ? "Saving…" : "Assign messages"}
      </button>
    </div>
  );
}

export function InboxAssignmentAction(
  props: React.ComponentProps<typeof InboxContextAssignment>,
) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button
        type="button"
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg"
        aria-label="Assign conversation"
        onClick={() => setOpen(true)}
      >
        <MoreHorizontal size={18} />
      </button>
      {open ? (
        <TeamWorkflowDrawer
          title="Assign messages"
          onClose={() => setOpen(false)}
        >
          <InboxContextAssignment {...props} />
        </TeamWorkflowDrawer>
      ) : null}
    </>
  );
}
