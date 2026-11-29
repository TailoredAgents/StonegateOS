import { createHash } from "node:crypto";
import { DateTime } from "luxon";
import { z } from "zod";
import { callPhone, CALLS_TIMEZONE } from "./outbound-calls-policy";

export const batchConfigSchema = z
  .object({
    campaignIds: z.array(z.string().regex(/^\d+$/)).min(1).max(100),
    assigneeId: z.string().uuid(),
    readyResults: z
      .array(z.string().trim().min(1).max(120))
      .min(1)
      .max(20)
      .default(["Ready for owner"]),
    callbackResults: z
      .array(z.string().trim().min(1).max(120))
      .min(1)
      .max(20)
      .default(["Owner callback requested"]),
    dncResults: z
      .array(z.string().trim().min(1).max(120))
      .min(1)
      .max(20)
      .default(["Do not contact"]),
    resultField: z.string().min(1).max(160).default("disposition"),
    companyField: z.string().max(160).default("customfields.company"),
    callbackField: z.string().max(160).default("customfields.callback"),
  })
  .strict()
  .superRefine((v, ctx) => {
    const all = [...v.readyResults, ...v.callbackResults, ...v.dncResults].map(
      (x) => x.toLowerCase(),
    );
    if (new Set(all).size !== all.length)
      ctx.addIssue({
        code: "custom",
        message: "Each call result must have one meaning.",
      });
  });
export type BatchConfig = z.infer<typeof batchConfigSchema>;
export type BatchRecord = Record<string, unknown>;
export type BatchHandoff = {
  sourceEventId: string;
  sourceContactId: string;
  campaignId: string;
  campaignName: string;
  vaName: string;
  vaSourceId?: string | null;
  kind: "handoff" | "callback" | "dnc";
  business: string;
  contactName: string;
  phone: string | null;
  email: string | null;
  notes: string;
  callbackAt: string | null;
  callAt: string | null;
  dncPhones: string[];
  errors: string[];
};
export const batchObject = (v: unknown): BatchRecord =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as BatchRecord) : {};
const str = (v: unknown) =>
  typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
function field(record: BatchRecord, path: string): string {
  let value: unknown = record;
  for (const key of path.split(".")) {
    if (["__proto__", "constructor", "prototype"].includes(key)) return "";
    value = batchObject(value)[key];
  }
  return str(value);
}
function cleanText(value: unknown): string {
  return str(value)
    .replace(/<\/(?:p|div)>|<br\s*\/?\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim()
    .slice(0, 8000);
}
function callbackDate(value: string): string | null {
  if (!value) return null;
  const iso = DateTime.fromISO(value, { zone: CALLS_TIMEZONE });
  const date = iso.isValid
    ? iso
    : DateTime.fromFormat(value, "yyyy-MM-dd HH:mm", { zone: CALLS_TIMEZONE });
  return date.isValid ? date.toUTC().toISO() : null;
}
export function mapBatchHandoff(
  raw: BatchRecord,
  contact: BatchRecord,
  config: BatchConfig,
): BatchHandoff | null {
  const campaign = batchObject(raw["campaign"]);
  const campaignId = str(campaign["id"]);
  if (!config.campaignIds.includes(campaignId)) return null;
  const result = field(raw, config.resultField).toLowerCase();
  const matches = (values: string[]) =>
    values.some((v) => v.toLowerCase() === result);
  const kind = matches(config.dncResults)
    ? "dnc"
    : matches(config.callbackResults)
      ? "callback"
      : matches(config.readyResults)
        ? "handoff"
        : null;
  if (!kind) return null;
  const sourceContact = { ...batchObject(raw["contact"]), ...contact };
  const comments = Array.isArray(raw["comments"])
    ? raw["comments"]
        .map((c) =>
          cleanText(typeof c === "object" ? batchObject(c)["text"] : c),
        )
        .filter(Boolean)
        .join("\n")
    : cleanText(raw["comments"]);
  const notes = (comments || cleanText(sourceContact["comments"])).slice(
    0,
    5000,
  );
  const label = (name: string) =>
    notes.match(new RegExp(`^${name}:\\s*(.+)$`, "im"))?.[1]?.trim() ?? "";
  const business = (
    field(sourceContact, config.companyField) ||
    label("Business") ||
    label("Company")
  ).slice(0, 160);
  const callbackAt = callbackDate(
    field(sourceContact, config.callbackField) || label("Callback"),
  );
  const phone = callPhone(raw["customerNumber"]);
  const emailRaw = str(sourceContact["email"]).toLowerCase();
  const email = z.string().email().safeParse(emailRaw).success
    ? emailRaw
    : null;
  const agent = batchObject(raw["agent"]);
  const sourceEventId = str(raw["id"]),
    sourceContactId = str(sourceContact["id"]);
  const errors: string[] = [];
  if (!/^\d+$/.test(sourceEventId) || !/^\d+$/.test(sourceContactId))
    errors.push("Missing source identity");
  if (!phone) errors.push("Missing or invalid called phone");
  if (kind !== "dnc") {
    if (!business) errors.push("Missing business name");
    if (
      !notes
        .replace(/^(Business|Company|Contact|Callback):.*$/gim, "")
        .replace(/^Notes:\s*/gim, "")
        .trim()
    )
      errors.push("Missing handoff notes");
    if (kind === "callback" && !callbackAt)
      errors.push("Missing or invalid callback time");
  }
  const dncPhones = Array.isArray(sourceContact["phonenumbers"])
    ? sourceContact["phonenumbers"].flatMap((v) => {
        const n = batchObject(v);
        const p = callPhone(n["phonenumber"]);
        return p &&
          [true, 1, "1"].includes(n["dnc"] as boolean | number | string)
          ? [p]
          : [];
      })
    : [];
  if (kind === "dnc" && phone) dncPhones.push(phone);
  return {
    sourceEventId,
    sourceContactId,
    campaignId,
    campaignName: str(campaign["name"]),
    vaSourceId: str(agent["id"]) || null,
    vaName:
      typeof raw["agent"] === "string"
        ? raw["agent"]
        : [str(agent["firstname"]), str(agent["lastname"])]
            .filter(Boolean)
            .join(" "),
    kind,
    business,
    contactName: (
      label("Contact") ||
      [str(sourceContact["firstname"]), str(sourceContact["lastname"])]
        .filter(Boolean)
        .join(" ")
    ).slice(0, 160),
    phone,
    email,
    notes,
    callbackAt,
    callAt: str(raw["callStartTime"]) || null,
    dncPhones: [...new Set(dncPhones)],
    errors,
  };
}
export function batchFingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export class BatchApiError extends Error {
  constructor(
    public code: string,
    public retryAfterSeconds = 60,
  ) {
    super(code);
  }
}
export async function batchGet(
  path: string,
  query: Record<string, string> = {},
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  if (!/^\/(v2\/cdrs|contact\/\d+|contacts|campaigns)$/.test(path))
    throw new BatchApiError("unsupported_endpoint");
  const key = process.env["BATCHDIALER_API_KEY"]?.trim();
  if (!key) throw new BatchApiError("api_key_not_configured");
  const url = new URL("https://app.batchdialer.com/api" + path);
  Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));
  const response = await fetchImpl(url, {
    headers: { "X-ApiKey": key, Accept: "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const value = response.headers.get("retry-after");
    const retry =
      value && /^\d+$/.test(value)
        ? Number(value)
        : value
          ? Math.ceil((Date.parse(value) - Date.now()) / 1000)
          : 60;
    await response.body?.cancel();
    throw new BatchApiError(
      response.status === 429
        ? "rate_limited"
        : response.status === 401 || response.status === 403
          ? "api_key_rejected"
          : "provider_unavailable",
      Math.max(60, Math.min(3600, retry || 60)),
    );
  }
  const reader = response.body?.getReader();
  if (!reader) throw new BatchApiError("empty_response");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.length;
      if (bytes > 2_000_000) {
        await reader.cancel();
        throw new BatchApiError("response_too_large");
      }
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch (error) {
    if (error instanceof BatchApiError) throw error;
    throw new BatchApiError("invalid_response");
  } finally {
    reader.releaseLock();
  }
}
export function batchPage(value: unknown): {
  items: BatchRecord[];
  nextPage: string | null;
} {
  const data = batchObject(value);
  const items = Array.isArray(value)
    ? value
    : (data["items"] ?? data["data"] ?? data["cdrs"]);
  if (!Array.isArray(items)) throw new BatchApiError("unexpected_page_shape");
  const nextPage = str(data["nextPage"]) || null;
  if (nextPage && nextPage.length > 4000)
    throw new BatchApiError("invalid_cursor");
  return { items: items.map(batchObject), nextPage };
}
