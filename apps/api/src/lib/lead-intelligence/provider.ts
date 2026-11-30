import { resolveOpenAiApiEndpoint } from "@myst-os/sdk";
import { ACTOR, qualification, type Post } from "./contract";
import { modelCost } from "./cost";
import { QUALIFICATION_INSTRUCTIONS } from "./qualification-policy";
/** Byte bound also provides a conservative token ceiling, including non-Latin text. */
export function qualificationInput(post: Post, focus: string) {
  const bounded = { ...post, comments: [...post.comments] };
  const value = () =>
    JSON.stringify({ focus: focus.slice(0, 9000), post: bounded });
  while (Buffer.byteLength(value(), "utf8") > 50000 && bounded.comments.length)
    bounded.comments.pop();
  while (
    Buffer.byteLength(value(), "utf8") > 50000 &&
    bounded.text.length > 100
  )
    bounded.text = bounded.text.slice(0, Math.floor(bounded.text.length / 2));
  if (Buffer.byteLength(value(), "utf8") > 50000)
    throw Error("qualification_input_too_large");
  return value();
}
export async function boundedJson<T>(response: Response, max = 2000000) {
  if (!response.ok || !response.body) throw Error("provider_unavailable");
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      size += r.value.length;
      if (size > max) {
        await reader.cancel();
        throw Error("provider_response_too_large");
      }
      chunks.push(r.value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}
export type ApifyRun = {
  id: string;
  defaultDatasetId: string;
  status: string;
  usageTotalUsd?: number;
  actId: string;
  startedAt: string;
  defaultKeyValueStoreId: string;
};
export async function apify<T = { data: ApifyRun }>(
  path: string,
  body?: unknown,
) {
  const token = process.env["APIFY_API_TOKEN"]?.trim();
  if (!token) throw Error("apify_not_configured");
  return boundedJson<T>(
    await fetch("https://api.apify.com/v2/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    }),
  );
}
export async function startCollection(urls: string[], lookbackHours = 48) {
  if (
    !Number.isInteger(lookbackHours) ||
    lookbackHours < 2 ||
    lookbackHours > 48
  )
    throw Error("invalid_collection_window");
  return (
    await apify(
      `actors/${ACTOR}/runs?maxTotalChargeUsd=0.5&timeout=300&restartOnError=false`,
      {
        startUrls: urls.map((url) => ({ url })),
        viewOption: "CHRONOLOGICAL",
        onlyPostsNewerThan: `${lookbackHours} hours`,
        maxItems: 20,
        includeComments: true,
        fetchAllComments: false,
        includeCommentReplies: false,
        monitoringMode: false,
      },
    )
  ).data;
}
export async function qualifyPost(post: Post, focus: string) {
  const key = process.env["OPENAI_API_KEY"]?.trim();
  if (!key) throw Error("ai_not_configured");
  const assessment = {
    type: "object",
    additionalProperties: false,
    required: [
      "signal",
      "solutionFit",
      "buyingIntent",
      "confidence",
      "problem",
      "possibleHelp",
      "discoveryQuestion",
      "sourceCommentId",
      "location",
      "urgency",
      "serviceScope",
      "channel",
    ],
    properties: {
      signal: {
        type: "string",
        enum: [
          "direct_request",
          "moving_cleanout",
          "demolition_debris",
          "property_turnover",
          "recurring_service",
          "partnership",
          "irrelevant",
        ],
      },
      solutionFit: { type: "integer" },
      buyingIntent: { type: "integer" },
      confidence: { type: "string", enum: ["low", "medium", "high"] },
      problem: { type: "string" },
      possibleHelp: { type: "string" },
      discoveryQuestion: { type: "string" },
      sourceCommentId: { type: ["string", "null"] },
      location: { type: "string" },
      urgency: { type: "string" },
      serviceScope: {
        type: "string",
        enum: ["supported", "cleanup_only", "clarify", "outside_scope"],
      },
      channel: {
        type: "string",
        enum: ["comment", "message_invited", "clarify"],
      },
    },
  };
  const schema = {
    type: "object",
    additionalProperties: false,
    required: [
      "title",
      "score",
      "category",
      "reason",
      "evidence",
      "budget",
      "suggestedComment",
      "uncertainties",
      "assessment",
    ],
    properties: {
      title: { type: "string" },
      score: { type: "integer" },
      category: {
        type: "string",
        enum: [
          "removal",
          "cleanout",
          "demolition_debris",
          "partnership",
          "irrelevant",
        ],
      },
      reason: { type: "string" },
      evidence: { type: "string" },
      budget: { type: "string" },
      suggestedComment: { type: "string" },
      uncertainties: { type: "array", items: { type: "string" } },
      assessment,
    },
  };
  const r = await boundedJson<{
    status: string;
    output: { content?: { type: string; text?: string }[] }[];
    usage?: { input_tokens: number; output_tokens: number };
  }>(
    await fetch(resolveOpenAiApiEndpoint("responses", process.env), {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        model: process.env["LEAD_INTELLIGENCE_MODEL"] || "gpt-6-luna",
        store: false,
        max_output_tokens: 2200,
        reasoning: { effort: "low" },
        input: [
          { role: "system", content: QUALIFICATION_INSTRUCTIONS },
          { role: "user", content: qualificationInput(post, focus) },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "opportunity",
            strict: true,
            schema,
          },
        },
      }),
    }),
    200000,
  );
  if (r["status"] !== "completed") throw Error("qualification_incomplete");
  const text = (r.output || [])
    .flatMap(
      (o: {
        content?: {
          type: string;
          text?: string;
        }[];
      }) => o.content || [],
    )
    .filter((c: { type: string }) => c.type === "output_text")
    .map((c) => c.text || "")
    .join("");
  const usage = r.usage,
    cost =
      usage &&
      Number.isSafeInteger(usage.input_tokens) &&
      usage.input_tokens >= 0 &&
      Number.isSafeInteger(usage?.output_tokens) &&
      usage.output_tokens >= 0
        ? modelCost(usage.input_tokens, usage.output_tokens)
        : null;
  return {
    qualification: qualification(JSON.parse(text), post, true),
    costMicros: cost,
  };
}
