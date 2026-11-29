"use client";
import { caughtMessage } from "@/app/team/lib/response-detail";
import { useEffect, useState } from "react";
import { callingApi, callTime } from "./calls-client";
type Config = {
  campaignIds: string[];
  assigneeId: string;
  resultField: string;
  companyField: string;
  callbackField: string;
  readyResults: string[];
  callbackResults: string[];
  dncResults: string[];
};
type Sample = {
  sourceEventId: string;
  business: string;
  phone: string;
  contactName: string;
  vaName?: string;
  campaignName?: string;
  notes: string;
  callbackAt: string | null;
  kind: string;
  match?: string;
  errors: string[];
};
type Settings = {
  config: Partial<Config>;
  version: number;
  configured: boolean;
  enabled: boolean;
  verifiedAt: string | null;
  lastScanAt: string | null;
  lastError: string | null;
  counts: { pending: number; review: number };
  issues: Array<{
    id: string;
    payload: Sample;
    error: string;
    updatedAt: string;
    candidates: Array<{
      companyId: string;
      contactId: string;
      business: string;
      name: string;
    }>;
  }>;
  members: Array<{ id: string; name: string }>;
  memberId: string;
};
export function BatchDialerSettings({ onUpdated }: { onUpdated: () => void }) {
  const [data, setData] = useState<Settings | null>(null),
    [config, setConfig] = useState<Config | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [matchSelections, setMatchSelections] = useState<
    Record<string, string>
  >({});
  const [lists, setLists] = useState({
    campaignIds: "",
    readyResults: "",
    callbackResults: "",
    dncResults: "",
  });
  const [preview, setPreview] = useState<{
      previewId: string;
      samples: Sample[];
      canVerify?: boolean;
      nextPage?: string | null;
      kind: "mapping" | "backfill";
    } | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  async function load() {
    const d = await callingApi<Settings>("integrations/batchdialer");
    setData(d);
    const c = {
      campaignIds: [],
      assigneeId: d.memberId,
      resultField: "disposition",
      companyField: "customfields.company",
      callbackField: "customfields.callback",
      readyResults: ["Ready for owner"],
      callbackResults: ["Owner callback requested"],
      dncResults: ["Do not contact"],
      ...d.config,
    };
    setConfig(c);
    setLists({
      campaignIds: c.campaignIds.join(", "),
      readyResults: c.readyResults.join(", "),
      callbackResults: c.callbackResults.join(", "),
      dncResults: c.dncResults.join(", "),
    });
  }
  useEffect(() => {
    void load().catch((e) => setMessage(caughtMessage(e)));
  }, []);
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await work();
      onUpdated();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  if (!data || !config)
    return (
      <div className="calls-settings">
        {message || "Loading integration settings…"}
      </div>
    );
  async function showPreview(kind: "mapping" | "backfill", cursor?: string) {
    const p = await callingApi<{
      previewId: string;
      samples: Sample[];
      canVerify?: boolean;
      nextPage?: string | null;
    }>(
      "integrations/batchdialer",
      kind === "mapping"
        ? { action: "preview_mapping" }
        : { action: "backfill_preview", date, ...(cursor ? { cursor } : {}) },
    );
    setPreview({ ...p, kind });
    setSelected([]);
  }
  return (
    <div className="calls-settings">
      <h3>BatchDialer connection</h3>
      <p>
        {data.configured
          ? "API key configured"
          : "Add BATCHDIALER_API_KEY to the API and worker environment."}{" "}
        · {data.verifiedAt ? "Mapping verified" : "Mapping check needed"} ·{" "}
        {data.enabled ? "Intake enabled" : "Intake paused"}
      </p>
      {data.lastScanAt ? (
        <p>
          Last source scan: {callTime(data.lastScanAt)} · {data.counts.pending}{" "}
          pending · {data.counts.review} need attention
        </p>
      ) : null}
      {data.lastError ? <p role="alert">{data.lastError}</p> : null}
      {message ? <p role="status">{message}</p> : null}
      <fieldset disabled={busy}>
        <legend>Campaign and field mapping</legend>
        <label>
          Campaign IDs{" "}
          <input
            value={lists.campaignIds}
            onChange={(e) =>
              setLists({ ...lists, campaignIds: e.target.value })
            }
            placeholder="123, 456"
          />
        </label>
        <label>
          Assign handoffs to{" "}
          <select
            value={config.assigneeId}
            onChange={(e) =>
              setConfig({ ...config, assigneeId: e.target.value })
            }
          >
            {data.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <details>
          <summary>Call results and source fields</summary>
          {(
            [
              ["readyResults", "Ready for owner results"],
              ["callbackResults", "Callback results"],
              ["dncResults", "Do not contact results"],
            ] as const
          ).map(([field, label]) => (
            <label key={field}>
              {label}
              <input
                value={lists[field]}
                onChange={(e) =>
                  setLists({ ...lists, [field]: e.target.value })
                }
              />
            </label>
          ))}
          <label>
            Call history result field{" "}
            <input
              value={config.resultField}
              onChange={(e) =>
                setConfig({ ...config, resultField: e.target.value })
              }
            />
          </label>
          <label>
            Business field{" "}
            <input
              value={config.companyField}
              onChange={(e) =>
                setConfig({ ...config, companyField: e.target.value })
              }
            />
          </label>
          <label>
            Callback field{" "}
            <input
              value={config.callbackField}
              onChange={(e) =>
                setConfig({ ...config, callbackField: e.target.value })
              }
            />
          </label>
          <p>
            If these custom fields are absent, BatchDialer call notes can
            supply:
          </p>
          <pre>
            Business: Example business{"\n"}Contact: Contact name{"\n"}Callback:
            2026-10-05 09:00{"\n"}Notes: Why the owner should call
          </pre>
          <p>
            Callback times without an offset use Eastern time. Configure both
            handoff call results with “Do not Redial Contact” in BatchDialer.
          </p>
        </details>
        <button
          onClick={() =>
            void run(async () => {
              await callingApi(
                "integrations/batchdialer",
                {
                  action: "configure",
                  config: {
                    ...config,
                    ...Object.fromEntries(
                      Object.entries(lists).map(([k, v]) => [
                        k,
                        v
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      ]),
                    ),
                  },
                },
                data.version,
              );
              setPreview(null);
              await load();
              setMessage("Settings saved. Check a sample handoff next.");
            })
          }
        >
          Save settings
        </button>
        <button
          disabled={!data.configured}
          onClick={() => void run(() => showPreview("mapping"))}
        >
          Check sample handoffs
        </button>
      </fieldset>
      <details>
        <summary>Import existing open handoffs</summary>
        <p>
          Preview a day of BatchDialer history, then select only businesses that
          still need your call.
        </p>
        <label>
          Call date{" "}
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <button
          disabled={busy || !data.configured}
          onClick={() => void run(() => showPreview("backfill"))}
        >
          Preview history
        </button>
      </details>
      {preview ? (
        <fieldset disabled={busy}>
          <legend>
            {preview.kind === "mapping"
              ? "Check the mapping"
              : "Review open handoffs"}
          </legend>
          {preview.samples.length ? (
            preview.samples.map((s) => (
              <article key={s.sourceEventId}>
                <strong>{s.business || "Business name missing"}</strong>
                <p>
                  {s.contactName} · {s.phone} · {s.kind}
                </p>
                <p>
                  VA: {s.vaName || "Not supplied"} · Campaign:{" "}
                  {s.campaignName || "Not supplied"}
                </p>
                <p>{s.notes}</p>
                {s.match ? <p>{s.match}</p> : null}
                {s.callbackAt ? (
                  <p>Callback: {callTime(s.callbackAt)}</p>
                ) : null}
                {s.errors.length ? (
                  <p role="alert">{s.errors.join("; ")}</p>
                ) : preview.kind === "backfill" ? (
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.includes(s.sourceEventId)}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, s.sourceEventId]
                            : selected.filter((x) => x !== s.sourceEventId),
                        )
                      }
                    />
                    This handoff still needs my call
                  </label>
                ) : null}
              </article>
            ))
          ) : (
            <p>
              No matching handoffs in this page. Save a test handoff in an
              allowed campaign or load another page.
            </p>
          )}
          {preview.kind === "mapping" ? (
            <button
              disabled={!preview.canVerify}
              onClick={() =>
                void run(async () => {
                  await callingApi("integrations/batchdialer", {
                    action: "verify",
                    previewId: preview.previewId,
                  });
                  setPreview(null);
                  await load();
                  setMessage(
                    "Mapping verified. Enable intake in the worker environment after the pilot checks.",
                  );
                })
              }
            >
              Confirm mapping
            </button>
          ) : (
            <>
              <button
                disabled={!selected.length}
                onClick={() =>
                  void run(async () => {
                    await callingApi("integrations/batchdialer", {
                      action: "backfill_apply",
                      previewId: preview.previewId,
                      openEventIds: selected,
                      openConfirmed: true,
                    });
                    setPreview(null);
                    await load();
                    setMessage(
                      "Selected handoffs processed. Check any exceptions below.",
                    );
                  })
                }
              >
                Import selected open handoffs
              </button>
              {preview.nextPage ? (
                <button
                  onClick={() =>
                    void run(() => showPreview("backfill", preview.nextPage!))
                  }
                >
                  Next history page
                </button>
              ) : null}
            </>
          )}
        </fieldset>
      ) : null}
      {data.issues.length ? (
        <details>
          <summary>{data.issues.length} handoffs need attention</summary>
          {data.issues.map((issue) => (
            <article key={issue.id}>
              <strong>
                {issue.payload.business || "Incomplete handoff"} · Batch call{" "}
                {issue.id}
              </strong>
              <p>{issue.error}</p>
              <p>
                Correct the source information in BatchDialer, then retry this
                handoff.
              </p>
              {issue.candidates?.length ? (
                <div>
                  <label>
                    Match to an existing business contact
                    <select
                      value={matchSelections[issue.id] ?? ""}
                      onChange={(e) =>
                        setMatchSelections({
                          ...matchSelections,
                          [issue.id]: e.target.value,
                        })
                      }
                    >
                      <option value="">Choose a contact…</option>
                      {issue.candidates.map((c) => (
                        <option
                          key={c.companyId + ":" + c.contactId}
                          value={c.companyId + ":" + c.contactId}
                        >
                          {c.business} · {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    disabled={busy || !matchSelections[issue.id]}
                    onClick={() =>
                      void run(async () => {
                        const [companyId, contactId] =
                          matchSelections[issue.id]!.split(":");
                        await callingApi(
                          "integrations/batchdialer",
                          {
                            action: "resolve_match",
                            eventId: issue.id,
                            companyId,
                            contactId,
                          },
                          issue.updatedAt,
                        );
                        await load();
                      })
                    }
                  >
                    Confirm this match
                  </button>
                </div>
              ) : null}
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await callingApi("integrations/batchdialer", {
                      action: "retry",
                      eventId: issue.id,
                    });
                    await load();
                  })
                }
              >
                Retry
              </button>
            </article>
          ))}
        </details>
      ) : null}
    </div>
  );
}
