"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  confirmedReceivedPayment,
  receivedPaymentRequest,
  ReceivedPaymentPageSchema,
  type ReceivedPaymentCandidate,
} from "./lib/received-payments";

const money = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
const button =
  "min-h-11 rounded-md border border-white/20 px-3 py-2 text-sm font-semibold disabled:opacity-50";

export function MobileReceivedPayments({ ownerId }: { ownerId: string }) {
  const router = useRouter();
  const lock = useRef(false);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState<ReceivedPaymentCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [acknowledged, setAcknowledged] = useState(false);
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function load() {
    if (lock.current) return;
    lock.current = true;
    setOpen(true);
    setBusy(true);
    setLoaded(false);
    setSelected(new Set());
    setAcknowledged(false);
    setErrors({});
    setMessage("Loading completed jobs…");
    const found = new Map<string, ReceivedPaymentCandidate>();
    try {
      let after: string | null = null;
      const cursors = new Set<string>();
      do {
        const response: Response = await fetch(
          `/api/mobile/payments/received${after ? `?after=${encodeURIComponent(after)}` : ""}`,
          { cache: "no-store", signal: AbortSignal.timeout(20_000) },
        );
        if (!response.ok)
          throw new Error("Could not load payment balances. Try again.");
        const page = ReceivedPaymentPageSchema.parse(await response.json());
        for (const job of page.records) found.set(job.id, job);
        after = page.nextAfter;
        if (after && cursors.has(after))
          throw new Error(
            "The job list changed. Reload before selecting payments.",
          );
        if (after) cursors.add(after);
      } while (after);
      setJobs(
        [...found.values()].sort(
          (a, b) =>
            (a.startAt ?? "").localeCompare(b.startAt ?? "") ||
            a.name.localeCompare(b.name),
        ),
      );
      setLoaded(true);
      setMessage(
        found.size
          ? "Select jobs whose payments you already received."
          : "No completed jobs have an outstanding balance.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not load balances.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function confirm() {
    if (lock.current || !acknowledged || !loaded || !selected.size) return;
    lock.current = true;
    setBusy(true);
    setErrors({});
    const batch = jobs.filter((job) => selected.has(job.id) && !job.blocked);
    const confirmed = new Set<string>();
    const failures: Record<string, string> = {};
    try {
      for (const [index, job] of batch.entries()) {
        setMessage(`Confirming ${index + 1} of ${batch.length}…`);
        try {
          const attempt = await receivedPaymentRequest(ownerId, job);
          const response = await fetch(
            `/api/mobile/appointments/${encodeURIComponent(job.id)}/manual-payments`,
            {
              method: "POST",
              signal: AbortSignal.timeout(30_000),
              headers: {
                "Content-Type": "application/json",
                "Idempotency-Key": attempt.key,
                "If-Match": job.version,
              },
              body: JSON.stringify(attempt.body),
            },
          );
          const payload: unknown = await response.json();
          if (
            !response.ok ||
            !confirmedReceivedPayment(
              payload,
              job,
              ownerId,
              attempt.body.clientRequestId,
            )
          ) {
            const detail =
              payload &&
              typeof payload === "object" &&
              "message" in payload &&
              typeof payload.message === "string"
                ? payload.message
                : "No verified receipt returned. Retry to check the same request.";
            failures[job.id] = detail;
          } else confirmed.add(job.id);
        } catch {
          failures[job.id] =
            "The result could not be verified. Retry to check the same request.";
        }
      }
      setJobs((current) => current.filter((job) => !confirmed.has(job.id)));
      setSelected(
        (current) => new Set([...current].filter((id) => !confirmed.has(id))),
      );
      setErrors(failures);
      setAcknowledged(false);
      setMessage(
        `${confirmed.size} payment${confirmed.size === 1 ? "" : "s"} confirmed.${Object.keys(failures).length ? ` ${Object.keys(failures).length} need attention below.` : ""}`,
      );
      router.refresh();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const eligible = jobs.filter((job) => !job.blocked);
  const total = jobs
    .filter((job) => selected.has(job.id))
    .reduce((sum, job) => sum + job.balanceCents, 0);
  return (
    <div className="mt-4 border-t border-white/10 pt-4">
      <button
        className={button}
        disabled={busy}
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : void load())}
      >
        {open ? "Close payment selection" : "Mark payments received"}
      </button>
      {open ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-slate-300">
            Clear balances for completed jobs you have already been paid for.
            Payment method and receipt date can remain unspecified.
          </p>
          <p role="status" aria-live="polite" className="text-sm">
            {message}
          </p>
          {loaded && jobs.length ? (
            <>
              <div className="flex flex-wrap gap-2">
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setSelected(new Set(eligible.map((job) => job.id)));
                    setAcknowledged(false);
                  }}
                >
                  Select all eligible ({eligible.length})
                </button>
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setSelected(new Set());
                    setAcknowledged(false);
                  }}
                >
                  Clear selection
                </button>
              </div>
              <fieldset
                disabled={busy}
                className="max-h-96 space-y-2 overflow-y-auto rounded-md border border-white/10 p-2"
              >
                <legend className="sr-only">
                  Completed jobs with balances
                </legend>
                {jobs.map((job) => (
                  <div key={job.id}>
                    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded p-2">
                      <input
                        type="checkbox"
                        className="mt-1 h-5 w-5 shrink-0"
                        disabled={job.blocked}
                        checked={selected.has(job.id)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelected((current) => {
                            const next = new Set(current);
                            if (checked) next.add(job.id);
                            else next.delete(job.id);
                            return next;
                          });
                          setAcknowledged(false);
                        }}
                      />
                      <span className="min-w-0 flex-1 break-words text-sm">
                        <span className="font-semibold">{job.name}</span>
                        <br />
                        <span className="text-slate-400">
                          {job.startAt
                            ? new Date(job.startAt).toLocaleDateString(
                                "en-US",
                                { timeZone: "America/New_York" },
                              )
                            : "No scheduled date"}
                        </span>
                        {job.blocked ? (
                          <span className="block text-amber-200">
                            Payment activity needs review first.
                          </span>
                        ) : null}
                      </span>
                      <span className="text-sm font-semibold">
                        {money(job.balanceCents)}
                      </span>
                    </label>
                    {errors[job.id] ? (
                      <p role="alert" className="px-2 text-sm text-amber-200">
                        {job.name}: {errors[job.id]}
                      </p>
                    ) : null}
                  </div>
                ))}
              </fieldset>
              <label className="flex min-h-11 items-start gap-3 text-sm">
                <input
                  className="mt-1 h-5 w-5 shrink-0"
                  type="checkbox"
                  disabled={busy || !selected.size}
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                />
                <span>
                  I confirm payment was already received for these{" "}
                  {selected.size} jobs, totaling {money(total)}.
                </span>
              </label>
              <button
                className={`${button} w-full bg-emerald-300 text-slate-950`}
                disabled={busy || !selected.size || !acknowledged}
                onClick={() => void confirm()}
              >
                {busy
                  ? "Saving confirmations…"
                  : `Mark ${selected.size} payment${selected.size === 1 ? "" : "s"} received`}
              </button>
            </>
          ) : null}
          <button
            className={button}
            disabled={busy}
            onClick={() => void load()}
          >
            Reload balances
          </button>
        </div>
      ) : null}
    </div>
  );
}
