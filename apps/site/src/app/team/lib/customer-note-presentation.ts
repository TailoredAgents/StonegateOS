/** Presentation only. Original notes remain in the record and audit history. */
export function customerNoteText(body: string): string {
  return body
    .split("\n")
    .filter(
      (line) =>
        !/^\s*(?:\[(?:import|automation|outbound-import)[^\]]*\]|(?:Automation|Workflow|Outbox|Thread|Contact|Partner account|Import batch) (?:ID|id):\s*[0-9a-f-]{20,})\s*$/iu.test(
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
