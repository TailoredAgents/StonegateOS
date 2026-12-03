import { z } from "zod";

export const InboxCallSchema = z.object({
  id: z.string().uuid(),
  createdAt: z.string(),
  direction: z.string(),
  durationSec: z.number().nullable(),
  summary: z.string().nullable(),
  transcript: z.string().nullable(),
  noteTaskId: z.string().uuid().nullable(),
});

export const InboxCallHistorySchema = z.object({
  threadId: z.string().uuid(),
  calls: z.array(InboxCallSchema),
  nextCursor: z.string().nullable(),
});

export type InboxCall = z.infer<typeof InboxCallSchema>;
export type InboxCallHistory = z.infer<typeof InboxCallHistorySchema>;
