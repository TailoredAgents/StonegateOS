import {
  responseRecord,
  responseMessage,
} from "@/app/team/lib/response-detail";
export type CallItem = {
  id: string;
  taskId: string;
  companyId: string;
  contactId: string;
  business: string;
  contactName: string;
  phone: string;
  reason: string;
  kind: string;
  state: string;
  reviewReason: string | null;
  vaName: string | null;
  campaign: string | null;
  attempts: number;
  version: number;
  dueAt: string;
  assigneeId: string;
  blocked: boolean;
};
export type CallingSession = {
  id: string;
  mode: "phone" | "browser";
  state: string;
  version: number;
  current_operation_id: string | null;
  current_handoff_id: string | null;
  agent_joined_at: string | null;
  draft_notes: string;
  draft_version: number;
  skipped_ids: string[];
  last_error: string | null;
};
export type CallsData = {
  items: CallItem[];
  nextEligible: CallItem | null;
  nextOffset: number | null;
  session: CallingSession | null;
  current: CallItem | null;
  operation: {
    id: string;
    state: string;
    terminalOutcome: string | null;
    callSid: string | null;
    resolved?: boolean;
  } | null;
  counts: { due: number; scheduled: number; review: number };
  nextSteps: Array<{
    id: string;
    title: string;
    notes: string;
    dueAt: string;
    companyId: string;
    business: string;
    version: string;
  }>;
  history: Array<{
    id: string;
    disposition: string;
    notes: string;
    createdAt: string;
    summary?: string | null;
  }>;
  members: Array<{ id: string; name: string }>;
  health: { error: string | null; lastScanAt: string | null; review: number };
  features: { intake: boolean; phone: boolean; browser: boolean };
  suggestedCallbackAt: string;
};
export async function callingApi<T>(
  path: string,
  body?: unknown,
  version?: number | string,
  key?: string,
): Promise<T> {
  const response = await fetch("/api/team/calling/" + path, {
    method: body === undefined ? "GET" : "POST",
    cache: "no-store",
    headers:
      body === undefined
        ? {}
        : {
            "Content-Type": "application/json",
            "Idempotency-Key": key ?? crypto.randomUUID(),
            ...(version === undefined ? {} : { "If-Match": String(version) }),
          },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = responseRecord(
    await response.json().catch(() => ({
      ok: false,
      message: "The response could not be read. Refresh before retrying.",
    })),
  );
  if (!response.ok || result["ok"] === false)
    throw new Error(
      responseMessage(result, "The operation could not be completed."),
    );
  return (result["data"] ?? result) as T;
}
export function easternInput(iso: string) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
  return parts.replace(" ", "T");
}
export function easternIso(input: string) {
  // Resolve a wall-clock input without depending on the browser's own timezone.
  const naive = new Date(input + "Z");
  let value = naive.getTime();
  for (let i = 0; i < 3; i++) {
    const local = easternInput(new Date(value).toISOString());
    const delta = naive.getTime() - new Date(local + "Z").getTime();
    if (!delta) break;
    value += delta;
  }
  if (
    !Number.isFinite(value) ||
    easternInput(new Date(value).toISOString()) !== input
  )
    throw new Error(
      "That time does not exist in Eastern time. Choose another time.",
    );
  return new Date(value).toISOString();
}
export const callTime = (value: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
