"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** Keep the last readable page during recoverable history failures, never across recipients or denied access. */
export function InboxHistoryContent({
  scopeKey,
  failed,
  retain,
  children,
}: {
  scopeKey: string;
  failed: boolean;
  retain: boolean;
  children: ReactNode;
}) {
  const previous = useRef<{ scope: string; content: ReactNode } | null>(null);
  useEffect(() => {
    if (!failed) previous.current = { scope: scopeKey, content: children };
    else if (!retain) previous.current = null;
  }, [scopeKey, failed, retain, children]);
  return (
    <>
      {failed ? (
        retain && previous.current?.scope === scopeKey ? (
          <div aria-label="Previously loaded messages">
            <p className="mb-3 text-xs">
              Previously loaded messages are shown below.
            </p>
            {previous.current.content}
          </div>
        ) : null
      ) : (
        children
      )}
    </>
  );
}
