-- Recover recent callers who have a real inbound call but no conversation at all.
-- Only unclassified ordinary inbound contacts qualify. No messages are sent or queued.
WITH candidates AS (
  SELECT DISTINCT ON (c.id) c.id AS contact_id, r.id AS call_record_id,
    r.call_sid, r.from_number, r.to_number, r.call_duration_sec, r.created_at
  FROM contacts c JOIN call_records r ON r.contact_id=c.id
  WHERE c.source='inbound_call' AND c.deleted_at IS NULL AND c.do_not_contact=false
    AND c.partner_account_id IS NULL AND c.partner_status='none'
    AND r.direction='inbound' AND r.call_status='completed' AND r.call_duration_sec>0
    AND r.created_at >= now() - interval '30 days'
    AND NOT EXISTS(SELECT 1 FROM conversation_threads t WHERE t.contact_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM contact_contexts x WHERE x.contact_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM crm_tasks x WHERE x.contact_id=c.id AND x.partner_account_id IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM partner_accounts x WHERE x.portal_contact_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM leads x WHERE x.contact_id=c.id AND coalesce(x.source,'') ILIKE 'outbound%')
    AND NOT EXISTS(SELECT 1 FROM conversation_messages m WHERE m.provider_message_id=r.call_sid)
  ORDER BY c.id,r.created_at DESC,r.id DESC
), contexts AS (
  INSERT INTO contact_contexts(contact_id,kind)
  SELECT contact_id,'residential' FROM candidates ON CONFLICT DO NOTHING
  RETURNING id,contact_id
), threads AS (
  INSERT INTO conversation_threads(contact_id,channel,inbox_segment,subject,last_message_preview,last_message_at,created_at,updated_at)
  SELECT c.contact_id,'call','residential','Incoming call','Incoming call',c.created_at,c.created_at,c.created_at
  FROM candidates c JOIN contexts x ON x.contact_id=c.contact_id
  RETURNING id,contact_id
), messages AS (
  INSERT INTO conversation_messages(thread_id,direction,channel,body,subject,provider,provider_message_id,from_address,to_address,delivery_status,received_at,created_at,metadata)
  SELECT t.id,'inbound','call','Incoming call','Incoming call','twilio',c.call_sid,c.from_number,c.to_number,'delivered',c.created_at,c.created_at,
    jsonb_build_object('callStatus','completed','callDuration',c.call_duration_sec,'callRecordId',c.call_record_id,'recovery','hidden_inbound_call')
  FROM candidates c JOIN threads t ON t.contact_id=c.contact_id
  RETURNING id,thread_id
)
INSERT INTO staff_daily_cleanup_log(change_kind,record_id,before_value,after_value)
SELECT 'answered_call_context',id,null::jsonb,jsonb_build_object('contactId',contact_id,'kind','residential') FROM contexts
UNION ALL SELECT 'answered_call_thread',id,null,jsonb_build_object('contactId',contact_id) FROM threads
UNION ALL SELECT 'answered_call_message',id,null,jsonb_build_object('threadId',thread_id) FROM messages;
