"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { parseFinalTotalMutationResult } from "./final-total-mutation";
import type { OfflinePaymentSummary } from "./lib/offline-media";
import { publishMobileAppointmentSummary } from "./mobile-appointment-summary";
import {
  parseManualPaymentMutationResult,
  parseSquareAttemptMutationResult,
} from "./payment-collection-mutation";

export type AppointmentPaymentSummary = OfflinePaymentSummary;

type PaymentRow = {
  id: string;
  provider: string | null;
  canonicalStatus: string | null;
  jobAmountCents: number | null;
  tipCents: number | null;
  refundedAmountCents: number | null;
  tenderType: string | null;
  cardBrand: string | null;
  last4: string | null;
  receiptUrl: string | null;
  legacySource: string | null;
  paidAt: string | null;
  createdAt: string;
};

type PaymentsResponse = {
  ledgerAvailable?: boolean;
  paymentSummary?: AppointmentPaymentSummary;
  payments?: PaymentRow[];
  attempts?: Array<{
    id: string;
    status: string;
    requestedJobAmountCents: number;
    errorMessage?: string | null;
    createdAt: string;
  }>;
};

function paymentSummarySnapshot(summary: AppointmentPaymentSummary): string {
  return [
    summary.status,
    summary.jobTotalCents ?? "",
    summary.paidTowardJobCents,
    summary.tipCents,
    summary.refundedCents,
    summary.balanceCents ?? "",
    summary.activeAttemptId ?? "",
    summary.latestReceiptUrl ?? "",
  ].join("|");
}

function formatMoney(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return "Not set";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function statusLabel(status: AppointmentPaymentSummary["status"]): string {
  if (status === "needs_review") return "Needs review";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function statusClass(status: AppointmentPaymentSummary["status"]): string {
  if (status === "paid") return "bg-emerald-300 text-slate-950";
  if (status === "needs_review") return "bg-rose-300 text-slate-950";
  if (status === "partial" || status === "refunded") {
    return "bg-amber-300 text-slate-950";
  }
  return "bg-slate-800 text-slate-200";
}

function centsFromDollars(value: string): number | null {
  const normalized = value.replace(/[$,\s]/gu, "");
  if (!normalized) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}

function platform(): "ios" | "android" {
  const userAgent = navigator.userAgent;
  const isAppleTouchMac =
    navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return /iPhone|iPad|iPod/u.test(userAgent) || isAppleTouchMac
    ? "ios"
    : "android";
}

function openSquare(
  launchUrl: string,
  targetPlatform: "ios" | "android",
): void {
  if (targetPlatform !== "ios") {
    window.location.assign(launchUrl);
    return;
  }

  let squareOpened = false;
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") squareOpened = true;
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.setTimeout(() => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (!squareOpened && document.visibilityState === "visible") {
      window.location.assign("/mobile/square-setup?reason=app_missing");
    }
  }, 2_500);
  window.location.assign(launchUrl);
}

async function errorMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  const payload = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const candidate = payload?.["message"] ?? payload?.["error"];
  if (typeof candidate === "string" && candidate.trim()) {
    const code = candidate.trim();
    const messages: Record<string, string> = {
      square_pos_disabled: "Square Tap to Pay is not enabled yet.",
      square_not_configured: "Square setup is incomplete. Ask the owner.",
      quoted_scope_required:
        "Add the quoted-to-remove summary before taking payment.",
      appointment_already_paid: "This appointment is already paid.",
      appointment_not_collectible:
        "Payments cannot be collected for a canceled, no-show, or quote-only appointment.",
      final_total_required: "Set the final job total first.",
      owner_required_after_payment:
        "Only an owner can change the total after payment starts.",
      change_reason_required:
        "Enter a reason for changing the total after payment.",
      final_total_below_net_paid:
        "The final total cannot be below the amount already paid.",
      square_verification_in_progress:
        "Finish or reconcile the active Square payment before changing the total or collecting another payment.",
      square_reconciliation_required:
        "The previous Square attempt needs owner review before another payment can start.",
    };
    return messages[code] ?? code.replaceAll("_", " ");
  }
  return fallback;
}

export function MobilePaymentPanel({
  appointmentId,
  initialVersion,
  initialSummary,
  initialLedgerAvailable,
  canCollect,
  canManagePayments,
  needsScope,
  modern = false,
  squarePaymentsEnabled = false,
}: {
  appointmentId: string;
  initialVersion: string | null;
  initialSummary: AppointmentPaymentSummary;
  initialLedgerAvailable: boolean;
  canCollect: boolean;
  canManagePayments: boolean;
  needsScope: boolean;
  modern?: boolean;
  squarePaymentsEnabled?: boolean;
}) {
  const router = useRouter();
  const [summary, setSummary] = React.useState(initialSummary);
  const [ledgerAvailable, setLedgerAvailable] = React.useState(
    initialLedgerAvailable,
  );
  const [rows, setRows] = React.useState<PaymentRow[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [online, setOnline] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [currentVersion, setCurrentVersion] = React.useState(initialVersion);
  const [awaitingVersionRefresh, setAwaitingVersionRefresh] =
    React.useState(false);
  const [finalTotal, setFinalTotal] = React.useState(
    initialSummary.jobTotalCents == null
      ? ""
      : (initialSummary.jobTotalCents / 100).toFixed(2),
  );
  const [changeReason, setChangeReason] = React.useState("");
  const [manualTender, setManualTender] = React.useState<"cash" | "check">(
    "cash",
  );
  const [manualTip, setManualTip] = React.useState("");
  const [manualNote, setManualNote] = React.useState("");
  const [resumableSquareLaunch, setResumableSquareLaunch] = React.useState<{
    attemptId: string;
    launchUrl: string;
    platform: "ios" | "android";
    expiresAt: string;
  } | null>(null);
  const finalTotalDirtyRef = React.useRef(false);
  const finalTotalEditRevisionRef = React.useRef(0);
  const paymentLoadRevisionRef = React.useRef(0);
  const incomingSummaryRef = React.useRef(initialSummary);
  const incomingSummarySnapshot = paymentSummarySnapshot(initialSummary);
  const incomingSummarySnapshotRef = React.useRef(incomingSummarySnapshot);
  const summaryOverrideBaseRef = React.useRef<string | null>(null);
  const incomingLedgerAvailableRef = React.useRef(initialLedgerAvailable);
  const ledgerOverrideBaseRef = React.useRef<boolean | null>(null);
  const pendingFinalTotalRequestRef = React.useRef<{
    signature: string;
    key: string;
  } | null>(null);
  const pendingSquareRequestRef = React.useRef<{
    signature: string;
    key: string;
    clientRequestId: string;
    correlationId: string;
  } | null>(null);
  const pendingManualRequestRef = React.useRef<{
    signature: string;
    key: string;
    clientRequestId: string;
    correlationId: string;
  } | null>(null);
  const paymentActionInFlightRef = React.useRef(false);
  const currentVersionRef = React.useRef(initialVersion);
  incomingSummaryRef.current = initialSummary;
  incomingSummarySnapshotRef.current = incomingSummarySnapshot;
  incomingLedgerAvailableRef.current = initialLedgerAvailable;

  React.useEffect(() => {
    currentVersionRef.current = initialVersion;
    setCurrentVersion(initialVersion);
    setAwaitingVersionRefresh(false);
  }, [appointmentId, initialVersion]);

  React.useEffect(() => {
    pendingSquareRequestRef.current = null;
    pendingManualRequestRef.current = null;
    paymentActionInFlightRef.current = false;
    setResumableSquareLaunch(null);
  }, [appointmentId]);

  React.useEffect(() => {
    if (!summary.activeAttemptId) setResumableSquareLaunch(null);
  }, [summary.activeAttemptId]);

  const applySummary = React.useCallback(
    (nextSummary: AppointmentPaymentSummary) => {
      const nextSnapshot = paymentSummarySnapshot(nextSummary);
      const incomingSnapshot = incomingSummarySnapshotRef.current;
      summaryOverrideBaseRef.current =
        nextSnapshot === incomingSnapshot ? null : incomingSnapshot;
      setSummary(nextSummary);
      publishMobileAppointmentSummary({
        appointmentId,
        paymentSummary: nextSummary,
      });
    },
    [appointmentId],
  );

  const applyLedgerAvailable = React.useCallback((nextAvailable: boolean) => {
    const incomingAvailable = incomingLedgerAvailableRef.current;
    ledgerOverrideBaseRef.current =
      nextAvailable === incomingAvailable ? null : incomingAvailable;
    setLedgerAvailable(nextAvailable);
  }, []);

  React.useEffect(() => {
    if (
      summaryOverrideBaseRef.current !== null &&
      summaryOverrideBaseRef.current === incomingSummarySnapshot
    ) {
      return;
    }

    summaryOverrideBaseRef.current = null;
    const nextSummary = incomingSummaryRef.current;
    setSummary(nextSummary);
    if (!finalTotalDirtyRef.current) {
      setFinalTotal(
        nextSummary.jobTotalCents == null
          ? ""
          : (nextSummary.jobTotalCents / 100).toFixed(2),
      );
    }
  }, [appointmentId, incomingSummarySnapshot]);

  React.useEffect(() => {
    if (
      ledgerOverrideBaseRef.current !== null &&
      ledgerOverrideBaseRef.current === initialLedgerAvailable
    ) {
      return;
    }

    ledgerOverrideBaseRef.current = null;
    setLedgerAvailable(initialLedgerAvailable);
  }, [appointmentId, initialLedgerAvailable]);

  React.useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const load = React.useCallback(async () => {
    if (!navigator.onLine) return;
    const loadRevision = ++paymentLoadRevisionRef.current;
    const editRevisionAtStart = finalTotalEditRevisionRef.current;
    setLoading(true);
    try {
      const response = await fetch(
        `/api/mobile/appointments/${encodeURIComponent(appointmentId)}/payments`,
        { cache: "no-store" },
      );
      if (loadRevision !== paymentLoadRevisionRef.current) return;
      if (response.ok) {
        const payload = (await response.json()) as PaymentsResponse;
        if (loadRevision !== paymentLoadRevisionRef.current) return;
        if (typeof payload.ledgerAvailable === "boolean") {
          applyLedgerAvailable(payload.ledgerAvailable);
        }
        if (payload.paymentSummary) {
          applySummary(payload.paymentSummary);
          if (
            !finalTotalDirtyRef.current &&
            editRevisionAtStart === finalTotalEditRevisionRef.current
          ) {
            setFinalTotal(
              payload.paymentSummary.jobTotalCents == null
                ? ""
                : (payload.paymentSummary.jobTotalCents / 100).toFixed(2),
            );
          }
        }
        setRows(Array.isArray(payload.payments) ? payload.payments : []);
        setLoaded(true);
      } else {
        const nextMessage = await errorMessage(
          response,
          "Unable to load payments.",
        );
        if (loadRevision === paymentLoadRevisionRef.current) {
          setMessage(nextMessage);
        }
      }
    } catch {
      if (loadRevision === paymentLoadRevisionRef.current) {
        setMessage("Unable to load payments. Check your connection and retry.");
      }
    } finally {
      if (loadRevision === paymentLoadRevisionRef.current) {
        setLoading(false);
      }
    }
  }, [appointmentId, applyLedgerAvailable, applySummary]);

  const saveFinalTotal = async (): Promise<boolean> => {
    const finalTotalCents = centsFromDollars(finalTotal);
    if (finalTotalCents == null || finalTotalCents <= 0) {
      setMessage("Enter a final job total greater than $0.");
      return false;
    }
    if (awaitingVersionRefresh) {
      setMessage(
        "The appointment changed. Wait for the refreshed version before collecting payment.",
      );
      router.refresh();
      return false;
    }
    if (
      summary.jobTotalCents === finalTotalCents &&
      summary.jobTotalCents !== null
    ) {
      finalTotalDirtyRef.current = false;
      return true;
    }
    const requestVersion = currentVersionRef.current ?? currentVersion;
    if (!requestVersion) {
      setAwaitingVersionRefresh(true);
      setMessage(
        "The appointment version is unavailable. Refresh before saving the final total.",
      );
      router.refresh();
      return false;
    }
    ++paymentLoadRevisionRef.current;
    setLoading(false);
    const normalizedReason = changeReason.trim();
    const requestBody = {
      finalTotalCents,
      ...(normalizedReason ? { changeReason: normalizedReason } : {}),
    };
    const signature = JSON.stringify({
      appointmentId,
      currentVersion: requestVersion,
      requestBody,
    });
    const pendingRequest = pendingFinalTotalRequestRef.current;
    const idempotencyKey =
      pendingRequest?.signature === signature
        ? pendingRequest.key
        : `mobile-final-total:${crypto.randomUUID()}`;
    pendingFinalTotalRequestRef.current = {
      signature,
      key: idempotencyKey,
    };
    try {
      const response = await fetch(
        `/api/mobile/appointments/${encodeURIComponent(appointmentId)}/final-total`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "idempotency-key": idempotencyKey,
            "if-match": requestVersion,
          },
          body: JSON.stringify(requestBody),
        },
      );
      const rawResult = (await response.json().catch(() => null)) as unknown;
      const result = parseFinalTotalMutationResult(rawResult, appointmentId);
      const responseShapeMatchesStatus =
        result !== null && result.ok === response.ok;
      const successMatchesRequest =
        result?.ok !== true || result.data.finalTotalCents === finalTotalCents;
      if (!responseShapeMatchesStatus || !successMatchesRequest) {
        setMessage(
          "The server returned an invalid final-total receipt. Your entry was kept; retry with the same request or ask the office to verify the appointment before collecting payment.",
        );
        return false;
      }
      if (!result.ok) {
        if (result.current) {
          const currentTotal = result.current.finalTotalCents;
          currentVersionRef.current = result.current.version;
          setCurrentVersion(result.current.version);
          setAwaitingVersionRefresh(false);
          applySummary({
            ...summary,
            jobTotalCents: currentTotal,
            balanceCents:
              currentTotal === null
                ? null
                : Math.max(currentTotal - summary.paidTowardJobCents, 0),
          });
        } else if (result.code === "conflict") {
          setAwaitingVersionRefresh(true);
          router.refresh();
        }
        if (!result.retryable) pendingFinalTotalRequestRef.current = null;
        setMessage(result.message);
        return false;
      }
      const nextSummary = {
        ...summary,
        jobTotalCents: result.data.finalTotalCents,
        balanceCents: Math.max(
          result.data.finalTotalCents - result.data.paidTowardJobCents,
          0,
        ),
      };
      pendingFinalTotalRequestRef.current = null;
      finalTotalDirtyRef.current = false;
      currentVersionRef.current = result.data.version;
      setCurrentVersion(result.data.version);
      setAwaitingVersionRefresh(false);
      applySummary(nextSummary);
      setFinalTotal((result.data.finalTotalCents / 100).toFixed(2));
      setChangeReason("");
      await load();
      router.refresh();
      return true;
    } catch {
      setMessage(
        "Unable to save the final total. Check your connection and retry.",
      );
      return false;
    }
  };

  const acceptSquare = async () => {
    if (!squarePaymentsEnabled) return;
    if (paymentActionInFlightRef.current) return;
    if (!online) {
      setMessage("Payments are disabled offline.");
      return;
    }
    if (needsScope) {
      setMessage(
        modern
          ? "Add work details before taking payment."
          : "Add the quoted-to-remove summary before taking payment.",
      );
      return;
    }
    if (summary.activeAttemptId) {
      const resumable =
        resumableSquareLaunch?.attemptId === summary.activeAttemptId &&
        Date.parse(resumableSquareLaunch.expiresAt) > Date.now()
          ? resumableSquareLaunch
          : null;
      if (!resumable) {
        setMessage(
          "A Square payment is already active or awaiting verification. Finish the existing handoff or ask the office to reconcile it before starting another.",
        );
        return;
      }
      paymentActionInFlightRef.current = true;
      setBusy("square");
      setMessage(
        "Reopening the exact Square handoff. StonegateOS will verify the charge before showing Paid.",
      );
      try {
        openSquare(resumable.launchUrl, resumable.platform);
      } catch {
        paymentActionInFlightRef.current = false;
        setBusy(null);
        setMessage("Unable to reopen Square. Try again from this screen.");
      }
      return;
    }
    paymentActionInFlightRef.current = true;
    setBusy("square");
    setMessage(null);
    let handoffStarted = false;
    try {
      if (!(await saveFinalTotal())) return;
      const version = currentVersionRef.current;
      if (!version) {
        setAwaitingVersionRefresh(true);
        setMessage(
          "The appointment version is unavailable. Refresh before opening Square.",
        );
        router.refresh();
        return;
      }
      const targetPlatform = platform();
      const signature = JSON.stringify({
        appointmentId,
        version,
        platform: targetPlatform,
      });
      const previous = pendingSquareRequestRef.current;
      const pending =
        previous?.signature === signature
          ? previous
          : {
              signature,
              key: `mobile-square-attempt:${crypto.randomUUID()}`,
              clientRequestId: crypto.randomUUID(),
              correlationId: crypto.randomUUID(),
            };
      pendingSquareRequestRef.current = pending;
      const expectedBalance =
        centsFromDollars(finalTotal) == null
          ? summary.balanceCents
          : Math.max(
              centsFromDollars(finalTotal)! - summary.paidTowardJobCents,
              0,
            );
      const response = await fetch(
        `/api/mobile/appointments/${encodeURIComponent(appointmentId)}/payment-attempts`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": pending.key,
            "if-match": version,
            "x-correlation-id": pending.correlationId,
          },
          body: JSON.stringify({
            clientRequestId: pending.clientRequestId,
            platform: targetPlatform,
          }),
        },
      );
      const rawResult = (await response.json().catch(() => null)) as unknown;
      const result = parseSquareAttemptMutationResult(rawResult, appointmentId);
      if (!result || result.ok !== response.ok) {
        setMessage(
          "Square returned an invalid or incomplete launch receipt. Your retry identity was kept; retry this exact request or ask the office to verify payment state.",
        );
        return;
      }
      if (!result.ok) {
        if (result.current) {
          currentVersionRef.current = result.current.version;
          setCurrentVersion(result.current.version);
          setAwaitingVersionRefresh(false);
        }
        if (result.code === "conflict" && result.current) router.refresh();
        if (!result.retryable) pendingSquareRequestRef.current = null;
        setMessage(result.message);
        return;
      }
      if (
        result.data.clientRequestId !== pending.clientRequestId ||
        result.data.platform !== targetPlatform ||
        (expectedBalance !== null &&
          result.data.amountCents !== expectedBalance)
      ) {
        setMessage(
          "Square returned a launch receipt for different payment details. The launch was not opened; retry with the same request identity and verify the appointment balance.",
        );
        return;
      }
      currentVersionRef.current = result.data.version;
      setCurrentVersion(result.data.version);
      setAwaitingVersionRefresh(false);
      applySummary(result.data.paymentSummary);
      setResumableSquareLaunch({
        attemptId: result.data.attemptId,
        launchUrl: result.data.launchUrl,
        platform: result.data.platform,
        expiresAt: result.data.expiresAt,
      });
      pendingSquareRequestRef.current = null;
      setMessage(
        "Opening Square. StonegateOS will verify the charge before showing Paid.",
      );
      openSquare(result.data.launchUrl, targetPlatform);
      handoffStarted = true;
    } catch {
      setMessage("Unable to open Square. Check your connection and retry.");
    } finally {
      if (!handoffStarted) {
        paymentActionInFlightRef.current = false;
        setBusy(null);
      }
    }
  };

  const recordManual = async () => {
    if (paymentActionInFlightRef.current) return;
    if (!online) {
      setMessage("Payments are disabled offline.");
      return;
    }
    if (needsScope) {
      setMessage(
        modern
          ? "Add work details before recording payment."
          : "Add the quoted-to-remove summary before recording payment.",
      );
      return;
    }
    paymentActionInFlightRef.current = true;
    setBusy("manual");
    setMessage(null);
    try {
      if (!(await saveFinalTotal())) return;
      const version = currentVersionRef.current;
      if (!version) {
        setAwaitingVersionRefresh(true);
        setMessage(
          "The appointment version is unavailable. Refresh before recording payment.",
        );
        router.refresh();
        return;
      }
      const tipCents = manualTip.trim() ? centsFromDollars(manualTip) : 0;
      if (tipCents == null) {
        setMessage("Enter a valid tip or leave it blank.");
        return;
      }
      const normalizedNote = manualNote.trim();
      const requestBody = {
        tenderType: manualTender,
        tipCents,
        ...(normalizedNote ? { note: normalizedNote } : {}),
      };
      const signature = JSON.stringify({
        appointmentId,
        version,
        requestBody,
      });
      const previous = pendingManualRequestRef.current;
      const pending =
        previous?.signature === signature
          ? previous
          : {
              signature,
              key: `mobile-manual-payment:${crypto.randomUUID()}`,
              clientRequestId: crypto.randomUUID(),
              correlationId: crypto.randomUUID(),
            };
      pendingManualRequestRef.current = pending;
      const expectedBalance =
        centsFromDollars(finalTotal) == null
          ? summary.balanceCents
          : Math.max(
              centsFromDollars(finalTotal)! - summary.paidTowardJobCents,
              0,
            );
      const response = await fetch(
        `/api/mobile/appointments/${encodeURIComponent(appointmentId)}/manual-payments`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": pending.key,
            "if-match": version,
            "x-correlation-id": pending.correlationId,
          },
          body: JSON.stringify({
            clientRequestId: pending.clientRequestId,
            ...requestBody,
          }),
        },
      );
      const rawResult = (await response.json().catch(() => null)) as unknown;
      const result = parseManualPaymentMutationResult(rawResult, appointmentId);
      if (!result || result.ok !== response.ok) {
        setMessage(
          "The server returned an invalid or incomplete payment receipt. Your entries and retry identity were kept; retry this exact request or ask the office to verify payment state.",
        );
        return;
      }
      if (!result.ok) {
        if (result.current) {
          currentVersionRef.current = result.current.version;
          setCurrentVersion(result.current.version);
          setAwaitingVersionRefresh(false);
        }
        if (result.code === "conflict" && result.current) router.refresh();
        if (!result.retryable) pendingManualRequestRef.current = null;
        setMessage(result.message);
        return;
      }
      if (
        result.data.clientRequestId !== pending.clientRequestId ||
        result.data.tenderType !== manualTender ||
        result.data.tipCents !== tipCents ||
        (expectedBalance !== null &&
          result.data.jobAmountCents !== expectedBalance)
      ) {
        setMessage(
          "The server returned a receipt for different payment details. Your entries and retry identity were kept; verify the appointment before retrying.",
        );
        return;
      }
      currentVersionRef.current = result.data.version;
      setCurrentVersion(result.data.version);
      setAwaitingVersionRefresh(false);
      applySummary(result.data.paymentSummary);
      setResumableSquareLaunch(null);
      pendingManualRequestRef.current = null;
      setMessage(
        `${manualTender === "cash" ? "Cash" : "Check"} payment recorded. Job completion is still separate.`,
      );
      setManualTip("");
      setManualNote("");
      await load();
      router.refresh();
    } catch {
      setMessage(
        "Unable to record the payment. Check your connection and retry.",
      );
    } finally {
      paymentActionInFlightRef.current = false;
      setBusy(null);
    }
  };

  const balance = summary.balanceCents;
  const enteredFinalTotalCents = centsFromDollars(finalTotal);
  const hasRecordedPayment =
    summary.paidTowardJobCents > 0 ||
    summary.refundedCents > 0 ||
    ["partial", "paid", "refunded", "needs_review"].includes(summary.status);
  const canEditFinalTotal = canManagePayments || !hasRecordedPayment;
  const finalTotalIsDirty = enteredFinalTotalCents !== summary.jobTotalCents;
  const actionBalance =
    enteredFinalTotalCents != null && enteredFinalTotalCents > 0
      ? Math.max(enteredFinalTotalCents - summary.paidTowardJobCents, 0)
      : balance;
  const canStartNewPayment =
    canCollect &&
    ledgerAvailable &&
    online &&
    !awaitingVersionRefresh &&
    !needsScope &&
    actionBalance != null &&
    actionBalance > 0 &&
    summary.status !== "needs_review" &&
    !summary.activeAttemptId;
  const canResumeSquare =
    canCollect &&
    ledgerAvailable &&
    online &&
    !needsScope &&
    summary.activeAttemptId !== null &&
    resumableSquareLaunch?.attemptId === summary.activeAttemptId &&
    Date.parse(resumableSquareLaunch.expiresAt) > Date.now();
  const saveFinalTotalOnly = async () => {
    if (!online) {
      setMessage("Payments are disabled offline.");
      return;
    }
    setBusy("total");
    setMessage(null);
    try {
      const saved = await saveFinalTotal();
      if (saved) {
        setChangeReason("");
        setMessage("Final job total saved.");
      }
    } finally {
      setBusy(null);
    }
  };
  const MoneyDetails = modern ? "details" : "div";

  return (
    <details
      data-mobile-payment
      className="rounded-md border border-white/10 bg-slate-950 p-3"
      onToggle={(event) => {
        if (event.currentTarget.open && !loaded) void load();
      }}
    >
      <summary className="cursor-pointer list-none">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-white">Payment</p>
            <p className="mt-0.5 text-xs text-slate-400">
              {ledgerAvailable
                ? balance == null
                  ? "Final total not set"
                  : `${formatMoney(balance)} remaining`
                : summary.jobTotalCents == null
                  ? "Final total not set"
                  : `Final total ${formatMoney(summary.jobTotalCents)}`}
            </p>
          </div>
          <span
            className={`rounded-full px-2 py-1 text-[11px] font-semibold ${statusClass(summary.status)}`}
          >
            {ledgerAvailable
              ? summary.status === "unknown"
                ? summary.jobTotalCents == null
                  ? "Total not set"
                  : "Payment status unavailable"
                : statusLabel(summary.status)
              : "Payments not enabled"}
          </span>
        </div>
      </summary>

      <div className="mt-4 space-y-4 border-t border-white/10 pt-4">
        {!online ? (
          <p className="rounded-md border border-amber-300/30 bg-amber-300/10 p-3 text-sm text-amber-100">
            Payments are disabled offline.
          </p>
        ) : null}
        {needsScope ? (
          <p className="rounded-md border border-amber-300/30 bg-amber-300/10 p-3 text-sm text-amber-100">
            {modern
              ? "Add work details before accepting payment."
              : "Add the quoted-to-remove summary before accepting payment."}
          </p>
        ) : null}
        {summary.status === "needs_review" ? (
          <p className="rounded-md border border-rose-300/30 bg-rose-300/10 p-3 text-sm text-rose-100">
            This payment needs owner review before another charge is attempted.
          </p>
        ) : null}
        {message ? (
          <p
            role="status"
            className="rounded-md border border-cyan-300/20 bg-cyan-300/10 p-3 text-sm leading-5 text-cyan-100"
          >
            {message}
          </p>
        ) : null}

        <MoneyDetails className="rounded-md border border-white/10 bg-slate-900 p-3 text-sm">
          {modern ? (
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-slate-200">
              Payment details
            </summary>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-400">
              {ledgerAvailable ? "Balance" : "Final job total"}
            </span>
            <span className="text-base font-semibold text-white">
              {formatMoney(
                ledgerAvailable ? summary.balanceCents : summary.jobTotalCents,
              )}
            </span>
          </div>
          {ledgerAvailable ? (
            <div className="mt-2 flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">Final job total</span>
              <span className="font-semibold text-slate-300">
                {formatMoney(summary.jobTotalCents)}
              </span>
            </div>
          ) : null}
          {summary.paidTowardJobCents > 0 ? (
            <div className="mt-2 flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">Paid toward job</span>
              <span className="font-semibold text-emerald-200">
                {formatMoney(summary.paidTowardJobCents)}
              </span>
            </div>
          ) : null}
          {summary.tipCents > 0 ? (
            <div className="mt-2 flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">Tips</span>
              <span className="font-semibold text-slate-300">
                {formatMoney(summary.tipCents)}
              </span>
            </div>
          ) : null}
          {summary.refundedCents > 0 ? (
            <div className="mt-2 flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">Refunded</span>
              <span className="font-semibold text-amber-200">
                {formatMoney(summary.refundedCents)}
              </span>
            </div>
          ) : null}
        </MoneyDetails>

        {canCollect ? (
          <>
            {summary.jobTotalCents == null ? (
              <label className="block">
                <span className="text-xs font-semibold text-slate-300">
                  Set final job total
                </span>
                <div className="mt-1 flex items-center rounded-md border border-white/10 bg-slate-900 focus-within:border-cyan-300">
                  <span className="pl-3 text-slate-400">$</span>
                  <input
                    value={finalTotal}
                    onChange={(event) => {
                      finalTotalDirtyRef.current = true;
                      finalTotalEditRevisionRef.current += 1;
                      setFinalTotal(event.target.value);
                    }}
                    inputMode="decimal"
                    disabled={busy !== null || Boolean(summary.activeAttemptId)}
                    className="min-w-0 flex-1 bg-transparent px-2 py-3 text-base text-white outline-none disabled:cursor-not-allowed disabled:text-slate-400"
                    placeholder="350.00"
                  />
                </div>
              </label>
            ) : canEditFinalTotal ? (
              <details className="rounded-md border border-white/10 bg-slate-900 p-3">
                <summary className="cursor-pointer text-sm font-semibold text-slate-200">
                  {modern ? "Change total" : "Edit final job total"}
                </summary>
                <div className="mt-3 space-y-3">
                  <label className="block">
                    <span className="text-xs font-semibold text-slate-300">
                      Final job total
                    </span>
                    <div className="mt-1 flex items-center rounded-md border border-white/10 bg-slate-950 focus-within:border-cyan-300">
                      <span className="pl-3 text-slate-400">$</span>
                      <input
                        value={finalTotal}
                        onChange={(event) => {
                          finalTotalDirtyRef.current = true;
                          finalTotalEditRevisionRef.current += 1;
                          setFinalTotal(event.target.value);
                        }}
                        inputMode="decimal"
                        disabled={
                          busy !== null || Boolean(summary.activeAttemptId)
                        }
                        className="min-w-0 flex-1 bg-transparent px-2 py-3 text-base text-white outline-none disabled:cursor-not-allowed disabled:text-slate-400"
                        placeholder="350.00"
                      />
                    </div>
                  </label>
                  {hasRecordedPayment && canManagePayments ? (
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-300">
                        Reason for total change
                      </span>
                      <input
                        value={changeReason}
                        onChange={(event) =>
                          setChangeReason(event.target.value)
                        }
                        maxLength={500}
                        className="mt-1 w-full rounded-md border border-white/10 bg-slate-950 px-3 py-2 text-base text-white"
                        placeholder="Required if changing a paid job"
                      />
                    </label>
                  ) : null}
                  {summary.activeAttemptId ? (
                    <p className="text-xs leading-5 text-amber-100">
                      The final total is locked while this Square attempt is
                      active.
                    </p>
                  ) : null}
                </div>
              </details>
            ) : null}

            {canEditFinalTotal &&
            (!modern || finalTotalIsDirty || busy === "total") ? (
              <button
                type="button"
                disabled={
                  !online ||
                  busy !== null ||
                  awaitingVersionRefresh ||
                  Boolean(summary.activeAttemptId) ||
                  !finalTotalIsDirty
                }
                onClick={() => void saveFinalTotalOnly()}
                className="w-full rounded-md border border-cyan-300/40 bg-cyan-300/10 px-3 py-3 text-sm font-semibold text-cyan-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === "total"
                  ? "Saving final job total…"
                  : finalTotalIsDirty
                    ? "Save final job total"
                    : "Final job total saved"}
              </button>
            ) : null}

            {ledgerAvailable ? (
              <>
                {squarePaymentsEnabled ? (
                  <>
                    <button
                      type="button"
                      disabled={
                        (!canStartNewPayment && !canResumeSquare) ||
                        busy !== null
                      }
                      onClick={() => void acceptSquare()}
                      className="w-full rounded-md bg-emerald-300 px-3 py-3 text-sm font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {busy === "square"
                        ? "Opening Square…"
                        : canResumeSquare
                          ? "Resume payment in Square"
                          : summary.activeAttemptId
                            ? modern
                              ? "Checking payment…"
                              : "Square verification in progress"
                            : `Accept payment${
                                typeof actionBalance === "number" &&
                                actionBalance > 0
                                  ? ` · ${formatMoney(actionBalance)}`
                                  : ""
                              }`}
                    </button>
                    <p className="text-xs leading-5 text-slate-400">
                      {modern
                        ? "Square opens for card payment. Wait for the confirmed payment status when you return."
                        : "Square opens on this phone for Tap to Pay, tip, and receipt. A return from Square is provisional until StonegateOS verifies the provider payment."}
                    </p>
                  </>
                ) : null}

                <details className="rounded-md border border-white/10 bg-slate-900 p-3">
                  <summary className="cursor-pointer text-sm font-semibold text-slate-200">
                    Record cash or check
                  </summary>
                  <div className="mt-3 space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      {(["cash", "check"] as const).map((tender) => (
                        <button
                          key={tender}
                          type="button"
                          onClick={() => setManualTender(tender)}
                          className={`rounded-md border px-3 py-2 text-sm font-semibold capitalize ${
                            manualTender === tender
                              ? "border-cyan-300 bg-cyan-300 text-slate-950"
                              : "border-white/10 bg-slate-950 text-slate-200"
                          }`}
                        >
                          {tender}
                        </button>
                      ))}
                    </div>
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-300">
                        Tip (optional)
                      </span>
                      <div className="mt-1 flex items-center rounded-md border border-white/10 bg-slate-950">
                        <span className="pl-3 text-slate-400">$</span>
                        <input
                          value={manualTip}
                          onChange={(event) => setManualTip(event.target.value)}
                          inputMode="decimal"
                          className="min-w-0 flex-1 bg-transparent px-2 py-2 text-base text-white outline-none"
                          placeholder="0.00"
                        />
                      </div>
                    </label>
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-300">
                        Note (optional)
                      </span>
                      <input
                        value={manualNote}
                        onChange={(event) => setManualNote(event.target.value)}
                        maxLength={500}
                        className="mt-1 w-full rounded-md border border-white/10 bg-slate-950 px-3 py-2 text-base text-white"
                        placeholder="Check number"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={!canStartNewPayment || busy !== null}
                      onClick={() => void recordManual()}
                      className="w-full rounded-md border border-cyan-300 bg-cyan-300 px-3 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
                    >
                      {busy === "manual"
                        ? "Recording…"
                        : `Record full ${manualTender} balance`}
                    </button>
                  </div>
                </details>
              </>
            ) : (
              <p className="rounded-md border border-slate-700 bg-slate-900 p-3 text-xs leading-5 text-slate-300">
                Payment collection is not enabled yet. You can still save the
                correct final job total for commissions and payouts.
              </p>
            )}
          </>
        ) : null}

        {summary.latestReceiptUrl ? (
          <a
            href={summary.latestReceiptUrl}
            target="_blank"
            rel="noreferrer"
            className="block rounded-md border border-white/10 bg-slate-900 px-3 py-2 text-center text-sm font-semibold text-cyan-100"
          >
            Open latest receipt
          </a>
        ) : null}

        {loading ? (
          <p className="text-sm text-slate-400">Loading payment history…</p>
        ) : rows.length ? (
          <details className="rounded-md border border-white/10 bg-slate-900 p-3">
            <summary className="cursor-pointer text-sm font-semibold text-slate-200">
              Payment history ({rows.length})
            </summary>
            <div className="mt-3 space-y-2">
              {rows.map((row) => (
                <div
                  key={row.id}
                  className="rounded-md border border-white/10 bg-slate-950 p-3 text-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold capitalize text-slate-200">
                        {row.legacySource
                          ? "Paid (legacy)"
                          : row.tenderType === "unspecified"
                            ? "Owner confirmed payment received"
                            : row.tenderType || row.provider || "Payment"}
                      </p>
                      <p className="mt-1 text-slate-400">
                        {row.cardBrand
                          ? `${row.cardBrand}${row.last4 ? ` •••• ${row.last4}` : ""}`
                          : row.canonicalStatus || "Unknown"}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-slate-100">
                        {formatMoney(row.jobAmountCents)}
                      </p>
                      {row.tipCents ? (
                        <p className="mt-1 text-slate-400">
                          Tip {formatMoney(row.tipCents)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {row.receiptUrl ? (
                    <a
                      href={row.receiptUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 block font-semibold text-cyan-100"
                    >
                      Receipt
                    </a>
                  ) : null}
                </div>
              ))}
            </div>
          </details>
        ) : loaded ? (
          <p className="text-xs text-slate-500">No payments recorded.</p>
        ) : null}

        <p className="text-xs leading-5 text-slate-500">
          Payment and job completion are separate. Mark the job complete only
          when the removal work is actually finished.
        </p>
      </div>
    </details>
  );
}
