CREATE TABLE intelligence_settings (
 workspace_id uuid PRIMARY KEY ,
 revision integer NOT NULL DEFAULT 1, enabled boolean NOT NULL DEFAULT false, alerts_enabled boolean NOT NULL DEFAULT false,
 monthly_limit_micros bigint NOT NULL DEFAULT 50000000 CHECK(monthly_limit_micros BETWEEN 0 AND 10000000000),
 minimum_score integer NOT NULL DEFAULT 70 CHECK(minimum_score BETWEEN 0 AND 100),
 interval_minutes integer NOT NULL DEFAULT 30 CHECK(interval_minutes BETWEEN 30 AND 1440),
 recipient_user_id uuid REFERENCES team_members(id) ON DELETE SET NULL, recipient_phone text NOT NULL DEFAULT '',
 focus text NOT NULL DEFAULT 'Discover local removal, cleanout, demolition/debris and referral opportunities. Unknown scope or location warrants a question, not invented promises.',
 daily_alert_limit integer CHECK(daily_alert_limit IS NULL OR daily_alert_limit BETWEEN 1 AND 1000),
 next_run_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE intelligence_sources (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL ,
 notes text NOT NULL DEFAULT '', research jsonb NOT NULL DEFAULT '{}', url text NOT NULL, name text NOT NULL, enabled boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(workspace_id,url), UNIQUE(workspace_id,id)
);
CREATE TABLE intelligence_spend (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL ,
 month date NOT NULL, kind text NOT NULL CHECK(kind IN ('collection','ai','sms')),
 actual_micros bigint CHECK(actual_micros>=0), reserved_micros bigint NOT NULL CHECK(reserved_micros>=0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX intelligence_spend_month ON intelligence_spend(workspace_id,month);
CREATE TABLE intelligence_runs (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL ,
 spend_id uuid NOT NULL REFERENCES intelligence_spend(id), source_snapshot jsonb NOT NULL,
 status text NOT NULL DEFAULT 'starting' CHECK(status IN ('starting','running','importing','completed','failed','unknown')),
 provider_id text UNIQUE, dataset_id text, item_offset integer NOT NULL DEFAULT 0,
 lookback_hours integer NOT NULL DEFAULT 48, new_posts integer DEFAULT 0, duplicate_posts integer DEFAULT 0, imported integer NOT NULL DEFAULT 0, error_code text, lease_token uuid, lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX intelligence_one_active_run ON intelligence_runs(workspace_id) WHERE status IN ('starting','running','importing','unknown');
CREATE TABLE intelligence_opportunities (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL ,
 source_id uuid NOT NULL, source_key text NOT NULL, post_url text NOT NULL, original_text text NOT NULL,
 author_name text NOT NULL DEFAULT '', author_id text NOT NULL DEFAULT '', comments jsonb NOT NULL DEFAULT '[]',
 posted_at timestamptz, time_verified boolean NOT NULL DEFAULT false,
 qualification_status text NOT NULL DEFAULT 'pending' CHECK(qualification_status IN ('pending','working','completed','failed')),
 qualification jsonb, score integer CHECK(score BETWEEN 0 AND 100), error_code text,
 status text NOT NULL DEFAULT 'new' CHECK(status IN ('new','reviewed','contacted','replied','dismissed','converted')),
 draft text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '', revision integer NOT NULL DEFAULT 1,
 lead_id uuid REFERENCES contacts(id) ON DELETE CASCADE, sales_opportunity_id uuid REFERENCES sales_opportunities(id) ON DELETE SET NULL, lease_token uuid, lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,source_key), FOREIGN KEY(workspace_id,source_id) REFERENCES intelligence_sources(workspace_id,id), UNIQUE(workspace_id,id)
);
CREATE INDEX intelligence_queue ON intelligence_opportunities(workspace_id,status,score DESC);
CREATE INDEX intelligence_pending ON intelligence_opportunities(created_at) WHERE qualification_status='pending';
CREATE TABLE intelligence_alerts (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL ,
 opportunity_id uuid NOT NULL UNIQUE, recipient_user_id uuid NOT NULL REFERENCES team_members(id) ON DELETE CASCADE, recipient_phone text NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','accepted','delivered','failed','unknown','cancelled')),
 spend_id uuid UNIQUE REFERENCES intelligence_spend(id), cost_checked_at timestamptz, cost_error_code text, body text NOT NULL, provider_sid text UNIQUE, account_sid text, sender_phone text, error_code text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,opportunity_id) REFERENCES intelligence_opportunities(workspace_id,id) ON DELETE CASCADE
);

CREATE TABLE intelligence_reviews (id uuid PRIMARY KEY, opportunity_id uuid NOT NULL REFERENCES intelligence_opportunities(id) ON DELETE CASCADE, actor_id text NOT NULL, state jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION erase_intelligence_for_deleted_contact() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.deleted_at IS NOT NULL THEN DELETE FROM intelligence_opportunities WHERE lead_id=NEW.id; END IF; RETURN NEW; END; $$;
CREATE TRIGGER intelligence_deleted_contact AFTER UPDATE OF deleted_at ON contacts FOR EACH ROW EXECUTE FUNCTION erase_intelligence_for_deleted_contact();
