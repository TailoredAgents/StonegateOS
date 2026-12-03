/** Presentation only. Original notes remain in the record and audit history. */
export function isImportedNote(body: string): boolean {
  return (
    /^\s*\[(?:import|outbound-import)(?=[\]:\s_-])[^\]]*\]/imu.test(body) ||
    /(?:^|\n|\|)\s*(?:Import batch|Migration ID|Outreach[_ -]ID|Contact[_ -]ID):/iu.test(
      body,
    ) ||
    (/(?:^|\n|\|)\s*Source list:/iu.test(body) &&
      /(?:^|\n|\|)\s*Company ID:/iu.test(body))
  );
}

export function customerNoteText(body: string): string {
  const automaticTag =
    /^\s*\[auto\]\s+(?:contactId|leadId)=[0-9a-f-]{36}\s*$/iu;
  const lines = body.split("\n");
  const automatic = lines.some((line) => automaticTag.test(line));
  return lines
    .filter(
      (line) =>
        !(
          automatic &&
          (automaticTag.test(line) ||
            /^\s*kind=(?:speed_to_lead|follow_up)\s*$/u.test(line) ||
            /^\s*step=(?:relative_\d+|reactivation_day_\d+|fixed_[a-z0-9_]+)\s*$/u.test(
              line,
            ) ||
            /^\s*stepMinutes=\d+\s*$/u.test(line))
        ) &&
        !/^\s*(?:\[(?:import|automation|outbound-import)(?=[\]:\s_-])[^\]]*\]|(?:Automation|Workflow|Outbox|Thread|Contact|Partner account|Import batch) (?:ID|id):\s*[0-9a-f-]{20,})\s*$/iu.test(
          line,
        ),
    )
    .join("\n")
    .trim();
}

export function customerNotes<T extends { body: string }>(notes: T[]): T[] {
  const seen = new Set<string>();
  return notes.flatMap((note) => {
    const body = customerNoteText(note.body);
    if (!body || seen.has(body)) return [];
    seen.add(body);
    return [{ ...note, body }];
  });
}
