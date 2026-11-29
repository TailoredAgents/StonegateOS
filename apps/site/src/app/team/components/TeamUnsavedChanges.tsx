"use client";

import React from "react";
import { createPortal } from "react-dom";
import { teamButtonClass } from "./team-ui";

// Values stay in memory only. Version/security tokens and UI-only controls do
// not make a form dirty. Repeated checkbox names retain all selected values.
const ignored = new Set([
  "expectedVersion",
  "expectedUpdatedAt",
  "idempotencyKey",
]);
function values(form: HTMLFormElement): string {
  const entries: Array<[string, string]> = [];
  new FormData(form).forEach((value, key) => {
    if (!ignored.has(key) && !key.startsWith("$ACTION_"))
      entries.push([key, typeof value === "string" ? value : value.name]);
  });
  return JSON.stringify(
    entries.sort(
      ([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv),
    ),
  );
}
function defaultValues(form: HTMLFormElement): string {
  // A user can type into server-rendered inputs before React hydrates. Read
  // the rendered defaults, not those early edits, as the initial baseline.
  const copy = form.cloneNode(true) as HTMLFormElement;
  HTMLFormElement.prototype.reset.call(copy);
  return values(copy);
}
const readers = new Map<HTMLElement, () => HTMLFormElement[]>();
const draftReaders = new Map<symbol, () => boolean>();
function changedForms(): HTMLFormElement[] {
  return [...readers.values()].flatMap((read) => read());
}
function changedDrafts(): boolean {
  return [...draftReaders.values()].some((read) => read());
}
function hasUnsavedChanges(): boolean {
  return changedDrafts() || changedForms().length > 0;
}

/** Register controlled drafts that do not serialize into a native form. */
export function useTeamDirtyDraft(dirty: boolean): void {
  const latest = React.useRef(dirty);
  latest.current = dirty;
  React.useEffect(() => {
    const key = Symbol("team-draft");
    draftReaders.set(key, () => latest.current);
    return () => {
      draftReaders.delete(key);
    };
  }, []);
}

export function useTeamDirtyForms<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  enabled = true,
) {
  const [dirty, setDirty] = React.useState(false);
  const baselines = React.useRef(new Map<HTMLFormElement, string>());
  const scan = React.useCallback(() => {
    const forms = Array.from(ref.current?.querySelectorAll("form") ?? []);
    for (const form of [...baselines.current.keys()])
      if (!forms.includes(form)) baselines.current.delete(form);
    const changed: HTMLFormElement[] = [];
    for (const form of forms) {
      const current = values(form);
      if (!baselines.current.has(form))
        baselines.current.set(form, defaultValues(form));
      if (baselines.current.get(form) !== current) changed.push(form);
    }
    return enabled ? changed : [];
  }, [ref, enabled]);
  const recheck = React.useCallback(() => setDirty(scan().length > 0), [scan]);
  const rebase = React.useCallback(() => {
    baselines.current.clear();
    for (const form of Array.from(ref.current?.querySelectorAll("form") ?? []))
      baselines.current.set(form, values(form));
    recheck();
  }, [ref, recheck]);
  React.useEffect(() => {
    const root = ref.current;
    if (!root) return;
    recheck();
    readers.set(root, scan);
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(recheck, 0);
    };
    for (const event of ["input", "change", "click", "reset"])
      root.addEventListener(event, schedule);
    // Covers newly mounted forms and controlled permission templates.
    const observer = new MutationObserver(schedule);
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["value", "checked", "disabled"],
    });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      readers.delete(root);
      for (const event of ["input", "change", "click", "reset"])
        root.removeEventListener(event, schedule);
    };
  }, [ref, recheck, scan]);
  return { dirty, recheck, rebase };
}

type Confirmation = { proceed: () => void; saving?: boolean };
let requestConfirmation: ((confirmation: Confirmation) => void) | null = null;
let leaving = false;

/** Also used for in-page actions that replace the current draft. */
export function confirmTeamDiscard(proceed: () => void): void {
  if (!hasUnsavedChanges()) {
    proceed();
    return;
  }
  if (requestConfirmation) requestConfirmation({ proceed });
}

export function finishTeamFormNavigation(href: string): void {
  leaving = true;
  window.location.assign(href);
}

/** Used by programmatic Team navigation before closing menus or changing URL. */
export function navigateTeamSafely(href: string, proceed: () => void): void {
  const destination = new URL(href, window.location.href);
  const samePage =
    destination.pathname === location.pathname &&
    destination.search === location.search &&
    destination.origin === location.origin;
  if (samePage || !hasUnsavedChanges()) {
    proceed();
    return;
  }
  confirmTeamDiscard(proceed);
}

const HISTORY_KEY = "__stonegateTeamPosition";
type Position = { session: string; index: number };
function position(state: unknown): Position | null {
  const p = (state as Record<string, unknown> | null)?.[HISTORY_KEY] as
    | Position
    | undefined;
  return p && typeof p.session === "string" && Number.isInteger(p.index)
    ? p
    : null;
}

export function TeamUnsavedChangesProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [confirmation, setConfirmation] = React.useState<Confirmation | null>(
    null,
  );
  const dialogRef = React.useRef<HTMLDialogElement>(null);
  const stayRef = React.useRef<HTMLButtonElement>(null);
  const confirmationRef = React.useRef<Confirmation | null>(null);
  const close = React.useCallback(() => {
    confirmationRef.current = null;
    setConfirmation(null);
  }, []);

  React.useEffect(() => {
    const ask = (next: Confirmation) => {
      if (confirmationRef.current) return;
      confirmationRef.current = next;
      setConfirmation(next);
    };
    requestConfirmation = ask;
    leaving = false;
    let bypassSubmit: HTMLFormElement | null = null;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving) {
        leaving = false;
        return;
      }
      if (hasUnsavedChanges()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const beforeLink = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const anchor = (
        event.target as Element | null
      )?.closest<HTMLAnchorElement>("a[href]");
      if (
        !anchor ||
        (anchor.target && anchor.target !== "_self") ||
        anchor.hasAttribute("download")
      )
        return;
      const destination = new URL(anchor.href);
      if (
        destination.origin === location.origin &&
        destination.pathname === location.pathname &&
        destination.search === location.search
      )
        return;
      if (!hasUnsavedChanges()) return;
      event.preventDefault();
      event.stopPropagation();
      ask({ proceed: () => finishTeamFormNavigation(anchor.href) });
    };
    const beforeSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      // Only traditional document submissions leave the page. React server
      // actions save in place and must keep the other cards' dirty state.
      const action = form.getAttribute("action") ?? "";
      if (!action.startsWith("/api/team/")) return;
      if (form === bypassSubmit) {
        bypassSubmit = null;
        queueMicrotask(() => {
          leaving = !event.defaultPrevented;
        });
        return;
      }
      if (changedDrafts() || changedForms().some((other) => other !== form)) {
        event.preventDefault();
        event.stopPropagation();
        const submitter = event.submitter;
        ask({
          saving: true,
          proceed: () => {
            bypassSubmit = form;
            form.requestSubmit(
              submitter instanceof HTMLButtonElement ||
                submitter instanceof HTMLInputElement
                ? submitter
                : undefined,
            );
            bypassSubmit = null;
          },
        });
      } else {
        // Client-handled forms preventDefault later in this same event.
        queueMicrotask(() => {
          if (!event.defaultPrevented) leaving = true;
        });
      }
    };

    // Tag entries without changing Next's private history fields. On a blocked
    // pop, restore the original entry BEFORE asking, keeping its React tree and
    // typed values mounted. The approved traversal is then replayed once.
    const history = window.history;
    const originalPush = history.pushState.bind(history);
    const originalReplace = history.replaceState.bind(history);
    const existing = position(history.state);
    const session = existing?.session ?? crypto.randomUUID();
    let index = existing?.index ?? 0;
    let currentUrl = location.href;
    let restoring: (() => void) | null = null;
    let approvedPop = false;
    const push: History["pushState"] = function (data, unused, url) {
      originalPush.call(
        history,
        { ...data, [HISTORY_KEY]: { session, index: index + 1 } },
        unused,
        url,
      );
      index += 1;
      currentUrl = location.href;
    };
    const replace: History["replaceState"] = function (data, unused, url) {
      originalReplace.call(
        history,
        { ...data, [HISTORY_KEY]: { session, index } },
        unused,
        url,
      );
      currentUrl = location.href;
    };
    history.pushState = push;
    history.replaceState = replace;
    replace.call(history, history.state, "", location.href);
    const beforePop = (event: PopStateEvent) => {
      const target = position(event.state);
      if (restoring) {
        event.stopImmediatePropagation();
        const done = restoring;
        restoring = null;
        done();
        return;
      }
      const destination = new URL(location.href),
        current = new URL(currentUrl);
      const samePage =
        destination.pathname === current.pathname &&
        destination.search === current.search;
      if (approvedPop || samePage || !hasUnsavedChanges()) {
        approvedPop = false;
        if (target?.session === session) index = target.index;
        currentUrl = location.href;
        return;
      }
      event.stopImmediatePropagation();
      // An untagged same-document entry precedes this Team layout. Document
      // navigations are handled by beforeunload instead.
      const delta = target?.session === session ? target.index - index : -1;
      if (!delta) return;
      restoring = () =>
        ask({
          proceed: () => {
            approvedPop = true;
            history.go(delta);
          },
        });
      history.go(-delta);
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("popstate", beforePop, true);
    document.addEventListener("click", beforeLink, true);
    document.addEventListener("submit", beforeSubmit, true);
    return () => {
      requestConfirmation = null;
      leaving = false;
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("popstate", beforePop, true);
      document.removeEventListener("click", beforeLink, true);
      document.removeEventListener("submit", beforeSubmit, true);
      if (history.pushState === push) history.pushState = originalPush;
      if (history.replaceState === replace)
        history.replaceState = originalReplace;
    };
  }, []);

  React.useEffect(() => {
    if (!confirmation) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    dialog?.showModal();
    stayRef.current?.focus();
    return () => {
      dialog?.close();
      if (previous?.isConnected) previous.focus();
    };
  }, [confirmation]);

  const target =
    typeof document === "undefined"
      ? null
      : (document.querySelector(".team-app-canvas") ?? document.body);
  return (
    <>
      {children}
      {confirmation && target
        ? createPortal(
            <dialog
              ref={dialogRef}
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="team-unsaved-title"
              aria-describedby="team-unsaved-description"
              onKeyDown={(event) => {
                if (event.key !== "Tab") return;
                event.preventDefault();
                const buttons = Array.from(
                  event.currentTarget.querySelectorAll("button"),
                );
                const index = buttons.indexOf(
                  document.activeElement as HTMLButtonElement,
                );
                const next =
                  (index + (event.shiftKey ? -1 : 1) + buttons.length) %
                  buttons.length;
                buttons[next]?.focus();
              }}
              onCancel={(event) => {
                event.preventDefault();
                close();
              }}
              className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] p-5 text-[color:var(--team-text)] shadow-xl backdrop:bg-slate-950/50"
            >
              <h2 id="team-unsaved-title" className="text-lg font-semibold">
                Unsaved changes
              </h2>
              <p id="team-unsaved-description" className="mt-2 text-sm">
                {confirmation.saving
                  ? "Saving this form will leave this page and discard changes in other forms."
                  : "This action will discard your unsaved changes."}
              </p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  ref={stayRef}
                  type="button"
                  className={teamButtonClass("secondary")}
                  onClick={close}
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  className={teamButtonClass("primary")}
                  onClick={() => {
                    const action = confirmation.proceed;
                    close();
                    action();
                  }}
                >
                  {confirmation.saving
                    ? "Save and discard other changes"
                    : "Discard changes"}
                </button>
              </div>
            </dialog>,
            target,
          )
        : null}
    </>
  );
}
