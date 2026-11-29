-- Shared owner handoffs. CRM tasks remain authoritative for assignment/due dates.
CREATE TABLE batchdialer_integration (
  id text PRIMARY KEY DEFAULT 'stonegate' CHECK (id = 'stonegate'),
  config jsonb NOT NULL DEFAULT '{}', version integer NOT NULL DEFAULT 1,
  verified_at timestamptz, cursor jsonb NOT NULL DEFAULT '{}',
  lease_token uuid, lease_until timestamptz, next_poll_at timestamptz,
  last_scan_at timestamptz, last_processed_at timestamptz, last_error text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO batchdialer_integration (id) VALUES ('stonegate');
CREATE TABLE batchdialer_events (
  id text PRIMARY KEY, contact_source_id text NOT NULL, campaign_id text NOT NULL,
  payload jsonb NOT NULL, payload_hash text NOT NULL, source_hash text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processed','review','ignored')),
  error text, handoff_id uuid, first_seen_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
);
CREATE INDEX batchdialer_events_work_idx ON batchdialer_events (state,updated_at);
CREATE TABLE batchdialer_contact_links (
  source_id text PRIMARY KEY, contact_id uuid NOT NULL REFERENCES contacts(id),
  company_id uuid NOT NULL REFERENCES partner_accounts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE outbound_call_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), task_id uuid NOT NULL UNIQUE REFERENCES crm_tasks(id),
  company_id uuid NOT NULL REFERENCES partner_accounts(id), contact_id uuid NOT NULL REFERENCES contacts(id),
  phone_e164 text NOT NULL, source_id text, campaign_id text, campaign_name text, va_name text,
  reason text NOT NULL, kind text NOT NULL DEFAULT 'handoff' CHECK (kind IN ('handoff','callback','retry')),
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','review','closed')),
  review_reason text, unanswered_attempts integer NOT NULL DEFAULT 0 CHECK (unanswered_attempts BETWEEN 0 AND 3),
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX outbound_call_handoffs_active_key ON outbound_call_handoffs(company_id,contact_id) WHERE state IN ('open','review');
CREATE INDEX outbound_call_handoffs_source_idx ON outbound_call_handoffs(source_id);
CREATE TABLE outbound_phone_restrictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), phone_e164 text NOT NULL,
  contact_id uuid REFERENCES contacts(id), reason text NOT NULL CHECK (reason IN ('dnc','wrong_number')),
  source text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reason <> 'wrong_number' OR contact_id IS NOT NULL)
);
CREATE UNIQUE INDEX outbound_phone_restrictions_key ON outbound_phone_restrictions(phone_e164,coalesce(contact_id::text,''),reason);
CREATE TABLE outbound_call_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid NOT NULL REFERENCES team_members(id),
  mode text NOT NULL CHECK (mode IN ('phone','browser')),
  state text NOT NULL DEFAULT 'connecting' CHECK (state IN ('connecting','ready','calling','wrapup','paused','ended','attention')),
  version integer NOT NULL DEFAULT 1, agent_request_key uuid NOT NULL DEFAULT gen_random_uuid(),
  agent_call_sid text, agent_dispatched_at timestamptz, agent_joined_at timestamptz,
  current_handoff_id uuid REFERENCES outbound_call_handoffs(id), current_operation_id uuid,
  skipped_ids jsonb NOT NULL DEFAULT '[]', draft_notes text NOT NULL DEFAULT '', draft_version integer NOT NULL DEFAULT 1,
  last_error text, last_activity_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz
);
CREATE UNIQUE INDEX outbound_call_sessions_member_key ON outbound_call_sessions(member_id) WHERE state <> 'ended';
CREATE UNIQUE INDEX outbound_call_sessions_agent_key ON outbound_call_sessions(agent_request_key);
ALTER TABLE team_call_operations ADD COLUMN calling_session_id uuid REFERENCES outbound_call_sessions(id),
  ADD COLUMN calling_company_id uuid REFERENCES partner_accounts(id), ADD COLUMN customer_phone_e164 text;
CREATE INDEX team_call_operations_calling_session_idx ON team_call_operations(calling_session_id);
CREATE TABLE outbound_call_outcomes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), operation_id uuid NOT NULL UNIQUE REFERENCES team_call_operations(id),
  handoff_id uuid NOT NULL REFERENCES outbound_call_handoffs(id), task_id uuid NOT NULL REFERENCES crm_tasks(id),
  member_id uuid NOT NULL REFERENCES team_members(id), disposition text NOT NULL,
  notes text NOT NULL DEFAULT '', next_step text, next_task_id uuid REFERENCES crm_tasks(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE call_records ADD COLUMN calling_company_id uuid REFERENCES partner_accounts(id),
  ADD COLUMN calling_operation_id uuid REFERENCES team_call_operations(id);
-- An active/uncertain session also guards a number shared by different CRM contacts.
CREATE UNIQUE INDEX outbound_active_phone_call_key ON team_call_operations(customer_phone_e164)
  WHERE customer_phone_e164 IS NOT NULL AND guard_released_at IS NULL;

CREATE TABLE batchdialer_previews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), member_id uuid NOT NULL REFERENCES team_members(id),
  config_version integer NOT NULL, samples jsonb NOT NULL, kind text NOT NULL CHECK(kind IN ('mapping','backfill')),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes', applied_at timestamptz
);

ALTER TABLE outbound_call_sessions ADD CONSTRAINT outbound_call_sessions_operation_fk
  FOREIGN KEY (current_operation_id) REFERENCES team_call_operations(id);
ALTER TABLE batchdialer_events ADD CONSTRAINT batchdialer_events_handoff_fk
  FOREIGN KEY (handoff_id) REFERENCES outbound_call_handoffs(id);
ALTER TABLE team_call_operations ADD CONSTRAINT team_call_operation_calling_context
  CHECK (calling_session_id IS NULL OR (calling_company_id IS NOT NULL AND customer_phone_e164 IS NOT NULL));
CREATE FUNCTION protect_outbound_call_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.calling_session_id IS DISTINCT FROM OLD.calling_session_id
    OR NEW.calling_company_id IS DISTINCT FROM OLD.calling_company_id
    OR NEW.customer_phone_e164 IS DISTINCT FROM OLD.customer_phone_e164 THEN
    RAISE EXCEPTION 'outbound_call_identity_immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_outbound_call_identity BEFORE UPDATE ON team_call_operations
  FOR EACH ROW EXECUTE FUNCTION protect_outbound_call_identity();
