"use client";
import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Radar,
  ArrowUpRight,
  RefreshCw,
  MessageSquare,
  Plus,
  Search,
  Check,
} from "lucide-react";
import type { Workspace, Opportunity, Settings } from "./types";
import { statuses, signalLabels } from "./types";
type ApiError = {
  error?: { message?: string };
  error_description?: string;
  message?: string;
};
const date = (v: string) =>
  new Date(v).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
export function IntelligenceWorkspace({ initial }: { initial: Workspace }) {
  const [data, setData] = useState(initial),
    [tab, setTab] = useState("queue"),
    [page, setPage] = useState(1),
    [filter, setFilter] = useState("active"),
    [selected, setSelected] = useState(initial.detail?.["id"] || ""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [error, setError] = useState("");
  const detailRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected && window.matchMedia("(max-width:1000px)").matches)
      detailRef.current?.scrollIntoView({ block: "start" });
  }, [selected]);
  const detail =
    data.detail?.["id"] === selected
      ? data.detail
      : data.items.find((o) => o["id"] === selected);
  async function refresh(nextPage = page, nextFilter = filter, id = selected) {
    const r = await fetch(
        `/api/team/lead-intelligence?page=${nextPage}&filter=${nextFilter}${id ? "&opportunity=" + id : ""}`,
        { cache: "no-store" },
      ),
      v = (await r.json()) as Workspace & ApiError;
    if (!r.ok)
      throw Error(
        v.error?.message ||
          v.error_description ||
          v.message ||
          "Could not refresh.",
      );
    setData(v);
    setPage(nextPage);
    setFilter(nextFilter);
    setSelected(id);
  }
  async function action(value: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/team/lead-intelligence", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": crypto.randomUUID(),
          },
          body: JSON.stringify(value),
        }),
        v = (await r.json()) as { data?: unknown } & ApiError;
      if (!r.ok)
        throw Error(
          v.error?.message ||
            v.error_description ||
            v.message ||
            "Could not save.",
        );
      await refresh();
      setNotice(
        value["operation"] === "prospect"
          ? "Contact and sales opportunity linked. No outreach was sent."
          : "Saved.",
      );
      return v;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save.");
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function navigate(nextPage = page, nextFilter = filter, id = selected) {
    setBusy(true);
    setError("");
    try {
      await refresh(nextPage, nextFilter, id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not refresh.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="intel-heading">
        <div>
          <span className="intel-eyebrow">
            <Radar size={16} /> FIND THE RIGHT CONVERSATIONS
          </span>
          <h1>Lead Intelligence</h1>
          <p>Find a need. Start a conversation. Build a relationship.</p>
        </div>
        <button onClick={() => void navigate()} disabled={busy}>
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      <div className="intel-stats">
        <div>
          <span>Collection</span>
          <strong>
            {data.settings.enabled && data.configured.worker
              ? "Scheduled"
              : "Paused"}
          </strong>
          <small>
            {data.sources.filter((s) => s.enabled).length} active groups
          </small>
        </div>
        <div>
          <span>Review queue</span>
          <strong>{data.count}</strong>
          <small>Matches in this view</small>
        </div>
        <div>
          <span>Monthly pilot allowance</span>
          <strong>
            ${data.used.toFixed(2)}{" "}
            <em>
              / ${(data.settings["monthly_limit_micros"] / 1e6).toFixed(0)}
            </em>
          </strong>
          <small>
            ${data["confirmed"].toFixed(2)} confirmed/usage-based · $
            {data["pending"].toFixed(2)} pending reservations
          </small>
        </div>
      </div>
      {data.dailyUsed !== undefined && (
        <p className="intel-notice">
          Today: ${data.dailyUsed.toFixed(2)} / $1.50, including pending
          reservations. All scraping, AI and alerts share this
          Eastern-calendar-day limit.{" "}
          {data.dailyUsed >= 1.5
            ? "New paid work waits until the daily allowance resets."
            : data.dailyUsed > 1
              ? "Less than $0.50 remains, so collection may wait until tomorrow."
              : ""}
        </p>
      )}
      <nav className="intel-tabs" aria-label="Lead Intelligence views">
        {["queue", "groups", "settings"]
          .filter((t) => t !== "settings" || data.admin)
          .map((t) => (
            <button
              key={t}
              aria-current={tab === t ? "page" : undefined}
              onClick={() => setTab(t)}
            >
              {t === "queue"
                ? "Opportunity queue"
                : t === "groups"
                  ? "Public groups"
                  : "Settings & activity"}
            </button>
          ))}
      </nav>
      <div role="status" className="intel-notice">
        {notice}
      </div>
      {error && (
        <div role="alert" className="intel-error">
          {error}
        </div>
      )}
      {data.settings.enabled &&
        data.settings.monthly_limit_micros / 1e6 - data.used < 0.5 && (
          <p className="intel-notice" role="status">
            Collection is waiting for at least $0.50 of available monthly
            allowance. Existing matches remain available; pending provider
            charges may release allowance when reconciled.
          </p>
        )}
      {tab === "queue" && (
        <>
          <div className="intel-toolbar">
            <label>
              Show{" "}
              <select
                value={filter}
                onChange={(e) => void navigate(1, e.target.value, "")}
                disabled={busy}
              >
                {["active", "all", ...statuses].map((s) => (
                  <option key={s} value={s}>
                    {s === "active"
                      ? "Open opportunities"
                      : s === "all"
                        ? "All opportunities"
                        : s}
                  </option>
                ))}
              </select>
            </label>
            <span>
              Find local needs, even before someone asks for junk removal.
            </span>
          </div>
          {!data.items.length && !detail ? (
            <section className="intel-empty">
              <Radar size={42} />
              <h2>
                {data.sources.length
                  ? "Your next conversation starts here"
                  : "Add your first public group when you’re ready"}
              </h2>
              <p>
                {data.sources.length
                  ? "Qualified posts will appear here after collection and AI review. You can read the evidence, edit a suggested comment and decide whether to respond."
                  : "Choose active local communities with genuine conversations. Recent removal requests are not required. Nothing is collected or sent until you finish setup and turn it on."}
              </p>
              {data.admin && (
                <button className="primary" onClick={() => setTab("groups")}>
                  <Plus size={17} /> Manage groups
                </button>
              )}
            </section>
          ) : (
            <div className="intel-layout">
              <div className="intel-list" aria-label="Opportunities">
                {data.items.map((o) => (
                  <button
                    key={o["id"]}
                    className={`intel-card ${selected === o["id"] ? "selected" : ""}`}
                    onClick={() => void navigate(page, filter, o["id"])}
                  >
                    <span className="intel-card-top">
                      <span>{o.source_name}</span>
                      <b>
                        {o["score"] === null
                          ? "Pending"
                          : `${o["score"]} priority`}
                      </b>
                    </span>
                    <strong>
                      {o["qualification"]?.title ||
                        o.original_text.slice(0, 100)}
                    </strong>
                    <small className="intel-card-signal">
                      {o["qualification"]?.assessment
                        ? signalLabels[o["qualification"].assessment.signal]
                        : o["qualification"]
                          ? "Earlier assessment"
                          : "Awaiting review"}
                    </small>
                    <p>
                      {o["qualification"]?.reason ||
                        "Waiting for AI qualification."}
                    </p>
                    <span className="intel-card-bottom">
                      {o.author_name || "Unknown author"}
                      <span>{o["status"]}</span>
                    </span>
                    {o.error_code && (
                      <small>
                        Needs attention: {o.error_code.replaceAll("_", " ")}
                      </small>
                    )}
                  </button>
                ))}
              </div>
              <section ref={detailRef} className="intel-detail">
                {detail ? (
                  <OpportunityDetail
                    key={detail["id"] + ":" + detail.revision}
                    o={detail}
                    canEdit={data.canEdit}
                    canConvert={data.canConvert}
                    busy={busy}
                    action={action}
                  />
                ) : (
                  <div className="intel-empty">
                    <MessageSquare size={32} />
                    <h2>Choose a conversation</h2>
                    <p>See the original post and why it might be a good fit.</p>
                  </div>
                )}
              </section>
            </div>
          )}
          <div className="intel-pagination">
            <button
              disabled={busy || page === 1}
              onClick={() => void navigate(page - 1)}
            >
              Previous
            </button>
            <span>
              Page {page} of {Math.max(1, Math.ceil(data.count / 30))}
            </span>
            <button
              disabled={busy || page * 30 >= data.count}
              onClick={() => void navigate(page + 1)}
            >
              Next
            </button>
          </div>
        </>
      )}
      {tab === "groups" && (
        <section className="intel-panel">
          <h2>Public Facebook groups</h2>
          <p>
            Add these later if you’re still choosing. Start with a few relevant
            groups; comments may be incomplete and replies are not monitored
            automatically.
          </p>
          {data.admin && (
            <form
              className="intel-source-form"
              onSubmit={(e) => {
                void (async () => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    f = new FormData(form);
                  if (
                    await action({
                      operation: "source",
                      name: f.get("name"),
                      url: f.get("url"),
                      enabled: true,
                    })
                  )
                    form.reset();
                })();
              }}
            >
              <label>
                Group name
                <input
                  name="name"
                  required
                  maxLength={100}
                  placeholder="Woodstock community"
                />
              </label>
              <label>
                Public group URL
                <input
                  name="url"
                  type="url"
                  required
                  maxLength={300}
                  placeholder="https://www.facebook.com/groups/…"
                />
              </label>
              <button className="primary" disabled={busy}>
                <Plus size={16} /> Add group
              </button>
            </form>
          )}
          {data.sources.length ? (
            data.sources.map((s) => (
              <div className="intel-source" key={s["id"]}>
                <div>
                  <strong>{s.name}</strong>
                  <small>
                    {s.last_attempt_at
                      ? `Last attempt: ${date(s.last_attempt_at)} - ${s.last_status || "unknown"}`
                      : "Not collected yet"}
                  </small>
                  <small>
                    {s.last_error
                      ? s.last_error.replaceAll("_", " ")
                      : "Feed and comment coverage may be incomplete"}
                  </small>
                  {s.notes && (
                    <details>
                      <summary>Group rules and research notes</summary>
                      <p>{s.notes}</p>
                    </details>
                  )}
                  <a href={s.url} target="_blank" rel="noopener noreferrer">
                    Open group <ArrowUpRight size={14} />
                  </a>
                </div>
                <span>{s.enabled ? "Included" : "Paused"}</span>
                {data.admin && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void action({
                        operation: "source",
                        ...s,
                        enabled: !s.enabled,
                      })
                    }
                  >
                    {s.enabled ? "Pause" : "Include"}
                  </button>
                )}
              </div>
            ))
          ) : (
            <div className="intel-empty">
              <p>No groups added yet. Your list is ready whenever you are.</p>
            </div>
          )}
        </section>
      )}
      {tab === "settings" && data.admin && (
        <>
          <SettingsForm
            key={JSON.stringify(data.settings)}
            data={data}
            busy={busy}
            action={action}
          />
          <section className="intel-panel">
            <h2>Recent collection runs</h2>
            <p>
              Uncertain paid requests are held for administrator review instead
              of automatically charging again.
            </p>
            {data.runs.length ? (
              data.runs.map((r) => (
                <div className="intel-source" key={r["id"]}>
                  <div>
                    <strong>{r["status"]}</strong>
                    <small>
                      {date(r.created_at)} Eastern · {r.imported} imported
                    </small>
                    {r.new_posts !== null && (
                      <small>
                        {r.new_posts} new / {r.duplicate_posts} already seen /{" "}
                        {r["lookback_hours"]}-hour search window
                      </small>
                    )}
                    {r.error_code && (
                      <small>{r.error_code.replaceAll("_", " ")}</small>
                    )}
                  </div>
                  {r["provider_id"] && (
                    <a
                      href={`https://console.apify.com/actors/runs/${r["provider_id"]}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Review run ↗
                    </a>
                  )}
                </div>
              ))
            ) : (
              <p>No collection runs yet.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
type Action = (
  value: Record<string, unknown>,
) => Promise<Record<string, unknown> | null>;
function SettingsForm({
  data,
  busy,
  action,
}: {
  data: Workspace;
  busy: boolean;
  action: Action;
}) {
  const [s, set] = useState<Settings>(data.settings);
  return (
    <section className="intel-panel">
      <h2>Start small. Stay in control.</h2>
      <div className="intel-readiness">
        {Object.entries(data.configured).map(([key, ok]) => (
          <span key={key} className={ok ? "ready" : ""}>
            {ok ? <Check size={14} /> : <span>○</span>}
            {key === "worker"
              ? "Server switch"
              : key === "ai"
                ? "OpenAI"
                : key === "apify"
                  ? "Apify key"
                  : "Twilio sending"}
            : {ok ? "ready" : "needed"}
          </span>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void action({ operation: "settings", ...s });
        }}
        className="intel-settings"
      >
        <label className="intel-check">
          <input
            type="checkbox"
            checked={s.enabled}
            onChange={(e) => set({ ...s, enabled: e.target.checked })}
          />{" "}
          Collect and qualify posts automatically
        </label>
        <label>
          What should we look for?
          <textarea
            rows={3}
            maxLength={1500}
            value={s.focus}
            onChange={(e) => set({ ...s, focus: e.target.value })}
          />
        </label>
        <div className="intel-form-grid">
          <label>
            Monthly allowance ($)
            <input
              type="number"
              min={0}
              max={10000}
              step={1}
              value={s["monthly_limit_micros"] / 1e6}
              onChange={(e) =>
                set({
                  ...s,
                  monthly_limit_micros: Number(e.target.value) * 1e6,
                })
              }
            />
          </label>
          <label>
            Collect every
            <select
              value={s["interval_minutes"]}
              onChange={(e) =>
                set({ ...s, interval_minutes: Number(e.target.value) })
              }
            >
              <option value={30}>9 AM / noon / 3 PM Eastern</option>
              <option value={60}>1 hour</option>
              <option value={180}>3 hours</option>
              <option value={360}>6 hours</option>
              <option value={720}>12 hours</option>
              <option value={1440}>24 hours</option>
            </select>
          </label>
        </div>
        <p className="intel-help">
          The daytime schedule scans at 9 AM, noon and 3 PM Eastern. The morning
          scan covers overnight activity. Completed bounded scans narrow the
          next search window, including scans with coverage warnings; repeat
          posts do not get another AI review or text. Processing and Facebook
          visibility add delay.
        </p>
        <p className="intel-help">
          The allowance covers this feature’s tracked runs, AI reservations and
          SMS reservations. Your Apify subscription and unrelated account usage
          are separate. SMS holds up to $0.50 per alert until Twilio reports its
          price; the unused hold is then released. Pending reservations are not
          confirmed charges. Unknown charges stay reserved. Collection stops
          when the allowance runs out.
        </p>
        <label className="intel-check">
          <input
            type="checkbox"
            checked={s.alerts_enabled}
            onChange={(e) => set({ ...s, alerts_enabled: e.target.checked })}
          />{" "}
          Text the selected teammate high-fit opportunities
        </label>
        <div className="intel-form-grid">
          <label>
            Receiving teammate
            <select
              value={s["recipient_user_id"]}
              onChange={(e) =>
                set({
                  ...s,
                  recipient_user_id: e.target.value,
                  recipient_phone:
                    data.members.find((m) => m["id"] === e.target.value)?.[
                      "phone"
                    ] || "",
                })
              }
            >
              <option value="">Choose teammate</option>
              {data.members.map((m) => (
                <option value={m["id"]} key={m["id"]}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Mobile phone
            <input
              type="tel"
              value={s["recipient_phone"]}
              onChange={(e) => set({ ...s, recipient_phone: e.target.value })}
              placeholder="10-digit US number"
            />
          </label>
          <label>
            Minimum opportunity priority
            <input
              type="number"
              min={0}
              max={100}
              value={s.minimum_score}
              onChange={(e) =>
                set({ ...s, minimum_score: Number(e.target.value) })
              }
            />
          </label>
        </div>
        <label>
          Optional daily alert limit (blank means no daily limit)
          <input
            type="number"
            min={1}
            max={1000}
            value={s["daily_alert_limit"] ?? ""}
            onChange={(e) =>
              set({
                ...s,
                daily_alert_limit: e.target.value
                  ? Number(e.target.value)
                  : null,
              })
            }
          />
        </label>
        <p className="intel-help">
          Only this recipient gets alerts. Alerts run 24/7, once per
          opportunity, subject to the displayed budget and optional daily limit.
          Alerts include the post, a short suggested comment and a CRM link.
          Older opportunities remain in the queue without a late text.
        </p>
        <button className="primary" disabled={busy}>
          Save settings
        </button>
      </form>
    </section>
  );
}
function OpportunityDetail({
  o,
  canEdit,
  canConvert,
  busy,
  action,
}: {
  o: Opportunity;
  canEdit: boolean;
  canConvert: boolean;
  busy: boolean;
  action: Action;
}) {
  const [draft, setDraft] = useState(o["draft"]),
    [notes, setNotes] = useState(o["notes"]),
    [status, setStatus] = useState(o["status"]),
    [copied, setCopied] = useState(false),
    [copyError, setCopyError] = useState(false),
    [promote, setPromote] = useState(false),
    [query, setQuery] = useState(""),
    [matches, setMatches] = useState<
      {
        id: string;
        name: string;
        organization: string;
      }[]
    >([]),
    [searchError, setSearchError] = useState("");
  const q = o["qualification"],
    a = q?.assessment;
  const sourceComment = a?.sourceCommentId
    ? o.comments.find((c) => c["id"] === a.sourceCommentId)
    : null;
  return (
    <>
      <div className="intel-detail-heading">
        <span className="intel-eyebrow">{o.source_name}</span>
        <h2>{q?.title || "Review this post"}</h2>
        <a
          className="intel-link"
          href={o["post_url"]}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open original post <ArrowUpRight size={16} />
        </a>
      </div>
      <div className="intel-detail-body">
        <div className="intel-post">
          <strong>{o.author_name || "Unknown author"}</strong>
          <small>
            {o.posted_at ? date(o.posted_at) + " Eastern" : "Date unavailable"}
            {!o.time_verified ? " · Date unverified" : ""}
          </small>
          <p>{o.original_text}</p>
        </div>
        {a ? (
          <section
            className="intel-assessment"
            aria-label="Opportunity assessment"
          >
            <span className="intel-signal">{signalLabels[a.signal]}</span>
            <dl className="intel-scores">
              <div>
                <dt>Solution fit</dt>
                <dd>
                  {a.solutionFit}
                  <small>/100</small>
                </dd>
              </div>
              <div>
                <dt>Buying intent</dt>
                <dd>
                  {a.buyingIntent}
                  <small>/100</small>
                </dd>
              </div>
              <div>
                <dt>Evidence confidence</dt>
                <dd className="intel-confidence">{a.confidence}</dd>
              </div>
            </dl>
            <p className="intel-help">
              Fit describes how we might help. Buying intent describes expressed
              purchasing interest. Neither score confirms a customer or budget.
              Buying intent is never added to or averaged into priority. Queue
              and alert priority use solution fit, with a confidence limit.
            </p>
            <p>
              <strong>Location:</strong> {a.location} -{" "}
              <strong>Urgency:</strong> {a.urgency}
            </p>
            <p>
              <strong>Scope:</strong> {a.serviceScope.replaceAll("_", " ")} -{" "}
              <strong>Suggested channel:</strong>{" "}
              {a.channel.replaceAll("_", " ")}
            </p>
            <h3>What they described</h3>
            <p>{a.problem}</p>
            <div className="intel-hypothesis">
              <h3>How we might help</h3>
              <span>Suggestion to verify</span>
              <p>{a.possibleHelp || "No supported solution hypothesis."}</p>
            </div>
            {a.discoveryQuestion && (
              <>
                <h3>What to ask next</h3>
                <p>{a.discoveryQuestion}</p>
              </>
            )}
          </section>
        ) : (
          q && (
            <p className="intel-help">
              Earlier assessment: its score combined fit and buying intent. New
              reviews separate these signals; this saved review has not been
              rerun.
            </p>
          )
        )}
        {q && (
          <>
            <h3>Why it’s worth a conversation</h3>
            <p>{q.reason}</p>
            {q.evidence && (
              <blockquote>
                {q.evidence}
                {a && (
                  <footer>
                    {a.sourceCommentId
                      ? `From ${sourceComment?.author || "a captured commenter"}’s comment`
                      : "From the original post"}
                  </footer>
                )}
              </blockquote>
            )}
            <p>
              <strong>Stated budget:</strong> {q.budget || "Unknown"}
            </p>
            {q.uncertainties.length > 0 && (
              <details>
                <summary>What’s still uncertain</summary>
                <ul>
                  {q.uncertainties.map((u, i) => (
                    <li key={i}>{u}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {o.comments.length > 0 && (
          <details>
            <summary>
              {o.comments.length} captured comments · may be incomplete
            </summary>
            {o.comments.map((c) => (
              <div className="intel-post" key={c["id"]}>
                <strong>{c.author}</strong>
                <p>{c.text}</p>
                <a href={c.url} target="_blank" rel="noopener noreferrer">
                  Open comment ↗
                </a>
              </div>
            ))}
          </details>
        )}
        <h3>Suggested comment</h3>
        <label>
          <span className="sr-only">Suggested comment</span>
          <textarea
            aria-label="Suggested comment"
            rows={5}
            maxLength={1200}
            value={draft}
            readOnly={!canEdit || o["status"] === "converted"}
            onChange={(e) => {
              setDraft(e.target.value);
              setCopied(false);
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            void (async () => {
              try {
                await navigator.clipboard.writeText(draft);
                setCopied(true);
                setCopyError(false);
              } catch {
                setCopyError(true);
              }
            })();
          }}
          disabled={!draft}
        >
          {copied ? "Copied" : "Copy comment"}
        </button>
        <p className="intel-help" role="status">
          {copyError
            ? "Copy was unavailable. Select and copy the text manually."
            : "Review group rules and edit before posting. Nothing is posted automatically."}
        </p>
        {o.alert_status && (
          <p className="intel-help">
            SMS alert: {o.alert_status} ·{" "}
            {o.alert_cost_micros == null
              ? o.alert_cost_error === "price_check_failed"
                ? "Price check delayed; reservation retained"
                : "Cost pending from Twilio; reservation is not a charge"
              : `$${(Number(o.alert_cost_micros) / 1e6).toFixed(4)} confirmed`}
          </p>
        )}
        {canEdit && o["status"] !== "converted" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void action({
                operation: "review",
                id: o["id"],
                revision: o.revision,
                status,
                draft,
                notes,
              });
            }}
          >
            <label>
              Progress
              <select
                aria-label="Progress"
                value={status}
                onChange={(e) => setStatus(e.target.value as typeof status)}
              >
                {statuses
                  .filter((s) => s !== "converted")
                  .map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Team notes
              <textarea
                aria-label="Team notes"
                rows={3}
                maxLength={4000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="What happened? What should we do next?"
              />
            </label>
            <button className="primary" disabled={busy}>
              Save review
            </button>
          </form>
        )}
        <div className="intel-convert">
          {o["lead_id"] ? (
            <Link href={`/team/contacts?contactId=${o["lead_id"]}`}>
              Open connected prospect →
            </Link>
          ) : (
            canConvert && (
              <>
                <h3>Ready for a real conversation?</h3>
                <p>
                  Create or link a prospect when you have a reason to follow up.
                  This will not send an introduction text.
                </p>
                <button
                  onClick={() => setPromote(!promote)}
                  aria-expanded={promote}
                >
                  Create or link prospect
                </button>
                {promote && (
                  <>
                    <form
                      onSubmit={(e) => {
                        void (async () => {
                          e.preventDefault();
                          setSearchError("");
                          try {
                            const r = await fetch(
                              "/api/team/lead-intelligence?search=" +
                                encodeURIComponent(query),
                            );
                            if (!r.ok) throw Error();
                            setMatches(
                              (
                                (await r.json()) as {
                                  prospects: {
                                    id: string;
                                    name: string;
                                    organization: string;
                                  }[];
                                }
                              ).prospects,
                            );
                          } catch {
                            setSearchError("Search unavailable. Try again.");
                          }
                        })();
                      }}
                    >
                      <label>
                        Find an existing prospect
                        <input
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          maxLength={120}
                          placeholder="Name, company or email"
                          required
                        />
                      </label>
                      <button>
                        <Search size={15} /> Search
                      </button>
                      {searchError && <p role="alert">{searchError}</p>}
                      {matches.map((m) => (
                        <button
                          type="button"
                          key={m["id"]}
                          disabled={busy}
                          onClick={() =>
                            void action({
                              operation: "prospect",
                              id: o["id"],
                              leadId: m["id"],
                            })
                          }
                        >
                          Link {m.name}
                          {m.organization ? " · " + m.organization : ""}
                        </button>
                      ))}
                    </form>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        void action({
                          operation: "prospect",
                          id: o["id"],
                          name: f.get("name"),
                          company: f.get("company"),
                          email: f.get("email"),
                          phone: f.get("phone"),
                        });
                      }}
                    >
                      <h4>Or create a new prospect</h4>
                      <label>
                        Contact name
                        <input
                          name="name"
                          defaultValue={
                            a?.sourceCommentId
                              ? sourceComment?.author || ""
                              : o.author_name
                          }
                          required
                          maxLength={120}
                        />
                      </label>
                      <label>
                        Company (optional)
                        <input name="company" maxLength={200} />
                      </label>
                      <label>
                        Email (optional)
                        <input name="email" type="email" />
                      </label>
                      <label>
                        Phone (optional)
                        <input name="phone" type="tel" />
                      </label>
                      <p className="intel-help">
                        Confirm their identity. A phone number mentioned in a
                        post may belong to someone else.
                      </p>
                      <button disabled={busy} className="primary">
                        Create prospect
                      </button>
                    </form>
                  </>
                )}
              </>
            )
          )}
        </div>
      </div>
    </>
  );
}
