"use client";
import Link from "next/link";
import { caughtMessage } from "@/app/team/lib/response-detail";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Device } from "@twilio/voice-sdk";
import {
  Phone,
  Headphones,
  Pause,
  Play,
  ChevronRight,
  RefreshCw,
  MoreHorizontal,
  PhoneOff,
} from "lucide-react";
import {
  callingApi,
  type CallsData,
  type CallItem,
  easternInput,
  easternIso,
  callTime,
} from "./calls-client";
import { BatchDialerSettings } from "./BatchDialerSettings";
import "./calls.css";

const outcomes = [
  ["interested", "Interested"],
  ["callback", "Callback"],
  ["no_answer", "No answer"],
  ["left_voicemail", "Left voicemail"],
  ["not_interested", "Not interested"],
] as const;
export function CallsWorkspace({
  memberId,
  mobile = false,
  canCall = true,
  canManage = true,
  canConfigure = false,
}: {
  memberId: string;
  mobile?: boolean;
  canCall?: boolean;
  canManage?: boolean;
  canConfigure?: boolean;
}) {
  const [data, setData] = useState<CallsData | null>(null),
    [filter, setFilter] = useState("due"),
    [assignee, setAssignee] = useState(memberId),
    [selected, setSelected] = useState<string | null>(null),
    [offset, setOffset] = useState(0);
  const [mode, setMode] = useState<"phone" | "browser">("phone"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [settings, setSettings] = useState(false);
  const [outcome, setOutcome] = useState(""),
    [nextStep, setNextStep] = useState("quote"),
    [notes, setNotes] = useState(""),
    [callbackAt, setCallbackAt] = useState(""),
    [more, setMore] = useState(false),
    [browse, setBrowse] = useState(false),
    [correcting, setCorrecting] = useState(false),
    [correctedPhone, setCorrectedPhone] = useState(""),
    [online, setOnline] = useState(true);
  const device = useRef<Device | null>(null),
    dataRef = useRef<CallsData | null>(null),
    notesRef = useRef(""),
    draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    draftInFlight = useRef<Promise<void> | null>(null),
    draftVersion = useRef(1),
    editOperation = useRef<string | null>(null),
    busyRef = useRef(false);
  const mutationKeys = useRef(new Map<string, string>());
  const key = (scope: string) => {
    let value = mutationKeys.current.get(scope);
    if (!value) {
      value = crypto.randomUUID();
      mutationKeys.current.set(scope, value);
    }
    return value;
  };
  const load = useCallback(async () => {
    const fresh = await callingApi<CallsData>(
      "outbound/calls?" +
        new URLSearchParams({
          filter: filter === "next_steps" ? "due" : filter,
          assigneeId: assignee,
          offset: String(offset),
        }).toString(),
    );
    dataRef.current = fresh;
    setData(fresh);
    return fresh;
  }, [filter, assignee, offset]);
  useEffect(() => {
    void load().catch((e) => setError(caughtMessage(e)));
  }, [load]);
  useEffect(() => {
    const timer = setInterval(
      () => {
        if (document.visibilityState === "visible")
          void load().catch(() => undefined);
      },
      data?.session ? 2500 : 15000,
    );
    const focus = () => void load().catch(() => undefined);
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [load, Boolean(data?.session)]);
  useEffect(() => {
    if (!mobile && localStorage.getItem("stonegate.callAudio") === "browser")
      setMode("browser");
  }, [mobile]);
  useEffect(() => {
    const op = data?.operation?.id ?? null;
    if (op !== editOperation.current) {
      editOperation.current = op;
      const restored =
        (op
          ? sessionStorage.getItem("stonegate.callDraft:" + memberId + ":" + op)
          : null) ??
        data?.session?.draft_notes ??
        "";
      setNotes(restored);
      notesRef.current = restored;
      draftVersion.current = data?.session?.draft_version ?? 1;
      setOutcome("");
      setMore(false);
      setCallbackAt(
        data?.suggestedCallbackAt ? easternInput(data.suggestedCallbackAt) : "",
      );
    }
  }, [data?.operation?.id]);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(
    () => () => {
      if (draftTimer.current) clearTimeout(draftTimer.current);
      device.current?.destroy();
    },
    [],
  );
  const session = data?.session,
    active =
      data?.current ??
      data?.items.find(
        (i) => i.id === selected && !session?.skipped_ids.includes(i.id),
      ) ??
      data?.items.find((i) => !session?.skipped_ids.includes(i.id));
  const finished = Boolean(
    data?.operation &&
      (["succeeded", "failed"].includes(data.operation.state) ||
        (data.operation.state === "reconciliation_required" &&
          data.operation.resolved)) &&
      data.operation.terminalOutcome !== "not_dispatched",
  );
  const next =
    data?.nextEligible ??
    data?.items.find(
      (i) => i.id !== active?.id && !session?.skipped_ids.includes(i.id),
    );
  async function run(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      busyRef.current = false;
      setBusy(false);
      await load().catch(() => undefined);
    }
  }
  async function headset(sessionId: string) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    const { Device } = await import("@twilio/voice-sdk");
    const token = await callingApi<{ token: string; requestKey: string }>(
      "call-sessions/" + sessionId + "/token",
      {},
    );
    device.current?.destroy();
    const d = new Device(token.token, { logLevel: 1 });
    device.current = d;
    d.on("error", (e: Error) => setError("Headset connection: " + e.message));
    d.on("tokenWillExpire", () => {
      void callingApi<{ token: string }>(
        "call-sessions/" + sessionId + "/token",
        {},
      )
        .then((t) => d.updateToken(t.token))
        .catch(() =>
          setError("Headset authorization expired. Pause and resume."),
        );
    });
    const call = await d.connect({ params: { requestKey: token.requestKey } });
    call.on("disconnect", () => {
      void load().catch(() => undefined);
    });
  }
  async function start() {
    if (mode === "browser" && !mobile) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
    }
    const actual = mobile ? "phone" : mode;
    localStorage.setItem("stonegate.callAudio", actual);
    const started = await callingApi<{ id: string; mode: string }>(
      "call-sessions",
      { mode: actual },
      undefined,
      key("start"),
    );
    mutationKeys.current.delete("start");
    if (started.mode === "browser") await headset(started.id);
    setNotice(
      actual === "phone"
        ? "Answer your phone, press 1, then return here."
        : "Your headset is connecting.",
    );
  }
  async function action(actionName: string, handoffId?: string) {
    const fresh = dataRef.current,
      s = fresh?.session;
    if (!s) return;
    const scope = [s.id, s.version, actionName, handoffId].join(":");
    await callingApi(
      "call-sessions/" + s.id + "/actions",
      { action: actionName, ...(handoffId ? { handoffId } : {}) },
      s.version,
      key(scope),
    );
    mutationKeys.current.delete(scope);
    if (["pause", "end"].includes(actionName)) device.current?.disconnectAll();
    if (actionName === "resume") {
      const refreshed = await load();
      if (refreshed.session?.mode === "browser") await headset(s.id);
    }
  }
  async function flushDraft() {
    if (draftTimer.current) clearTimeout(draftTimer.current);
    if (draftInFlight.current) await draftInFlight.current;
    const s = dataRef.current?.session,
      operationId = editOperation.current;
    if (!s || !operationId || notesRef.current === s.draft_notes) return;
    const value = notesRef.current,
      version = draftVersion.current;
    const saving = (async () => {
      const saved = await callingApi<{ version: number }>(
        "call-sessions/" + s.id + "/draft",
        { operationId, notes: value },
        version,
        key("draft:" + operationId + ":" + version),
      );
      draftVersion.current = saved.version;
      if (dataRef.current?.session) dataRef.current.session.draft_notes = value;
    })();
    draftInFlight.current = saving;
    try {
      await saving;
    } finally {
      draftInFlight.current = null;
    }
  }
  function changeNotes(value: string) {
    if (editOperation.current)
      sessionStorage.setItem(
        "stonegate.callDraft:" + memberId + ":" + editOperation.current,
        value,
      );
    setNotes(value);
    notesRef.current = value;
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      void flushDraft().catch((e) => setError(caughtMessage(e)));
    }, 800);
  }
  async function save(advance: boolean) {
    if (!active || !session || !data?.operation) return;
    await flushDraft();
    const payload = {
      operationId: data.operation.id,
      disposition: outcome,
      notes: notesRef.current,
      ...(outcome === "interested" ? { nextStep } : {}),
      ...(["callback", "no_answer", "left_voicemail"].includes(outcome) ||
      (outcome === "interested" && nextStep === "call")
        ? { callbackAt: easternIso(callbackAt) }
        : {}),
    };
    await callingApi(
      "outbound/calls/" + active.taskId + "/outcome",
      payload,
      active.version,
      key("outcome:" + data.operation.id + ":" + JSON.stringify(payload)),
    );
    sessionStorage.removeItem(
      "stonegate.callDraft:" + memberId + ":" + data.operation.id,
    );
    setNotice("Outcome saved.");
    const refreshed = await load();
    if (advance && refreshed.session?.state === "ready") {
      const candidate =
        next &&
        [
          ...(refreshed.nextEligible ? [refreshed.nextEligible] : []),
          ...refreshed.items,
        ].find((i) => i.id === next.id && !i.blocked);
      if (candidate)
        try {
          await action("next", candidate.id);
        } catch (e) {
          setError(
            "Outcome saved. The next call did not start: " +
              (e instanceof Error ? e.message : "Refresh its status."),
          );
        }
      else {
        await action("end");
        setNotice("Outcome saved. Your due calls are complete.");
        setFilter("next_steps");
      }
    } else if (!advance) await action("pause");
  }
  async function resolve(item: CallItem) {
    await callingApi(
      "outbound/calls/manage",
      { action: "reopen", handoffId: item.id, phone: correctedPhone },
      item.version,
    );
    setCorrecting(false);
    setFilter("due");
  }
  const features = data?.features;
  const canStart =
    online &&
    canCall &&
    canManage &&
    (mobile ? features?.phone : features?.[mode]);
  return (
    <section
      className={"calls-workspace " + (mobile ? "calls-mobile" : "")}
      aria-label="Calls"
    >
      <header className="calls-header">
        <div>
          <h2>Calls</h2>
          <p>
            {session
              ? "Your calling session"
              : `${data?.counts.due ?? 0} due · ${data?.counts.scheduled ?? 0} scheduled`}
          </p>
        </div>
        <div className="calls-header-actions">
          <button
            aria-label="Refresh calls"
            onClick={() =>
              void run(async () => {
                await load();
              })
            }
          >
            <RefreshCw size={18} />
          </button>
          {canConfigure && !mobile ? (
            <button
              onClick={() => setSettings(!settings)}
              aria-expanded={settings}
            >
              Setup
            </button>
          ) : null}
        </div>
      </header>
      {settings ? <BatchDialerSettings onUpdated={() => void load()} /> : null}
      <div className="calls-toolbar">
        <label className="sr-only" htmlFor="calls-view">
          Calls view
        </label>
        <select
          id="calls-view"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setOffset(0);
            setSelected(null);
          }}
        >
          <option value="due">My calls</option>
          <option value="scheduled">Scheduled</option>
          <option value="review">
            Needs attention
            {data?.counts.review ? " (" + data.counts.review + ")" : ""}
          </option>
          <option value="next_steps">
            Next steps
            {data?.nextSteps.length ? " (" + data.nextSteps.length + ")" : ""}
          </option>
          <option value="completed">Completed</option>
        </select>
        {!mobile && data?.members.length ? (
          <select
            aria-label="Assigned to"
            value={assignee}
            onChange={(e) => {
              setAssignee(e.target.value);
              setOffset(0);
            }}
          >
            {data.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === memberId ? "Assigned to me" : m.name}
              </option>
            ))}
          </select>
        ) : null}
        {!session && !mobile && features?.browser ? (
          <select
            aria-label="Call audio"
            value={mode}
            onChange={(e) => setMode(e.target.value as "phone" | "browser")}
          >
            <option value="phone">Phone audio</option>
            <option value="browser">Computer headset</option>
          </select>
        ) : null}
      </div>
      {!online ? (
        <p className="calls-notice" role="status">
          Connection lost. Your notes are saved on this device. New dialing is
          paused until you reconnect.
        </p>
      ) : null}
      {error ? (
        <div className="calls-error" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <p className="calls-notice" role="status">
          {notice}
        </p>
      ) : null}
      {session?.last_error ? (
        <p className="calls-notice">
          {session.last_error}
          {session.state === "attention" && data?.operation ? (
            <Link href="/team/sales/hq#sales-hq-call-reconciliation">
              {" "}
              Review call status
            </Link>
          ) : null}
        </p>
      ) : null}
      {data?.health.error || data?.health.review ? (
        <p className="calls-notice">
          BatchDialer has {data.health.review || "sync"} items needing
          attention. Existing calls remain available.
          {canConfigure && !mobile ? (
            <button onClick={() => setSettings(true)}>View setup</button>
          ) : null}
        </p>
      ) : null}
      {session ? (
        <div className="calls-session">
          <span>
            {session.mode === "browser" ? (
              <Headphones size={16} />
            ) : (
              <Phone size={16} />
            )}{" "}
            {session.state === "connecting"
              ? session.mode === "phone"
                ? "Answer your phone and press 1"
                : "Connecting headset"
              : session.agent_joined_at
                ? "Audio connected"
                : session.state === "attention"
                  ? "Check call status"
                  : "Session paused"}
          </span>
          <button disabled={busy} onClick={() => void run(() => action("end"))}>
            End session
          </button>
        </div>
      ) : null}
      {!data ? (
        error ? (
          <div className="calls-empty">
            <p>Calls could not be loaded.</p>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await load();
                })
              }
            >
              {busy ? "Retrying…" : "Retry loading calls"}
            </button>
          </div>
        ) : (
          <p className="calls-empty" role="status">
            Loading your calls…
          </p>
        )
      ) : filter === "next_steps" ? (
        <div className="calls-next-steps">
          {data.nextSteps.length ? (
            data.nextSteps.map((task) => (
              <article key={task.id}>
                <h3>{task.title}</h3>
                <p>
                  {task.notes
                    .split("\n")
                    .filter(
                      (l) => !l.startsWith("kind=") && !l.startsWith("step="),
                    )
                    .join("\n")}
                </p>
                <a
                  href={
                    mobile
                      ? "/mobile?screen=partners&companyId=" + task.companyId
                      : "/team/partners?p_admin=accounts&p_company=" +
                        task.companyId
                  }
                >
                  Open business <ChevronRight size={16} />
                </a>
                <button
                  disabled={busy || !canManage}
                  onClick={() =>
                    void run(async () => {
                      await callingApi(
                        "outbound/calls/manage",
                        { action: "complete_next_step", taskId: task.id },
                        task.version,
                      );
                    })
                  }
                >
                  Mark complete
                </button>
              </article>
            ))
          ) : (
            <p className="calls-empty">
              Quote and meeting tasks will appear here after you save an
              interested call.
            </p>
          )}
        </div>
      ) : (
        <div className="calls-layout">
          {data.items.some(
            (item) => !session?.skipped_ids.includes(item.id),
          ) ? (
            <button
              className={
                "calls-browse" +
                (session?.current_operation_id ? " calls-browse-hidden" : "")
              }
              disabled={Boolean(session?.current_operation_id)}
              aria-expanded={browse}
              onClick={() => setBrowse(!browse)}
            >
              {browse ? "Close list" : "Browse calls"}
            </button>
          ) : null}
          <aside
            className={"calls-list" + (browse ? " calls-list-open" : "")}
            aria-label="Call queue"
          >
            {data.items
              .filter((i) => !session?.skipped_ids.includes(i.id))
              .map((item) => (
                <button
                  key={item.id}
                  className={active?.id === item.id ? "selected" : ""}
                  onClick={() => {
                    setSelected(item.id);
                    setBrowse(false);
                    setCorrecting(false);
                  }}
                  disabled={Boolean(session?.current_operation_id)}
                >
                  <strong>{item.business}</strong>
                  <span>
                    {item.kind === "callback" ? "Callback · " : ""}
                    {callTime(item.dueAt)}
                  </span>
                  <span>{item.reason.slice(0, 100)}</span>
                </button>
              ))}
            {data.nextOffset !== null ? (
              <button onClick={() => setOffset(data.nextOffset!)}>
                More calls
              </button>
            ) : null}
            {offset > 0 ? (
              <button onClick={() => setOffset(0)}>First calls</button>
            ) : null}
          </aside>
          <div className="calls-detail">
            {active ? (
              <>
                <div className="calls-business">
                  <span className="calls-eyebrow">
                    {active.kind === "callback"
                      ? "Requested callback"
                      : active.kind === "retry"
                        ? "Follow-up call"
                        : "VA handoff"}
                    {active.attempts ? ` · ${active.attempts} unanswered` : ""}
                  </span>
                  <h3>{active.business}</h3>
                  <p>
                    {active.contactName} · {active.phone}
                  </p>
                  {active.kind === "callback" ? (
                    <p className="calls-muted">
                      Requested: {callTime(active.dueAt)} Eastern
                    </p>
                  ) : null}
                  {active.vaName ? (
                    <p className="calls-muted">
                      From {active.vaName}
                      {active.campaign ? " · " + active.campaign : ""}
                    </p>
                  ) : null}
                </div>
                <div className="calls-handoff">
                  <h4>Why you’re calling</h4>
                  <p>{active.reason}</p>
                </div>
                {active.state === "review" ? (
                  <div className="calls-notice">
                    <p>{active.reviewReason}</p>
                    {canManage ? (
                      correcting ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void run(() => resolve(active));
                          }}
                        >
                          <label>
                            Calling phone{" "}
                            <input
                              type="tel"
                              required
                              value={correctedPhone}
                              onChange={(e) =>
                                setCorrectedPhone(e.target.value)
                              }
                            />
                          </label>
                          <button disabled={busy}>Return to Calls</button>
                          <button
                            type="button"
                            onClick={() => setCorrecting(false)}
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <button
                          disabled={busy}
                          onClick={() => {
                            setCorrecting(true);
                            setCorrectedPhone(active.phone);
                          }}
                        >
                          Correct and return to Calls
                        </button>
                      )
                    ) : null}
                  </div>
                ) : null}
                {session?.current_operation_id ? (
                  <>
                    <label className="calls-notes">
                      Your notes{" "}
                      <textarea
                        value={notes}
                        maxLength={5000}
                        rows={3}
                        onChange={(e) => changeNotes(e.target.value)}
                        placeholder="Optional notes for this business"
                      />
                    </label>
                    {finished ? (
                      <div className="calls-outcome">
                        <h4>Call outcome</h4>
                        <div className="calls-outcomes">
                          {outcomes.map(([value, label]) => (
                            <button
                              key={value}
                              aria-pressed={outcome === value}
                              onClick={() => {
                                setOutcome(value);
                                if (!callbackAt)
                                  setCallbackAt(
                                    easternInput(data.suggestedCallbackAt),
                                  );
                              }}
                            >
                              {label}
                            </button>
                          ))}
                          <button
                            aria-label="More outcomes"
                            aria-expanded={more}
                            onClick={() => setMore(!more)}
                          >
                            <MoreHorizontal size={18} />
                          </button>
                          {more
                            ? (["dnc", "wrong_number"] as const).map(
                                (value) => (
                                  <button
                                    key={value}
                                    aria-pressed={outcome === value}
                                    onClick={() => setOutcome(value)}
                                  >
                                    {value === "dnc"
                                      ? "Do not contact"
                                      : "Wrong number"}
                                  </button>
                                ),
                              )
                            : null}
                        </div>
                        {outcome === "interested" ? (
                          <label>
                            Next step{" "}
                            <select
                              value={nextStep}
                              onChange={(e) => setNextStep(e.target.value)}
                            >
                              <option value="quote">Prepare quote</option>
                              <option value="meeting">Arrange meeting</option>
                              <option value="call">Follow-up call</option>
                            </select>
                          </label>
                        ) : null}
                        {["callback", "no_answer", "left_voicemail"].includes(
                          outcome,
                        ) ||
                        (outcome === "interested" && nextStep === "call") ? (
                          <label>
                            {active.attempts >= 2 &&
                            ["no_answer", "left_voicemail"].includes(outcome)
                              ? "Three unanswered attempts — this handoff will need review."
                              : "Next call · Eastern time"}
                            {!(
                              active.attempts >= 2 &&
                              ["no_answer", "left_voicemail"].includes(outcome)
                            ) ? (
                              <input
                                type="datetime-local"
                                value={callbackAt}
                                onChange={(e) => setCallbackAt(e.target.value)}
                              />
                            ) : null}
                          </label>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : null}
                <details className="calls-history">
                  <summary>Business history</summary>
                  <a
                    href={
                      mobile
                        ? "/mobile?screen=partners&companyId=" +
                          active.companyId
                        : "/team/partners?p_admin=accounts&p_company=" +
                          active.companyId
                    }
                  >
                    Open business
                  </a>
                  {data.history.map((h) => (
                    <article key={h.id}>
                      <strong>
                        {h.disposition.replace(/_/g, " ")} ·{" "}
                        {callTime(h.createdAt)}
                      </strong>
                      <p>{h.notes}</p>
                      {h.summary ? <p>{h.summary}</p> : null}
                    </article>
                  ))}
                </details>
                <footer className="calls-actions">
                  {finished ? (
                    <>
                      <button
                        className="calls-primary"
                        disabled={busy || !online || !outcome || !canManage}
                        onClick={() => void run(() => save(true))}
                      >
                        {busy
                          ? "Saving…"
                          : next
                            ? "Save & call next"
                            : "Save outcome"}
                        <ChevronRight size={18} />
                      </button>
                      {next ? <small>Next: {next.business}</small> : null}
                      <button
                        disabled={busy || !online || !outcome || !canManage}
                        onClick={() => void run(() => save(false))}
                      >
                        <Pause size={16} /> Save & pause
                      </button>
                    </>
                  ) : session?.current_operation_id ? (
                    <button
                      className="calls-danger"
                      disabled={
                        busy ||
                        !data.operation?.callSid ||
                        data.operation.state === "reconciliation_required"
                      }
                      onClick={() => void run(() => action("hangup"))}
                    >
                      <PhoneOff size={18} />
                      End customer call
                    </button>
                  ) : active.state === "open" &&
                    !active.blocked &&
                    filter === "due" &&
                    active.assigneeId === memberId ? (
                    <>
                      {!session ? (
                        <button
                          className="calls-primary"
                          disabled={busy || !canStart}
                          onClick={() => void run(start)}
                        >
                          <Play size={18} />
                          Start calling
                        </button>
                      ) : session.state === "ready" ? (
                        <>
                          <button
                            className="calls-primary"
                            disabled={busy || !online || !canCall || !canManage}
                            onClick={() =>
                              void run(() => action("next", active.id))
                            }
                          >
                            <Phone size={18} />
                            Call {active.business}
                          </button>
                          <button
                            disabled={busy}
                            onClick={() =>
                              void run(() => action("skip", active.id))
                            }
                          >
                            Skip for now
                          </button>
                        </>
                      ) : session.state === "paused" ? (
                        <button
                          className="calls-primary"
                          disabled={busy || !online || !canCall || !canManage}
                          onClick={() => void run(() => action("resume"))}
                        >
                          Resume calling
                        </button>
                      ) : (
                        <p>
                          {session.state === "connecting"
                            ? "Your audio connection is being established."
                            : "Check the session status before continuing."}
                        </p>
                      )}
                      {!session && !canStart ? (
                        <small>
                          Calling is awaiting setup. Handoffs and next steps are
                          available here.
                        </small>
                      ) : null}
                    </>
                  ) : null}
                </footer>
              </>
            ) : (
              <div className="calls-empty">
                <h3>
                  {filter === "due"
                    ? "You’re caught up."
                    : "No calls in this view."}
                </h3>
                <p>
                  {filter === "due"
                    ? "New VA handoffs and due callbacks will appear here."
                    : "Choose another view to see your calls."}
                </p>
                {data.nextSteps.length ? (
                  <button onClick={() => setFilter("next_steps")}>
                    View {data.nextSteps.length} next steps
                  </button>
                ) : null}
                {session ? (
                  <button
                    disabled={busy}
                    onClick={() => void run(() => action("end"))}
                  >
                    End session
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
