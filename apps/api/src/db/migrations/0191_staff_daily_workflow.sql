ALTER TABLE conversation_threads ADD COLUMN IF NOT EXISTS staff_follow_up_at timestamptz;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS conversation_threads_staff_follow_up_idx ON conversation_threads (staff_follow_up_at) WHERE staff_follow_up_at IS NOT NULL AND staff_scope = 'general';
