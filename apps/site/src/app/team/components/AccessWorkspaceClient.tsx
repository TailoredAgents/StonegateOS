"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { useTeamDirtyForms } from "./TeamUnsavedChanges";
import { AccessFormsClient } from "./AccessFormsClient";
import { teamButtonClass } from "./team-ui";

const VIEWS = ["members", "roles", "routing", "sessions"] as const;
type View = (typeof VIEWS)[number];
const LABELS: Record<View, string> = {
  members: "Members",
  roles: "Roles",
  routing: "Routing",
  sessions: "Sessions",
};
const AccessContext = createContext<{
  active: View;
  setViewDirty: (view: View, dirty: boolean) => void;
}>({ active: "members", setViewDirty: () => {} });

export function AccessWorkspace({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<View>("members");
  const [dirty, setDirty] = useState<Partial<Record<View, boolean>>>({});
  const setViewDirty = React.useCallback((view: View, value: boolean) => {
    setDirty((old) => (old[view] === value ? old : { ...old, [view]: value }));
  }, []);
  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash.slice(1);
      setActive(VIEWS.includes(hash as View) ? (hash as View) : "members");
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  function choose(view: View) {
    setActive(view);
    // Keep the established form redirect fragments without scrolling away
    // from the tabs or unmounting forms containing unfinished edits.
    window.history.pushState(null, "", `#${view}`);
  }

  return (
    <AccessContext.Provider
      value={{
        active,
        setViewDirty,
      }}
    >
      <div
        role="tablist"
        aria-label="Access views"
        className="flex flex-wrap gap-2 rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] p-2"
      >
        {VIEWS.map((view, index) => (
          <button
            key={view}
            id={`access-tab-${view}`}
            type="button"
            role="tab"
            aria-selected={active === view}
            aria-controls={view}
            tabIndex={active === view ? 0 : -1}
            className={teamButtonClass(
              active === view ? "primary" : "secondary",
              "sm",
            )}
            onClick={() => choose(view)}
            onKeyDown={(event) => {
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % VIEWS.length
                  : event.key === "ArrowLeft"
                    ? (index + VIEWS.length - 1) % VIEWS.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? VIEWS.length - 1
                        : null;
              if (next === null) return;
              event.preventDefault();
              const target = VIEWS[next]!;
              choose(target);
              document.getElementById(`access-tab-${target}`)?.focus();
            }}
          >
            {LABELS[view]}
            {dirty[view] ? (
              <span className="ml-2 text-xs">(unsaved)</span>
            ) : null}
          </button>
        ))}
      </div>
      <AccessFormsClient>{children}</AccessFormsClient>
    </AccessContext.Provider>
  );
}

export function AccessPanel({
  id,
  children,
  className,
}: {
  id: View;
  children: React.ReactNode;
  className?: string;
}) {
  const { active, setViewDirty } = useContext(AccessContext);
  const ref = React.useRef<HTMLDivElement>(null);
  const { dirty } = useTeamDirtyForms(ref);
  useEffect(() => setViewDirty(id, dirty), [dirty, id, setViewDirty]);
  return (
    <div
      id={id}
      ref={ref}
      role="tabpanel"
      aria-labelledby={`access-tab-${id}`}
      hidden={active !== id}
      className={className}
    >
      {children}
    </div>
  );
}
