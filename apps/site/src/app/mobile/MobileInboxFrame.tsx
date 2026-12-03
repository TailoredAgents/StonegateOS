"use client";
import * as React from "react";
/** Keep the composer inside the usable viewport, including when the keyboard opens. */
export function MobileInboxFrame({ children }: { children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const sync = () => {
      const element = ref.current;
      if (!element) return;
      const viewport = window.visualViewport;
      const height = viewport?.height ?? innerHeight;
      const focused =
        element.contains(document.activeElement) &&
        (document.activeElement instanceof HTMLTextAreaElement ||
          document.activeElement instanceof HTMLInputElement);
      const keyboard = Boolean(
        viewport &&
          focused &&
          viewport.scale === 1 &&
          (innerHeight - height > 140 || height < 500),
      );
      element.dataset["keyboard"] = keyboard ? "open" : "closed";
      element.dataset["bookingFocus"] =
        focused && document.activeElement?.closest("[data-staff-booking]")
          ? "true"
          : "false";
      if (keyboard) {
        Object.assign(element.style, {
          position: "fixed",
          top: `${(viewport?.offsetTop ?? 0) + 8}px`,
          left: "12px",
          right: "12px",
          zIndex: "40",
          background: "var(--team-card)",
          height: `${Math.max(160, height - 16)}px`,
        });
        return;
      }
      Object.assign(element.style, {
        position: "",
        top: "",
        left: "",
        right: "",
        zIndex: "",
        background: "",
        height: "",
      });
    };
    const focusSync = () => requestAnimationFrame(sync);
    sync();
    document.addEventListener("focusin", focusSync);
    document.addEventListener("focusout", focusSync);
    window.addEventListener("resize", sync);
    window.visualViewport?.addEventListener("resize", sync);
    window.visualViewport?.addEventListener("scroll", sync);
    return () => {
      document.removeEventListener("focusin", focusSync);
      document.removeEventListener("focusout", focusSync);
      window.removeEventListener("resize", sync);
      window.visualViewport?.removeEventListener("resize", sync);
      window.visualViewport?.removeEventListener("scroll", sync);
    };
  }, []);
  return (
    <div
      ref={ref}
      data-mobile-inbox-frame
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      style={
        {
          "--team-text": "#f1f5f9",
          "--team-text-muted": "#a8b6c9",
          "--team-card": "#0f172a",
          "--team-surface": "#0f172a",
          "--team-surface-muted": "#1e293b",
          "--team-panel-alt": "#1e293b",
          "--team-border": "#334155",
          "--team-border-strong": "#64748b",
          "--team-list-item-active": "#1e293b",
          "--team-list-item-hover": "#1e293b",
          "--team-input": "#0f172a",
          "--team-bubble-inbound": "#1e293b",
          "--team-bubble-outbound": "#164e63",
        } as React.CSSProperties
      }
    >
      <style>{`
        [data-mobile-inbox-frame] [data-inbox-conversation-header]{padding:4px 10px}
        [data-mobile-inbox-frame][data-booking-focus="true"][data-keyboard="open"] [data-inbox-reply]{display:none}
        [data-mobile-inbox-frame][data-booking-focus="true"][data-keyboard="open"] [data-inbox-conversation-header]{display:none}
        [data-mobile-inbox-frame] [data-inbox-customer-workspace] summary{min-height:44px}
        [data-mobile-inbox-frame] [data-inbox-conversation-header] summary{min-height:32px;display:flex;align-items:center}
        [data-mobile-inbox-frame] [data-inbox-conversation-header] [role=status]{padding:4px 8px;margin-top:4px}
        [data-mobile-inbox-frame] [data-inbox-reply]{padding:4px 8px}
        [data-mobile-inbox-frame] [data-inbox-search] form{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
        [data-mobile-inbox-frame] [data-inbox-search] form>div:first-child{flex:1;min-width:100px}
        [data-mobile-inbox-frame] [data-inbox-search] form>div:nth-child(2){margin-top:0;gap:4px}
        [data-mobile-inbox-frame] [data-inbox-search] form>div:nth-child(2)>button{min-width:40px}
        [data-mobile-inbox-frame] [data-inbox-search] [data-inbox-filter-label]{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
        [data-mobile-inbox-frame] #inbox-filters{flex-basis:100%}
        [data-mobile-inbox-frame] [data-inbox-search]{padding:8px}
        [data-mobile-inbox-frame] input,[data-mobile-inbox-frame] select,[data-mobile-inbox-frame] textarea{font-size:16px}
        [data-mobile-inbox-frame] [data-inbox-composer] textarea{min-height:44px;height:44px;max-height:96px}
        [data-mobile-inbox-frame][data-keyboard="open"] [data-inbox-context-actions]{display:none}[data-mobile-inbox-frame][data-keyboard="open"] [data-inbox-composer] textarea{min-height:44px;height:64px;max-height:80px}`}</style>
      {children}
    </div>
  );
}
