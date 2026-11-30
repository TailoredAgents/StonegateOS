import type { Opportunity, Settings } from "./service";
import type { Qualification } from "./contract";
export type SourceRow = {
  id: string;
  url: string;
  checkpoint: string | Date | null;
};
export type SettingsRow = Settings & { workspace_id: string };
export type OpportunityRow = Opportunity & {
  workspace_id: string;
  source_key: string;
  focus: string;
  source_rules: string;
  lease_token: string | null;
};
export type AlertCandidate = OpportunityRow & {
  qualification: Qualification;
  recipient_user_id: string;
  recipient_phone: string;
  daily_alert_limit: number | null;
};
export type RunRow = {
  id: string;
  workspace_id: string;
  spend_id: string;
  status: string;
  provider_id: string | null;
  dataset_id: string | null;
  item_offset: number;
  lookback_hours: number;
  new_posts: number | null;
  duplicate_posts: number | null;
  imported: number;
  source_snapshot: { id: string; url: string }[];
  created_at: string | Date;
  token?: string;
  lease_token: string | null;
};
export type AlertRow = {
  id: string;
  workspace_id: string;
  provider_sid: string;
  account_sid: string;
  sender_phone: string;
  recipient_phone: string;
  status: string;
  spend_id: string;
  body: string;
};
