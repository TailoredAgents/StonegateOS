-- Run scripts/commercial-context-report.mts before applying this additive migration.
ALTER TABLE partner_accounts
  ADD COLUMN relationship_active boolean NOT NULL DEFAULT false,
  ADD COLUMN directory_archived_at timestamptz,
  ADD COLUMN company_revision integer NOT NULL DEFAULT 1;
CREATE INDEX partner_accounts_directory_activity_idx ON partner_accounts(directory_archived_at,last_touch_at DESC,created_at DESC,id);
UPDATE partner_accounts SET relationship_active = true
WHERE portal_access_enabled OR status IN ('trial_partner','active_partner','portal_partner','managed_partner');

CREATE TABLE contact_contexts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  kind text NOT NULL,
  partner_account_id uuid REFERENCES partner_accounts(id) ON DELETE RESTRICT,
  is_primary boolean NOT NULL DEFAULT false,
  is_general_contact boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contact_contexts_binding_check CHECK (
    (kind = 'residential' AND partner_account_id IS NULL) OR
    (kind = 'partners' AND partner_account_id IS NOT NULL))
);
CREATE UNIQUE INDEX contact_contexts_company_contact_key ON contact_contexts(contact_id, partner_account_id) WHERE partner_account_id IS NOT NULL;
CREATE UNIQUE INDEX contact_contexts_residential_key ON contact_contexts(contact_id) WHERE kind = 'residential';
CREATE UNIQUE INDEX contact_contexts_primary_company_key ON contact_contexts(partner_account_id) WHERE is_primary;
CREATE INDEX contact_contexts_account_idx ON contact_contexts(partner_account_id);
INSERT INTO contact_contexts(contact_id,kind,partner_account_id)
SELECT id,'partners',partner_account_id FROM contacts WHERE partner_account_id IS NOT NULL;
INSERT INTO contact_contexts(contact_id,kind,partner_account_id)
SELECT contact_id,'partners',partner_account_id FROM crm_tasks WHERE contact_id IS NOT NULL AND partner_account_id IS NOT NULL
UNION SELECT portal_contact_id,'partners',id FROM partner_accounts WHERE portal_contact_id IS NOT NULL
ON CONFLICT DO NOTHING;
INSERT INTO contact_contexts(contact_id,kind)
SELECT c.id,'residential' FROM contacts c
WHERE (c.partner_account_id IS NULL AND c.partner_status = 'none' AND (c.source='manual' OR EXISTS(SELECT 1 FROM leads l WHERE l.contact_id=c.id AND coalesce(l.source,'') NOT ILIKE 'outbound:%'))) 
OR EXISTS (SELECT 1 FROM leads l WHERE l.contact_id=c.id AND l.source IN ('web','instant_quote','brush_quote','demo_quote','facebook_lead'))
OR EXISTS (SELECT 1 FROM appointments ap WHERE ap.contact_id=c.id AND ap.partner_account_id IS NULL AND NOT EXISTS(SELECT 1 FROM partner_bookings pb WHERE pb.appointment_id=ap.id) AND NOT EXISTS(SELECT 1 FROM partner_booking_visits v WHERE v.appointment_id=ap.id))
OR EXISTS (SELECT 1 FROM quotes q JOIN quote_versions v ON v.quote_id=q.id WHERE q.contact_id=c.id AND v.audience='residential')
ON CONFLICT DO NOTHING;

WITH ranked AS (
  SELECT cc.id,row_number() OVER(PARTITION BY cc.partner_account_id ORDER BY (cc.contact_id=a.portal_contact_id) DESC NULLS LAST,cc.created_at,cc.id) position
  FROM contact_contexts cc JOIN partner_accounts a ON a.id=cc.partner_account_id
) UPDATE contact_contexts cc SET is_primary=true FROM ranked r WHERE r.id=cc.id AND r.position=1;

CREATE TABLE company_follow_ups (
  member_id uuid NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES partner_accounts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(member_id,account_id)
);
CREATE TABLE company_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES partner_accounts(id) ON DELETE RESTRICT,
  author_id uuid REFERENCES team_members(id) ON DELETE SET NULL,
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX company_notes_account_idx ON company_notes(account_id,created_at);
ALTER TABLE conversation_threads
  ADD COLUMN inbox_segment text NOT NULL DEFAULT 'unassigned',
  ADD COLUMN conversation_kind text NOT NULL DEFAULT 'contact';
UPDATE conversation_threads SET inbox_segment='partners',
  conversation_kind=CASE WHEN staff_scope='partner_billing' THEN 'billing' WHEN partner_booking_id IS NOT NULL THEN 'portal_job' ELSE 'contact' END
WHERE partner_account_id IS NOT NULL;
-- Only single-context histories can be classified without staff review.
UPDATE conversation_threads t SET inbox_segment='residential'
WHERE t.partner_account_id IS NULL AND EXISTS (
  SELECT 1 FROM contact_contexts c WHERE c.contact_id=t.contact_id AND c.kind='residential'
) AND NOT EXISTS (SELECT 1 FROM contact_contexts c WHERE c.contact_id=t.contact_id AND c.kind='partners');
UPDATE conversation_threads t SET inbox_segment='partners', partner_account_id=c.partner_account_id
FROM contact_contexts c WHERE t.inbox_segment='unassigned' AND c.contact_id=t.contact_id AND c.kind='partners'
AND (SELECT count(*) FROM contact_contexts x WHERE x.contact_id=t.contact_id)=1;
ALTER TABLE conversation_threads ADD CONSTRAINT conversation_threads_context_check CHECK (
  (inbox_segment='partners' AND partner_account_id IS NOT NULL) OR
  (inbox_segment IN ('residential','unassigned') AND partner_account_id IS NULL));
ALTER TABLE conversation_threads ADD CONSTRAINT conversation_threads_kind_check CHECK (conversation_kind IN ('contact','portal_job','billing'));
CREATE INDEX conversation_threads_segment_activity_idx ON conversation_threads(inbox_segment,staff_scope,last_message_at DESC,id);
CREATE INDEX conversation_threads_contact_context_idx ON conversation_threads(contact_id,inbox_segment,partner_account_id,channel);

-- Compatibility writers must preserve context; they never move old history.
CREATE FUNCTION sync_contact_company_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.partner_account_id IS NOT NULL THEN
    INSERT INTO contact_contexts(contact_id,kind,partner_account_id) VALUES(NEW.id,'partners',NEW.partner_account_id) ON CONFLICT DO NOTHING;
  END IF;
  IF TG_OP='INSERT' AND NEW.partner_account_id IS NULL AND NEW.source='manual' THEN
    INSERT INTO contact_contexts(contact_id,kind) VALUES(NEW.id,'residential') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER contacts_company_context AFTER INSERT OR UPDATE OF partner_account_id ON contacts FOR EACH ROW EXECUTE FUNCTION sync_contact_company_context();

CREATE FUNCTION establish_residential_lead_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(NEW.source,'') NOT ILIKE 'outbound:%'
    AND (NEW.source IN ('website','quote','web','public_quote','instant_quote','brush_quote','demo_quote','facebook_lead') OR NOT EXISTS(SELECT 1 FROM contact_contexts WHERE contact_id=NEW.contact_id AND kind='partners')) THEN
    INSERT INTO contact_contexts(contact_id,kind) VALUES(NEW.contact_id,'residential') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER leads_residential_context AFTER INSERT ON leads FOR EACH ROW EXECUTE FUNCTION establish_residential_lead_context();

CREATE FUNCTION bind_inbox_context() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE context_count integer; context_kind text; context_account uuid;
BEGIN
  IF NEW.partner_account_id IS NOT NULL THEN
    NEW.inbox_segment := 'partners';
    NEW.conversation_kind := CASE WHEN NEW.staff_scope='partner_billing' THEN 'billing' WHEN NEW.partner_booking_id IS NOT NULL THEN 'portal_job' ELSE 'contact' END;
  ELSIF TG_OP='INSERT' AND NEW.inbox_segment='unassigned' THEN
    SELECT count(*) INTO context_count FROM contact_contexts WHERE contact_id=NEW.contact_id;
    IF context_count=1 THEN
      SELECT kind,partner_account_id INTO context_kind,context_account FROM contact_contexts WHERE contact_id=NEW.contact_id;
      NEW.inbox_segment:=context_kind; NEW.partner_account_id:=context_account;
    END IF;
  END IF;
  IF NEW.inbox_segment <> 'residential' AND NEW.conversation_kind='contact' THEN
    NEW.lead_id:=NULL; NEW.property_id:=NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER conversation_threads_context BEFORE INSERT OR UPDATE OF partner_account_id,inbox_segment,partner_booking_id,staff_scope ON conversation_threads FOR EACH ROW EXECUTE FUNCTION bind_inbox_context();

CREATE FUNCTION preserve_company_relationship() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.portal_access_enabled OR NEW.status IN ('trial_partner','active_partner','portal_partner','managed_partner') THEN NEW.relationship_active:=true; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_accounts_relationship BEFORE INSERT OR UPDATE OF status,portal_access_enabled ON partner_accounts FOR EACH ROW EXECUTE FUNCTION preserve_company_relationship();

CREATE FUNCTION update_company_message_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE company_id uuid;
BEGIN
  SELECT partner_account_id INTO company_id FROM conversation_threads WHERE id=NEW.thread_id;
  IF company_id IS NOT NULL THEN
    UPDATE partner_accounts SET last_touch_at=greatest(last_touch_at,coalesce(NEW.received_at,NEW.sent_at,NEW.created_at)) WHERE id=company_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER conversation_messages_company_activity AFTER INSERT ON conversation_messages FOR EACH ROW EXECUTE FUNCTION update_company_message_activity();

CREATE FUNCTION residential_quote_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.audience='residential' THEN
    INSERT INTO contact_contexts(contact_id,kind) SELECT contact_id,'residential' FROM quotes WHERE id=NEW.quote_id AND contact_id IS NOT NULL ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quote_versions_residential_context AFTER INSERT ON quote_versions FOR EACH ROW EXECUTE FUNCTION residential_quote_context();

CREATE FUNCTION revise_company_external_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_revision=OLD.company_revision AND (
    NEW.name IS DISTINCT FROM OLD.name OR NEW.owner_member_id IS DISTINCT FROM OLD.owner_member_id OR
    NEW.status IS DISTINCT FROM OLD.status OR NEW.portal_access_enabled IS DISTINCT FROM OLD.portal_access_enabled OR
    NEW.portal_setup_status IS DISTINCT FROM OLD.portal_setup_status OR NEW.portal_lifecycle_status IS DISTINCT FROM OLD.portal_lifecycle_status
  ) THEN NEW.company_revision:=OLD.company_revision+1; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER partner_accounts_company_revision BEFORE UPDATE ON partner_accounts FOR EACH ROW EXECUTE FUNCTION revise_company_external_edit();

-- Outbound task bindings are explicit company evidence too; never move history.
CREATE FUNCTION bind_commercial_task_contact() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.contact_id IS NOT NULL AND NEW.partner_account_id IS NOT NULL THEN
    INSERT INTO contact_contexts(contact_id,kind,partner_account_id) VALUES(NEW.contact_id,'partners',NEW.partner_account_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER crm_tasks_commercial_context AFTER INSERT OR UPDATE OF partner_account_id,contact_id ON crm_tasks FOR EACH ROW EXECUTE FUNCTION bind_commercial_task_contact();

UPDATE partner_accounts a SET last_touch_at=greatest(a.last_touch_at,x.last_activity)
FROM (SELECT t.partner_account_id,max(coalesce(m.received_at,m.sent_at,m.created_at)) last_activity FROM conversation_threads t JOIN conversation_messages m ON m.thread_id=t.id WHERE t.inbox_segment='partners' GROUP BY t.partner_account_id) x
WHERE a.id=x.partner_account_id;
