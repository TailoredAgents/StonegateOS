import { z } from "zod";
export const ACTOR = "memo23~facebook-public-group-posts-scraper";
export const statuses = [
  "new",
  "reviewed",
  "contacted",
  "replied",
  "dismissed",
  "converted",
] as const;
export function facebookUrl(value: string, groupOnly = false) {
  const u = new URL(value);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !["www.facebook.com", "facebook.com", "m.facebook.com"].includes(u.hostname)
  )
    throw Error("Use a public Facebook group URL.");
  const m = u.pathname.match(
    /^\/groups\/([A-Za-z0-9._-]{1,100})(?:\/(?:posts|permalink)\/([A-Za-z0-9]{1,80}))?\/?$/,
  );
  if (!m || (groupOnly && m[2]))
    throw Error("Use a Facebook group or group post link.");
  return `https://www.facebook.com/groups/${m[1]}${m[2] ? "/posts/" + m[2] + "/" : "/"}${!groupOnly && /^\d+$/.test(u.searchParams.get("comment_id") || "") ? "?comment_id=" + u.searchParams.get("comment_id") : ""}`;
}
const short = (v: unknown, n: number) =>
  typeof v === "string" ? v.slice(0, n) : "";
export type Post = {
  key: string;
  url: string;
  text: string;
  authorName: string;
  authorId: string;
  postedAt: string | null;
  timeVerified: boolean;
  comments: {
    id: string;
    text: string;
    author: string;
    url: string;
  }[];
};
export function normalizePost(raw: unknown, sourceUrl: string): Post {
  const r = z
    .object({
      url: z.string(),
      text: z.string().min(1),
      inputUrl: z.string().optional(),
      facebookId: z.string().optional(),
      legacyId: z.string().optional(),
      time: z.string().nullable().optional(),
      timeSource: z.string().optional(),
      user: z
        .object({ id: z.string().optional(), name: z.string().optional() })
        .optional(),
      topComments: z.array(z.unknown()).optional(),
    })
    .passthrough()
    .parse(raw);
  const url = facebookUrl(r.url),
    source = facebookUrl(sourceUrl, true);
  // Apify may resolve a group slug to its numeric Facebook ID. Require both the
  // original configured input and the returned group ID for that alias case.
  const resolved =
    !!r.inputUrl &&
    facebookUrl(r.inputUrl, true) === source &&
    !!r.facebookId &&
    /^\d+$/.test(r.facebookId) &&
    url.startsWith(`https://www.facebook.com/groups/${r.facebookId}/`);
  if (!url.startsWith(source) && !resolved)
    throw Error("Post does not belong to this source.");
  const key = url.split("?")[0]!;
  if (!/\/posts\//.test(key)) throw Error("A direct post URL is required.");
  const comments = (r.topComments || []).slice(0, 20).flatMap((raw) => {
    try {
      const c = z
        .object({
          commentId: z.string(),
          text: z.string(),
          profileName: z.string().optional(),
          commentUrl: z.string(),
        })
        .parse(raw);
      const cu = facebookUrl(c.commentUrl);
      if (cu.split("?")[0] !== key) return [];
      return [
        {
          id: c.commentId.slice(0, 200),
          text: c.text.slice(0, 1500),
          author: short(c.profileName, 120),
          url: cu,
        },
      ];
    } catch {
      return [];
    }
  });
  return {
    key,
    url: key,
    text: r.text.slice(0, 8000),
    authorName: short(r.user?.name, 120),
    authorId: short(r.user?.["id"], 200),
    postedAt:
      r.time && Number.isFinite(Date.parse(r.time))
        ? new Date(r.time).toISOString()
        : null,
    timeVerified:
      r.timeSource === "story" &&
      !!r.time &&
      Number.isFinite(Date.parse(r.time)),
    comments,
  };
}
export const signalLabels = {
  direct_request: "Direct request",
  moving_cleanout: "Moving or cleanout",
  demolition_debris: "Demolition or debris",
  property_turnover: "Property turnover",
  recurring_service: "Recurring service",
  partnership: "Partnership potential",
  irrelevant: "Not relevant",
} as const;
export const assessmentSchema = z
  .object({
    signal: z.enum([
      "direct_request",
      "moving_cleanout",
      "demolition_debris",
      "property_turnover",
      "recurring_service",
      "partnership",
      "irrelevant",
    ]),
    solutionFit: z.number().int().min(0).max(100),
    buyingIntent: z.number().int().min(0).max(100),
    confidence: z.enum(["low", "medium", "high"]),
    problem: z.string().min(1).max(600),
    possibleHelp: z.string().max(700),
    discoveryQuestion: z.string().max(300),
    sourceCommentId: z.string().min(1).max(200).nullable(),
    location: z.string().max(300),
    urgency: z.string().max(300),
    serviceScope: z.enum([
      "supported",
      "cleanup_only",
      "clarify",
      "outside_scope",
    ]),
    channel: z.enum(["comment", "message_invited", "clarify"]),
  })
  .strict();
// Existing saved assessments remain readable. New provider replies require the expanded contract.
export const qualificationSchema = z
  .object({
    title: z.string().min(1).max(120),
    score: z.number().int().min(0).max(100),
    category: z.enum([
      "removal",
      "cleanout",
      "demolition_debris",
      "partnership",
      "irrelevant",
    ]),
    reason: z.string().max(1200),
    evidence: z.string().max(800),
    budget: z.string().max(160),
    suggestedComment: z.string().max(400),
    uncertainties: z.array(z.string().max(300)).max(6),
    assessment: assessmentSchema.optional(),
  })
  .strict();
export type Qualification = z.infer<typeof qualificationSchema>;
export function qualification(
  value: unknown,
  p: Post,
  requireAssessment = false,
) {
  const q = (
      requireAssessment
        ? qualificationSchema.extend({ assessment: assessmentSchema })
        : qualificationSchema
    ).parse(value),
    a = q.assessment;
  const source = a?.sourceCommentId
    ? p.comments.find((c) => c["id"] === a.sourceCommentId)
    : null;
  if (a?.sourceCommentId && !source) throw Error("qualification_source");
  const evidenceMatches = a
    ? (source?.text ?? p.text).includes(q.evidence)
    : p.text.includes(q.evidence) ||
      p.comments.some((c) => c.text.includes(q.evidence));
  if (q.category !== "irrelevant" && (!q.evidence || !evidenceMatches))
    throw Error("qualification_evidence");
  if (a) {
    if ((q.category === "irrelevant") !== (a.signal === "irrelevant"))
      throw Error("qualification_signal");
    if (
      q.category !== "irrelevant" &&
      (!a.possibleHelp.trim() || !a.discoveryQuestion.trim())
    )
      throw Error("qualification_hypothesis");
    // Latent problems can rank highly without purchase intent. Weak evidence stays below default SMS priority.
    q["score"] =
      q.category === "irrelevant"
        ? 0
        : Math.min(
            a.solutionFit,
            a.confidence === "low" ? 59 : a.confidence === "medium" ? 89 : 100,
          );
    if (a.serviceScope === "outside_scope")
      q["score"] = Math.min(q["score"], 49);
    if (q.category === "irrelevant") {
      a.solutionFit = 0;
      a.buyingIntent = 0;
      q.suggestedComment = "";
    }
  }
  return q;
}
export function alertText(
  title: string,
  draft: string,
  postUrl: string,
  crmUrl: string,
) {
  // Keep the original post and review links intact, with a short editable draft.
  const safe = (s: string, n: number) =>
    s.replace(/[\r\n\t]+/g, " ").slice(0, n);
  return `Stonegate opportunity: ${safe(title, 50)}\nPost: ${facebookUrl(postUrl)}\nSuggested comment: ${safe(draft, 120)}\nReview: ${crmUrl}`;
}
