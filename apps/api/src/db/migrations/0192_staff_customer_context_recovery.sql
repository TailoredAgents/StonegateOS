-- Reversible, conservative recovery: no company links, portal jobs, billing,
-- outreach contacts, or mixed contexts can qualify. Message content is untouched.
CREATE TABLE IF NOT EXISTS staff_daily_cleanup_log (
  change_kind text NOT NULL,
  record_id uuid NOT NULL,
  before_value jsonb,
  after_value jsonb NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (change_kind,record_id)
);
--> statement-breakpoint
WITH candidates AS (
  SELECT DISTINCT c.id FROM contacts c
  JOIN conversation_threads t ON t.contact_id=c.id
  WHERE t.inbox_segment='unassigned' AND t.staff_scope='general' AND t.conversation_kind='contact'
    AND t.partner_account_id IS NULL AND t.partner_booking_id IS NULL
    AND c.partner_account_id IS NULL AND c.partner_status='none'
    AND coalesce(c.source,'') NOT ILIKE 'outbound%'
    AND NOT EXISTS(SELECT 1 FROM contact_contexts x WHERE x.contact_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM crm_tasks x WHERE x.contact_id=c.id AND x.partner_account_id IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM partner_accounts x WHERE x.portal_contact_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM conversation_threads x WHERE x.contact_id=c.id AND (x.partner_account_id IS NOT NULL OR x.staff_scope<>'general' OR x.conversation_kind<>'contact'))
    AND NOT EXISTS(SELECT 1 FROM leads x WHERE x.contact_id=c.id AND coalesce(x.source,'') ILIKE 'outbound%')
), inserted AS (
  INSERT INTO contact_contexts(contact_id,kind)
  SELECT id,'residential' FROM candidates ON CONFLICT DO NOTHING RETURNING id,contact_id
)
INSERT INTO staff_daily_cleanup_log(change_kind,record_id,before_value,after_value)
SELECT 'ordinary_context',id,null,jsonb_build_object('contactId',contact_id,'kind','residential') FROM inserted;
--> statement-breakpoint
INSERT INTO staff_daily_cleanup_log(change_kind,record_id,before_value,after_value)
SELECT 'thread_context',t.id,jsonb_build_object('inboxSegment',t.inbox_segment),jsonb_build_object('inboxSegment','residential')
FROM conversation_threads t JOIN contacts c ON c.id=t.contact_id
WHERE t.inbox_segment='unassigned' AND t.staff_scope='general' AND t.conversation_kind='contact'
  AND t.partner_account_id IS NULL AND t.partner_booking_id IS NULL
  AND c.partner_account_id IS NULL AND c.partner_status='none'
  AND coalesce(c.source,'') NOT ILIKE 'outbound%'
  AND EXISTS(SELECT 1 FROM contact_contexts x WHERE x.contact_id=c.id AND x.kind='residential')
  AND NOT EXISTS(SELECT 1 FROM contact_contexts x WHERE x.contact_id=c.id AND x.kind='partners')
  AND NOT EXISTS(SELECT 1 FROM crm_tasks x WHERE x.contact_id=c.id AND x.partner_account_id IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM partner_accounts x WHERE x.portal_contact_id=c.id)
  AND NOT EXISTS(SELECT 1 FROM conversation_threads x WHERE x.contact_id=c.id AND (x.partner_account_id IS NOT NULL OR x.staff_scope<>'general' OR x.conversation_kind<>'contact'))
  AND NOT EXISTS(SELECT 1 FROM leads x WHERE x.contact_id=c.id AND coalesce(x.source,'') ILIKE 'outbound%')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE conversation_threads t SET inbox_segment='residential'
FROM staff_daily_cleanup_log l WHERE l.change_kind='thread_context' AND l.record_id=t.id AND t.inbox_segment='unassigned' AND t.partner_account_id IS NULL;
--> statement-breakpoint
-- Only confirmed contact opt-outs with an exact final SMS opt-out command.
-- Other spam/test/duplicate/ambiguous histories remain for owner review.
INSERT INTO staff_daily_cleanup_log(change_kind,record_id,before_value,after_value)
SELECT 'confirmed_opt_out',t.id,jsonb_build_object('status',t.status,'closedReason',t.closed_reason,'closedAt',t.closed_at,'staffFollowUpAt',t.staff_follow_up_at),jsonb_build_object('status','closed','closedReason','do_not_contact')
FROM conversation_threads t JOIN contacts c ON c.id=t.contact_id
WHERE c.do_not_contact=true AND t.status<>'closed' AND t.staff_scope='general' AND t.conversation_kind='contact' AND t.channel='sms'
  AND (SELECT lower(trim(m.body)) FROM conversation_messages m WHERE m.thread_id=t.id AND m.direction='inbound' ORDER BY m.created_at DESC,m.id DESC LIMIT 1) IN ('stop','unsubscribe','stopall','cancel','end','quit')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE conversation_threads t SET status='closed',closed_reason='do_not_contact',closed_at=l.applied_at,staff_follow_up_at=null
FROM staff_daily_cleanup_log l WHERE l.change_kind='confirmed_opt_out' AND l.record_id=t.id AND t.status::text=l.before_value->>'status';
