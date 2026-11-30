export type Post = {
  key: string;
  url: string;
  text: string;
  authorName: string;
  authorId: string;
  postedAt: string | null;
  timeVerified: boolean;
  comments: { id: string; text: string; author: string; url: string }[];
};
export const signalLabels = {
  direct_request: "Direct request",
  moving_cleanout: "Moving or cleanout",
  demolition_debris: "Demolition or debris",
  property_turnover: "Property turnover",
  recurring_service: "Recurring service",
  partnership: "Partnership potential",
  irrelevant: "Not relevant",
} as const;
export const statuses = [
  "new",
  "reviewed",
  "contacted",
  "replied",
  "dismissed",
  "converted",
] as const;
export type Qualification = {
  title: string;
  score: number;
  category: string;
  reason: string;
  evidence: string;
  budget: string;
  suggestedComment: string;
  uncertainties: string[];
  assessment?: {
    signal: keyof typeof signalLabels;
    solutionFit: number;
    buyingIntent: number;
    confidence: string;
    problem: string;
    possibleHelp: string;
    discoveryQuestion: string;
    sourceCommentId: string | null;
    location: string;
    urgency: string;
    serviceScope: string;
    channel: string;
  };
};
export type Settings = {
  revision: number;
  enabled: boolean;
  alerts_enabled: boolean;
  monthly_limit_micros: number;
  minimum_score: number;
  interval_minutes: number;
  recipient_user_id: string;
  recipient_phone: string;
  focus: string;
  daily_alert_limit: number | null;
};
export type Opportunity = {
  id: string;
  source_id: string;
  post_url: string;
  original_text: string;
  author_name: string;
  author_id: string;
  comments: Post["comments"];
  posted_at: string | null;
  time_verified: boolean;
  qualification_status: string;
  qualification: Qualification | null;
  score: number | null;
  error_code: string | null;
  status: (typeof statuses)[number];
  draft: string;
  notes: string;
  revision: number;
  lead_id: string | null;
  sales_opportunity_id: string | null;
  created_at: string;
  source_name: string;
  alert_status: string | null;
  alert_cost_micros: number | null;
  alert_cost_error: string | null;
};
export type Workspace = {
  settings: Settings;
  items: Opportunity[];
  detail: Opportunity | null;
  count: number;
  sources: {
    id: string;
    url: string;
    name: string;
    enabled: boolean;
    notes?: string;
    research?: Record<string, unknown>;
    last_attempt_at?: string | null;
    last_status?: string | null;
    last_error?: string | null;
  }[];
  runs: {
    id: string;
    status: string;
    imported: number;
    new_posts: number | null;
    duplicate_posts: number | null;
    lookback_hours: number;
    error_code: string | null;
    created_at: string;
    provider_id: string | null;
  }[];
  dailyLimit?: number;
  dailyUsed?: number;
  used: number;
  confirmed: number;
  pending: number;
  members: { id: string; name: string; phone: string | null }[];
  admin: boolean;
  canEdit: boolean;
  canConvert: boolean;
  configured: { worker: boolean; apify: boolean; ai: boolean; sms: boolean };
};
