"use client";
import * as React from "react";
import {
  insertInboxComposerDraft,
  type InboxDraftInsertion,
} from "../inbox-composer-drafts";
import { teamButtonClass } from "./team-ui";

export function CompanyPreparedDraft({
  draft,
}: {
  draft: InboxDraftInsertion;
}) {
  const [notice, setNotice] = React.useState("");
  return (
    <details className="rounded-xl border border-[color:var(--team-border)] p-3 text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium">
        Prepared Outbound draft
      </summary>
      {draft.subject ? (
        <p className="mt-2 font-medium">{draft.subject}</p>
      ) : null}
      <p className="my-3 whitespace-pre-wrap break-words">{draft.body}</p>
      <button
        className={teamButtonClass("secondary", "sm")}
        onClick={() =>
          setNotice(
            insertInboxComposerDraft(draft)
              ? "Added to your reply for review."
              : "Open this conversation again to use the draft.",
          )
        }
      >
        Use draft
      </button>
      {notice ? (
        <p role="status" className="mt-2 text-xs">
          {notice}
        </p>
      ) : null}
    </details>
  );
}
