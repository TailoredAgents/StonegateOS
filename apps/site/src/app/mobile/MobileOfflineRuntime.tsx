"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  MOBILE_MEDIA_QUEUE_EVENT,
  MOBILE_MEDIA_SYNC_ISSUE_EVENT,
  MOBILE_STORAGE_WARNING_EVENT,
  cacheAppointmentMedia,
  checkStoragePressure,
  getQueueSummary,
  listEmployeeQueue,
  registerMediaBackgroundSync,
  reportOfflineQueueHealth,
  requestPersistentStorage,
  saveAppointmentSnapshots,
  syncQueuedMedia,
  type MobileMediaSyncIssueEventDetail,
  type PersistentStorageState,
  type QueueSummary,
} from "./lib/offline-media";
import {
  MOBILE_EXPENSE_QUEUE_EVENT,
  registerExpenseBackgroundSync,
  reportExpenseQueueHealth,
  syncEmployeeExpenseCaptures,
} from "./lib/expense-capture-queue";

import type { MobileSnapshotInput as SnapshotInput } from "./lib/offline-snapshots";

/** Background snapshots never delay or stream into the interactive screen. */
export function MobileOfflineSnapshotLoader({
  employeeId,
  dayKey,
  refreshKey,
}: {
  employeeId: string;
  dayKey: string;
  refreshKey: object;
}) {
  const [data, setData] = React.useState<{
    employeeId: string;
    dayKey: string;
    snapshots: SnapshotInput[];
  } | null>(null);
  React.useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (!navigator.onLine) return;
      void fetch("/api/mobile/offline-snapshots", {
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) return;
          const payload = (await response.json()) as {
            employeeId?: string;
            dayKey?: string;
            snapshots?: SnapshotInput[];
          } | null;
          if (
            !controller.signal.aborted &&
            payload?.employeeId === employeeId &&
            payload.dayKey === dayKey &&
            Array.isArray(payload.snapshots)
          )
            setData({ employeeId, dayKey, snapshots: payload.snapshots });
        })
        .catch(() => undefined);
    }, 500);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [employeeId, dayKey, refreshKey]);
  return data?.employeeId === employeeId && data.dayKey === dayKey ? (
    <MobileOfflineSnapshotCache
      employeeId={employeeId}
      dayKey={dayKey}
      authoritative
      snapshots={data.snapshots}
    />
  ) : null;
}

function queueIssueMessage(
  issue: MobileMediaSyncIssueEventDetail | null,
): string | null {
  if (!issue) return null;
  if (issue.code === "quoted_scope_required") {
    return "Open the appointment’s Quoted Work section and save the “Quoted to remove” summary. Uploading will resume automatically.";
  }
  if (
    issue.code === "appointment_media_writes_disabled" ||
    issue.code === "media_writes_disabled"
  ) {
    return "Photo uploads are temporarily disabled. The originals remain safe on this phone.";
  }
  if (issue.mode === "auth_paused") {
    return "Sign in again to resume uploading. The originals remain safe on this phone.";
  }
  if (issue.code === "forbidden" || issue.code === "unauthorized") {
    return "This account does not currently have permission to upload appointment photos.";
  }
  if (issue.mode === "retry") {
    return "The connection was interrupted. Keep StonegateOS open; it will retry automatically.";
  }
  return "At least one photo needs attention. Open that appointment’s Quoted Work section for details.";
}

function mediaItems(payload: unknown): Array<{
  id: string;
  caption?: string | null;
  source?: string | null;
  isCover?: boolean;
  sortOrder?: number;
  displayUrl?: string | null;
  contentType?: string | null;
}> | null {
  if (!payload || typeof payload !== "object") return null;
  const value = (payload as Record<string, unknown>)["items"];
  if (!Array.isArray(value)) return null;
  return Array.isArray(value)
    ? value.filter(
        (
          item,
        ): item is {
          id: string;
          caption?: string | null;
          source?: string | null;
          isCover?: boolean;
          sortOrder?: number;
          displayUrl?: string | null;
          contentType?: string | null;
        } =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as Record<string, unknown>)["id"] === "string",
      )
    : [];
}

// Only offline warming is cached. Open job views still fetch current media.
// Keys include the employee so signing into a different account cannot reuse a cache.
const warmedMedia = new Map<string, { revision: string; at: number }>();

export function MobileOfflineSnapshotCache({
  employeeId,
  dayKey,
  authoritative,
  snapshots,
}: {
  employeeId: string;
  dayKey: string;
  authoritative: boolean;
  snapshots: SnapshotInput[];
}) {
  React.useEffect(() => {
    void saveAppointmentSnapshots(employeeId, dayKey, snapshots, {
      authoritative,
    }).catch(() => undefined);
    const controller = new AbortController();
    const prefetch = async () => {
      const pending = [...snapshots];
      const worker = async () => {
        while (pending.length && !controller.signal.aborted) {
          const snapshot = pending.shift()!;
          const key = `${employeeId}:${snapshot.appointmentId}`;
          const revision = JSON.stringify(snapshot.mediaSummary);
          const previous = warmedMedia.get(key);
          if (
            previous?.revision === revision &&
            Date.now() - previous.at < 60_000
          )
            continue;
          try {
            let items: NonNullable<ReturnType<typeof mediaItems>> = [];
            // An authoritative empty summary also removes photos deleted since the last visit.
            if (!snapshot.mediaKnownEmpty) {
              const response = await fetch(
                `/api/mobile/appointments/${encodeURIComponent(snapshot.appointmentId)}/media`,
                {
                  cache: "no-store",
                  signal: controller.signal,
                },
              );
              if (!response.ok) continue;
              const parsed = mediaItems(await response.json());
              if (!parsed) continue;
              items = parsed;
            }
            if (controller.signal.aborted) return;
            await cacheAppointmentMedia(
              employeeId,
              snapshot.appointmentId,
              items.map((item) => ({
                ...item,
                orderIndex: item.sortOrder ?? 0,
              })),
            );
            warmedMedia.set(key, { revision, at: Date.now() });
            if (warmedMedia.size > 500)
              warmedMedia.delete(warmedMedia.keys().next().value!);
          } catch {
            // Failed/aborted reads remain eligible on the next visit.
          }
        }
      };
      // Background work must not fill every connection while the user opens a record.
      await Promise.all([worker(), worker()]);
    };
    const timer = window.setTimeout(() => {
      void prefetch();
    }, 1_000);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [authoritative, dayKey, employeeId, snapshots]);
  return null;
}

export function MobileOfflineRuntime({
  showStorageGuidance = true,
  employeeId,
}: {
  showStorageGuidance?: boolean;
  employeeId: string;
}) {
  const router = useRouter();
  const [queue, setQueue] = React.useState<QueueSummary | null>(null);
  const [persistentStorage, setPersistentStorage] =
    React.useState<PersistentStorageState | null>(null);
  const [storagePressure, setStoragePressure] = React.useState<number | null>(
    null,
  );
  const [syncIssue, setSyncIssue] =
    React.useState<MobileMediaSyncIssueEventDetail | null>(null);
  const expenseSyncInFlightRef = React.useRef<Promise<void> | null>(null);

  const refreshQueue = React.useCallback(async () => {
    const rows = await listEmployeeQueue(employeeId).catch(() => null);
    const summary = rows
      ? await getQueueSummary(employeeId, rows).catch(() => null)
      : null;
    setQueue(summary);
    if (rows) {
      setSyncIssue((current) =>
        current && !rows.some((row) => row.clientId === current.clientId)
          ? null
          : current,
      );
    }
    if (summary?.total) void registerMediaBackgroundSync();
    void reportOfflineQueueHealth(employeeId);
  }, [employeeId]);

  const synchronize = React.useCallback(async () => {
    const current = await getQueueSummary(employeeId).catch(() => null);
    if (!current?.total || current.failed === current.total) {
      if (current) setQueue(current);
      return;
    }
    await syncQueuedMedia(employeeId).catch(() => undefined);
    await refreshQueue();
  }, [employeeId, refreshQueue]);

  const synchronizeExpenses = React.useCallback((): Promise<void> => {
    const active = expenseSyncInFlightRef.current;
    if (active) return active;

    const operation = (async () => {
      await syncEmployeeExpenseCaptures(employeeId).catch(() => undefined);
      void registerExpenseBackgroundSync();
      await reportExpenseQueueHealth(employeeId);
    })();
    const settled = operation.finally(() => {
      if (expenseSyncInFlightRef.current === settled) {
        expenseSyncInFlightRef.current = null;
      }
    });
    expenseSyncInFlightRef.current = settled;
    return settled;
  }, [employeeId]);

  React.useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/mobile-sw.js", {
      scope: "/mobile",
    });
  }, []);

  React.useEffect(() => {
    let hiddenAt: number | null = null;
    let lastRefreshAt = Date.now();

    const refreshServerData = () => {
      if (!navigator.onLine) return;
      const now = Date.now();
      if (now - lastRefreshAt < 15_000) return;
      lastRefreshAt = now;
      router.refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt !== null && Date.now() - hiddenAt >= 15_000) {
        hiddenAt = null;
        refreshServerData();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) refreshServerData();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", refreshServerData);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", refreshServerData);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [router]);

  React.useEffect(() => {
    void requestPersistentStorage().then(setPersistentStorage);
    void checkStoragePressure().then(setStoragePressure);
  }, []);

  React.useEffect(() => {
    void refreshQueue();
    void synchronize();
    void synchronizeExpenses();

    const onOnline = () => {
      void synchronize();
      void synchronizeExpenses();
    };
    const onQueueChange = () => {
      void refreshQueue();
      void synchronize();
    };
    const onExpenseQueueChange = () => {
      void synchronizeExpenses();
    };
    const onStorageWarning = (event: Event) => {
      const detail = (event as CustomEvent<{ ratio?: number }>).detail;
      if (typeof detail?.ratio === "number") setStoragePressure(detail.ratio);
    };
    const onSyncIssue = (event: Event) => {
      const detail = (event as CustomEvent<MobileMediaSyncIssueEventDetail>)
        .detail;
      if (detail?.employeeId === employeeId) setSyncIssue(detail);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void synchronize();
        void synchronizeExpenses();
        void checkStoragePressure().then(setStoragePressure);
      }
    };
    const onWorkerMessage = (event: MessageEvent<unknown>) => {
      if (
        typeof event.data === "object" &&
        event.data !== null &&
        [
          "stonegate-media-sync-complete",
          "stonegate-expense-sync-complete",
        ].includes(String((event.data as Record<string, unknown>)["type"]))
      ) {
        void refreshQueue();
        void synchronizeExpenses();
        void checkStoragePressure().then(setStoragePressure);
      }
    };
    const retryTimer = window.setInterval(() => {
      void refreshQueue();
      if (document.visibilityState === "visible") {
        void synchronize();
        void synchronizeExpenses();
      }
    }, 15_000);

    window.addEventListener("online", onOnline);
    window.addEventListener(MOBILE_MEDIA_QUEUE_EVENT, onQueueChange);
    window.addEventListener(MOBILE_EXPENSE_QUEUE_EVENT, onExpenseQueueChange);
    window.addEventListener(MOBILE_MEDIA_SYNC_ISSUE_EVENT, onSyncIssue);
    window.addEventListener(MOBILE_STORAGE_WARNING_EVENT, onStorageWarning);
    document.addEventListener("visibilitychange", onVisibility);
    navigator.serviceWorker?.addEventListener("message", onWorkerMessage);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener(MOBILE_MEDIA_QUEUE_EVENT, onQueueChange);
      window.removeEventListener(
        MOBILE_EXPENSE_QUEUE_EVENT,
        onExpenseQueueChange,
      );
      window.removeEventListener(MOBILE_MEDIA_SYNC_ISSUE_EVENT, onSyncIssue);
      window.removeEventListener(
        MOBILE_STORAGE_WARNING_EVENT,
        onStorageWarning,
      );
      document.removeEventListener("visibilitychange", onVisibility);
      navigator.serviceWorker?.removeEventListener("message", onWorkerMessage);
      window.clearInterval(retryTimer);
    };
  }, [employeeId, refreshQueue, synchronize, synchronizeExpenses]);

  const persistenceWarning =
    persistentStorage !== null &&
    persistentStorage !== "granted" &&
    (showStorageGuidance || Boolean(queue?.total));
  const issueMessage = queueIssueMessage(syncIssue);

  if (
    !queue?.total &&
    !persistenceWarning &&
    (storagePressure === null || storagePressure < 0.8)
  ) {
    return null;
  }

  return (
    <div className="space-y-2" aria-live="polite">
      {queue?.total ? (
        <div
          className={`rounded-lg border p-3 text-sm ${
            queue.failed || queue.stale || issueMessage
              ? "border-amber-300/30 bg-amber-300/10 text-amber-100"
              : "border-cyan-300/30 bg-cyan-300/10 text-cyan-100"
          }`}
        >
          <p className="font-semibold">
            {queue.total} photo{queue.total === 1 ? "" : "s"} waiting to upload
          </p>
          <p className="mt-1 text-xs leading-5">
            {queue.uploading ? `${queue.uploading} uploading now. ` : ""}
            {queue.failed ? `${queue.failed} need retry. ` : ""}
            {queue.stale
              ? `${queue.stale} have been waiting more than 24 hours.`
              : "They stay safely on this phone until upload succeeds."}
          </p>
          {issueMessage ? (
            <p className="mt-2 text-xs font-semibold leading-5">
              {issueMessage}
            </p>
          ) : null}
        </div>
      ) : null}
      {storagePressure !== null && storagePressure >= 0.8 ? (
        <div className="rounded-lg border border-amber-300/30 bg-amber-300/10 p-3 text-sm text-amber-100">
          Phone storage is nearly full. Keep StonegateOS open with a connection
          so queued photos can finish uploading.
        </div>
      ) : null}
      {persistenceWarning ? (
        <div className="rounded-lg border border-amber-300/30 bg-amber-300/10 p-3 text-sm text-amber-100">
          This phone cannot guarantee protected offline storage. Keep
          StonegateOS open until queued photos finish uploading, and avoid
          clearing browser data.
        </div>
      ) : null}
    </div>
  );
}
