"use client";

import React from "react";
import { navigateTeamSafely } from "./TeamUnsavedChanges";
import Image from "next/image";
import { PartnerRequestBadge } from "./PartnerRequestSummary";
import { useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import { cn } from "@myst-os/ui";
import {
  parseTeamMotionPreference,
  parseTeamThemePreference,
  TEAM_MOTION_STORAGE_KEY,
  TEAM_PREFERENCES_EVENT,
  TEAM_THEME_STORAGE_KEY,
  type TeamMotionPreference,
  type TeamPreferencesEventDetail,
} from "../team-preferences";

export type TeamNavItem = {
  id: string;
  label: string;
  href: string;
};

export type TeamNavGroup = {
  id: string;
  label: string;
  items: TeamNavItem[];
};

type AccessPills = {
  hasCrew: boolean;
  hasOffice: boolean;
  hasOwner: boolean;
};

type TeamUser = {
  name: string;
  email?: string | null;
};

type TeamBrand = {
  shortName: string;
  logoPath: string;
};

function IconGrid(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M4.75 5.75h5.5v5.5h-5.5v-5.5Zm9 0h5.5v5.5h-5.5v-5.5Zm-9 9h5.5v5.5h-5.5v-5.5Zm9 0h5.5v5.5h-5.5v-5.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconInbox(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M4.75 12.25V6.75c0-1.105.895-2 2-2h10.5c1.105 0 2 .895 2 2v5.5M4.75 12.25l2.7 5.4c.338.676 1.03 1.1 1.786 1.1h5.528c.756 0 1.448-.424 1.786-1.1l2.7-5.4M4.75 12.25h4.5l1.2 1.6c.19.253.488.4.804.4h1.492c.316 0 .614-.147.804-.4l1.2-1.6h4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconUsers(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M8.25 10.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5Zm10.5-1.25a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.75 21v-1.25A6 6 0 0 1 9.75 13.75h-3a6 6 0 0 0-6 6V21m6 0v-1.25a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6V21"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconCompany(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18M9 21v-5h6v5M8.5 7h1m5 0h1m-7 4h1m5 0h1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconCalendar(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M7 3.75v2.5m10-2.5v2.5M4.75 8.25h14.5m-13 2.5h11.5c.828 0 1.5.672 1.5 1.5v6.5c0 .828-.672 1.5-1.5 1.5H6.25c-.828 0-1.5-.672-1.5-1.5v-6.5c0-.828.672-1.5 1.5-1.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconPhone(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M7.5 4.75h2.25c.46 0 .86.31.97.76l.8 3.22a1 1 0 0 1-.25.95l-1.7 1.7a12.5 12.5 0 0 0 5.05 5.05l1.7-1.7a1 1 0 0 1 .95-.25l3.22.8c.45.11.76.51.76.97V18.5c0 1.105-.895 2-2 2h-.75C9.32 20.5 3.5 14.68 3.5 7.25V6.5c0-1.105.895-2 2-2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconClipboardCheck(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M8.25 4.75h7.5m-6.5 0a2 2 0 0 0-2 2v12.5c0 1.105.895 2 2 2h9.5c1.105 0 2-.895 2-2V6.75c0-1.105-.895-2-2-2m-8.25 10.25 2 2 4.5-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconReceipt(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M7 3.75h10c.966 0 1.75.784 1.75 1.75v15l-1.5-.9-1.5.9-1.5-.9-1.5.9-1.5-.9-1.5.9-1.5-.9-1.5.9v-15c0-.966.784-1.75 1.75-1.75Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9 8.25h6M9 11.25h6M9 14.25h4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconDocument(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M7 3.75h7.5l2.5 2.5V20.25c0 .966-.784 1.75-1.75 1.75H7c-.966 0-1.75-.784-1.75-1.75V5.5c0-.966.784-1.75 1.75-1.75Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M14.5 3.75v2.5c0 .552.448 1 1 1H18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8.75 11h6.5M8.75 14h6.5M8.75 17h4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconColumns(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M6.25 4.75h3.5c.828 0 1.5.672 1.5 1.5v11.5c0 .828-.672 1.5-1.5 1.5h-3.5c-.828 0-1.5-.672-1.5-1.5V6.25c0-.828.672-1.5 1.5-1.5Zm8 0h3.5c.828 0 1.5.672 1.5 1.5v11.5c0 .828-.672 1.5-1.5 1.5h-3.5c-.828 0-1.5-.672-1.5-1.5V6.25c0-.828.672-1.5 1.5-1.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconMegaphone(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M4.75 11.25v1.5c0 .966.784 1.75 1.75 1.75h1.25l1.5 4h1.75l-.75-4h5.75l4.25 2.5V7.25l-4.25 2.5H6.5c-.966 0-1.75.784-1.75 1.75Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M18.5 10.25v3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconChart(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M5.5 19.5V6.5M5.5 19.5h13M8.5 16v-5M11.5 16v-8M14.5 16v-3M17.5 16v-10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconSearch(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M10.5 18.25a7.75 7.75 0 1 1 0-15.5 7.75 7.75 0 0 1 0 15.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M16.25 16.25 20.5 20.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconSpark(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M12 2.75l1.4 5.1 5.1 1.4-5.1 1.4L12 15.75l-1.4-5.1-5.1-1.4 5.1-1.4L12 2.75Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M18.25 12.75l.8 2.9 2.9.8-2.9.8-.8 2.9-.8-2.9-2.9-.8 2.9-.8.8-2.9Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconShield(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M12 3.75 19 6.75v5.4c0 4.43-3.05 7.98-7 9.1-3.95-1.12-7-4.67-7-9.1v-5.4l7-3Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M9.5 12.25 11.25 14l3.75-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconKey(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M14.5 10.25a4.75 4.75 0 1 0-1.64 3.6l3.39 3.4h2.5v-2.5h-2l-.5-.5V13.5l-.75-.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10.25 8.75h.01"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconSun(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M12 16.25A4.25 4.25 0 1 0 12 7.75a4.25 4.25 0 0 0 0 8.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M12 2.75v2.5M12 18.75v2.5M4.75 12h2.5M16.75 12h2.5M5.7 5.7l1.8 1.8M16.5 16.5l1.8 1.8M18.3 5.7l-1.8 1.8M7.5 16.5l-1.8 1.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconMoon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M14.75 3.2a8.9 8.9 0 1 0 6.05 12.35A9.25 9.25 0 0 1 14.75 3.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconList(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M7.5 7.25h13M7.5 12h13M7.5 16.75h13"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M4.25 7.25h.01M4.25 12h.01M4.25 16.75h.01"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconMerge(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M7 5.5v13M7 5.5a1.75 1.75 0 1 0 0 .01M7 18.5a1.75 1.75 0 1 0 0 .01"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17 5.5v5.1c0 .9-.36 1.76-1 2.4l-2 2c-.64.64-1 1.5-1 2.4v-.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17 5.5a1.75 1.75 0 1 0 0 .01"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconGear(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M12 14.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M19.25 12a7.18 7.18 0 0 0-.1-1.2l2.05-1.6-2-3.46-2.48 1a7.6 7.6 0 0 0-2.06-1.2l-.38-2.64h-4l-.38 2.64a7.6 7.6 0 0 0-2.06 1.2l-2.48-1-2 3.46 2.05 1.6A7.18 7.18 0 0 0 4.75 12c0 .41.03.81.1 1.2l-2.05 1.6 2 3.46 2.48-1c.64.5 1.33.9 2.06 1.2l.38 2.64h4l.38-2.64c.73-.3 1.42-.7 2.06-1.2l2.48 1 2-3.46-2.05-1.6c.07-.39.1-.79.1-1.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconChevronLeft(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M15.25 6.75 9.75 12l5.5 5.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconChevronRight(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M8.75 6.75 14.25 12l-5.5 5.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconChevronDown(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M6.75 9.75 12 15.25l5.25-5.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconMenu(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" {...props}>
      <path
        d="M5 7h14M5 12h14M5 17h14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function iconForTab(id: string): React.ReactElement {
  const className = "h-5 w-5";
  switch (id) {
    case "inbox":
      return <IconInbox className={className} />;
    case "contacts":
      return <IconUsers className={className} />;
    case "partners":
      return <IconCompany className={className} />;
    case "myday":
      return <IconClipboardCheck className={className} />;
    case "expenses":
      return <IconReceipt className={className} />;
    case "quotes":
      return <IconDocument className={className} />;
    case "pipeline":
      return <IconColumns className={className} />;
    case "outbound":
    case "campaigns":
      return <IconMegaphone className={className} />;
    case "calendar":
      return <IconCalendar className={className} />;
    case "sales-hq":
      return <IconPhone className={className} />;
    case "owner":
      return <IconChart className={className} />;
    case "commissions":
      return <IconReceipt className={className} />;
    case "google-ads":
    case "web-analytics":
    case "marketing":
      return <IconChart className={className} />;
    case "seo":
      return <IconSearch className={className} />;
    case "automation":
      return <IconSpark className={className} />;
    case "policy":
      return <IconShield className={className} />;
    case "access":
      return <IconKey className={className} />;
    case "sales-log":
    case "audit":
      return <IconList className={className} />;
    case "merge":
      return <IconMerge className={className} />;
    case "settings":
      return <IconGear className={className} />;
    case "chat":
      return <IconSpark className={className} />;
    default:
      return <IconGrid className={className} />;
  }
}

function AccessPill({
  label,
  enabled,
  tone,
}: {
  label: string;
  enabled: boolean;
  tone: "emerald" | "sky" | "primary";
}) {
  const base =
    "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold";
  const classes =
    tone === "emerald"
      ? enabled
        ? "bg-emerald-100 text-emerald-800"
        : "bg-slate-100 text-slate-600"
      : tone === "sky"
        ? enabled
          ? "bg-sky-100 text-sky-800"
          : "bg-slate-100 text-slate-600"
        : enabled
          ? "bg-primary-100 text-primary-800"
          : "bg-slate-100 text-slate-600";
  return (
    <span className={cn(base, classes)}>
      <span>{label}</span>
      <span>{enabled ? "Access" : "Restricted"}</span>
    </span>
  );
}

const SIDEBAR_STORAGE_KEY = "team.sidebar.collapsed.v1";
const GROUPS_STORAGE_KEY = "team.sidebar.groups.collapsed.v1";
const MOBILE_DRAWER_ID = "team-mobile-navigation";
const TEAM_MAIN_ID = "team-main-content";
const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";
const MAX_MOBILE_DAILY_ANCHORS = 5;
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function readTeamStorage(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeTeamStorage(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // The current visit remains usable when browser storage is unavailable.
  }
}

function getDrawerFocusableElements(drawer: HTMLElement): HTMLElement[] {
  return Array.from(
    drawer.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
      element.getAttribute("aria-disabled") !== "true" &&
      element.getClientRects().length > 0,
  );
}

export function TeamAppShell(props: {
  activeId: string;
  title: string;
  quickItems: TeamNavItem[];
  utilityItems?: TeamNavItem[];
  groups: TeamNavGroup[];
  access: AccessPills;
  user?: TeamUser | null;
  brand?: TeamBrand;
  classicHref: string;
  children: React.ReactNode;
}): React.ReactElement {
  const router = useRouter();
  const inboxViewport = props.activeId === "inbox";
  const accountMenuRef = React.useRef<HTMLDetailsElement>(null);
  const searchParams = useSearchParams();
  const [isPending, startTransition] = React.useTransition();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [collapsedGroups, setCollapsedGroups] = React.useState<
    Record<string, boolean>
  >(() =>
    inboxViewport
      ? Object.fromEntries(
          props.groups.map((group) => [
            group.id,
            !group.items.some((item) => item.id === props.activeId),
          ]),
        )
      : {},
  );
  const [theme, setTheme] = React.useState<"light" | "dark">("light");
  const [motion, setMotion] = React.useState<TeamMotionPreference>("system");
  const mobileMenuButtonRef = React.useRef<HTMLButtonElement>(null);
  const mobileDrawerRef = React.useRef<HTMLDivElement>(null);
  const mobileCloseButtonRef = React.useRef<HTMLButtonElement>(null);
  const mobileFocusDestinationRef = React.useRef<"trigger" | "main">("trigger");
  const mobileNavItems = React.useMemo(
    () => props.quickItems.slice(0, MAX_MOBILE_DAILY_ANCHORS),
    [props.quickItems],
  );
  const utilityItems = props.utilityItems ?? [];

  React.useEffect(() => {
    const stored = readTeamStorage(SIDEBAR_STORAGE_KEY);
    if (stored === "1") setCollapsed(true);

    const storedTheme = parseTeamThemePreference(
      readTeamStorage(TEAM_THEME_STORAGE_KEY),
    );
    if (storedTheme) setTheme(storedTheme);
    setMotion(
      parseTeamMotionPreference(readTeamStorage(TEAM_MOTION_STORAGE_KEY)),
    );

    const groupsStored = readTeamStorage(GROUPS_STORAGE_KEY);
    if (!groupsStored) return;
    try {
      const parsed = JSON.parse(groupsStored) as unknown;
      if (!Array.isArray(parsed)) return;
      setCollapsedGroups(
        parsed.reduce<Record<string, boolean>>((acc, groupId) => {
          if (typeof groupId === "string") acc[groupId] = true;
          return acc;
        }, {}),
      );
    } catch {
      // ignore invalid JSON
    }
  }, []);

  React.useEffect(() => {
    function handlePreferenceChange(event: Event): void {
      if (!(event instanceof CustomEvent)) return;
      const detail = event.detail as TeamPreferencesEventDetail | undefined;
      const nextTheme = parseTeamThemePreference(detail?.theme);
      if (nextTheme) setTheme(nextTheme);
      if (detail?.motion) {
        setMotion(parseTeamMotionPreference(detail.motion));
      }
    }

    globalThis.addEventListener(TEAM_PREFERENCES_EVENT, handlePreferenceChange);
    return () => {
      globalThis.removeEventListener(
        TEAM_PREFERENCES_EVENT,
        handlePreferenceChange,
      );
    };
  }, []);

  const handleToggleTheme = React.useCallback(() => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    writeTeamStorage(TEAM_THEME_STORAGE_KEY, next);
    globalThis.dispatchEvent(
      new CustomEvent<TeamPreferencesEventDetail>(TEAM_PREFERENCES_EVENT, {
        detail: { theme: next },
      }),
    );
  }, [theme]);

  const handleToggleCollapse = React.useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      writeTeamStorage(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      return next;
    });
  }, []);

  const toggleGroupCollapsed = React.useCallback((groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      const collapsedIds = Object.entries(next)
        .filter(([, isCollapsed]) => isCollapsed)
        .map(([id]) => id);
      writeTeamStorage(GROUPS_STORAGE_KEY, JSON.stringify(collapsedIds));
      return next;
    });
  }, []);

  const handleNavigate = React.useCallback(
    (href: string) => {
      navigateTeamSafely(href, () => {
        if (accountMenuRef.current) accountMenuRef.current.open = false;
        mobileFocusDestinationRef.current = "main";
        setMobileOpen(false);
        startTransition(() => {
          router.push(href as Route);
        });
      });
    },
    [router],
  );

  const closeMobileNavigation = React.useCallback(() => {
    mobileFocusDestinationRef.current = "trigger";
    setMobileOpen(false);
  }, []);

  const openMobileNavigation = React.useCallback(() => {
    mobileFocusDestinationRef.current = "trigger";
    setMobileOpen(true);
  }, []);

  React.useEffect(() => {
    const desktopMedia = globalThis.matchMedia?.(DESKTOP_MEDIA_QUERY);
    if (!desktopMedia) return;

    function closeDrawerAtDesktop(event: MediaQueryListEvent): void {
      if (event.matches) closeMobileNavigation();
    }

    if (desktopMedia.matches) closeMobileNavigation();
    desktopMedia.addEventListener("change", closeDrawerAtDesktop);
    return () => {
      desktopMedia.removeEventListener("change", closeDrawerAtDesktop);
    };
  }, [closeMobileNavigation]);

  React.useEffect(() => {
    if (!mobileOpen) return;

    const previousBodyOverflow = document.body.style.overflow;
    const mobileMenuButton = mobileMenuButtonRef.current;
    document.body.style.overflow = "hidden";
    mobileCloseButtonRef.current?.focus();

    function handleDrawerKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMobileNavigation();
        return;
      }

      if (event.key !== "Tab") return;
      const drawer = mobileDrawerRef.current;
      if (!drawer) return;
      const focusable = getDrawerFocusableElements(drawer);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) {
        event.preventDefault();
        drawer.focus();
        return;
      }

      const activeElement = document.activeElement;
      if (
        !(activeElement instanceof HTMLElement) ||
        !drawer.contains(activeElement) ||
        !focusable.includes(activeElement)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleDrawerKeyDown);
    return () => {
      document.removeEventListener("keydown", handleDrawerKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      const preferredFocusTarget =
        mobileFocusDestinationRef.current === "main"
          ? document.getElementById(TEAM_MAIN_ID)
          : mobileMenuButton;
      const fallbackFocusTarget = document.getElementById(TEAM_MAIN_ID);
      const focusTarget = preferredFocusTarget?.getClientRects().length
        ? preferredFocusTarget
        : fallbackFocusTarget;
      focusTarget?.focus();
      mobileFocusDestinationRef.current = "trigger";
    };
  }, [closeMobileNavigation, mobileOpen]);

  const switchToClassic = React.useCallback(() => {
    navigateTeamSafely(props.classicHref, () => {
      if (accountMenuRef.current) accountMenuRef.current.open = false;
      mobileFocusDestinationRef.current = "main";
      setMobileOpen(false);
      startTransition(() => {
        router.push(props.classicHref as Route);
      });
    });
  }, [props.classicHref, router]);

  React.useEffect(() => {
    function closeAccountMenu(event: PointerEvent): void {
      const menu = accountMenuRef.current;
      if (
        menu?.open &&
        event.target instanceof Node &&
        !menu.contains(event.target)
      )
        menu.open = false;
    }
    function handleAccountEscape(event: KeyboardEvent): void {
      const menu = accountMenuRef.current;
      if (event.key !== "Escape" || !menu?.open) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
    document.addEventListener("pointerdown", closeAccountMenu);
    document.addEventListener("keydown", handleAccountEscape);
    return () => {
      document.removeEventListener("pointerdown", closeAccountMenu);
      document.removeEventListener("keydown", handleAccountEscape);
    };
  }, []);

  const hasClassic = Boolean(props.classicHref);
  const hasLayoutParam = searchParams.get("layout");
  const isClassic = hasLayoutParam === "classic";

  const sidebarWidth = collapsed ? "w-[72px]" : "w-[272px]";
  const themeClass = cn(
    theme === "dark" ? "team-theme-dark" : "team-theme-light",
    motion === "reduce" ? "team-reduce-motion" : null,
  );

  const renderSidebarContent = ({
    isCollapsed,
    isMobile,
  }: {
    isCollapsed: boolean;
    isMobile: boolean;
  }) => (
    <div
      className={cn(
        "flex h-full flex-col gap-5 px-3 py-4",
        isCollapsed ? "px-2" : "px-3",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between",
          isCollapsed ? "px-1" : "px-2",
        )}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl border border-[color:var(--team-nav-active-border)] bg-[color:var(--team-sidebar-logo-surface)] shadow-sm">
            {props.brand?.logoPath ? (
              <Image
                src={props.brand.logoPath}
                alt=""
                aria-hidden="true"
                width={32}
                height={32}
                className="h-8 w-8 object-contain"
              />
            ) : (
              <IconGrid className="h-5 w-5 text-[color:var(--team-text)]" />
            )}
          </div>
          {isCollapsed ? null : (
            <div>
              <div className="text-xs font-semibold uppercase tracking-[0.2em] text-[color:var(--team-text-soft)]">
                {props.brand?.shortName ?? "Team"}
              </div>
              <div className="text-sm font-semibold text-[color:var(--team-text)]">
                Team Console
              </div>
            </div>
          )}
        </div>
      </div>

      <nav
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain"
        aria-label={
          isMobile ? "Mobile team navigation" : "Primary team navigation"
        }
      >
        <div className="space-y-2">
          {isCollapsed ? null : (
            <div className="px-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--team-text-soft)]">
              Quick
            </div>
          )}
          <div className="space-y-1">
            {props.quickItems.map((item) => {
              const active = item.id === props.activeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.href)}
                  title={isCollapsed ? item.label : undefined}
                  aria-label={isCollapsed ? item.label : undefined}
                  className={cn(
                    "group flex min-h-[44px] w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]",
                    active
                      ? "bg-[color:var(--team-nav-active-surface)] text-[color:var(--team-nav-active-text)] shadow-[0_8px_20px_var(--team-nav-active-shadow)]"
                      : "text-[color:var(--team-text-muted)] hover:bg-[color:var(--team-surface)] hover:text-[color:var(--team-text)]",
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  <span
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-2xl border",
                      active
                        ? "border-[color:var(--team-nav-active-border)] bg-[color:var(--team-nav-active-icon-surface)] text-[color:var(--team-nav-active-icon)]"
                        : "border-[color:var(--team-border)] bg-[color:var(--team-surface)] text-[color:var(--team-text-soft)] group-hover:text-[color:var(--team-text)]",
                    )}
                  >
                    {iconForTab(item.id)}
                  </span>
                  {isCollapsed ? null : (
                    <span className="truncate">{item.label}</span>
                  )}
                  {item.id === "partners" ? <PartnerRequestBadge /> : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className="shrink-0 pr-1">
          <div className="space-y-4">
            {props.groups.map((group) => {
              const isGroupCollapsed = isCollapsed
                ? false
                : Boolean(collapsedGroups[group.id]) &&
                  !group.items.some((item) => item.id === props.activeId);
              return (
                <div key={group.id} className="space-y-2">
                  {isCollapsed ? null : (
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapsed(group.id)}
                      className="flex min-h-[44px] w-full items-center justify-between rounded-2xl px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--team-text-soft)] transition hover:bg-[color:var(--team-surface)] hover:text-[color:var(--team-text-muted)] focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]"
                      aria-expanded={!isGroupCollapsed}
                      aria-controls={`${isMobile ? "mobile" : "desktop"}-team-sidebar-group-${group.id}`}
                    >
                      <span>{group.label}</span>
                      <span
                        className={cn(
                          "inline-flex h-6 w-6 items-center justify-center rounded-xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] text-[color:var(--team-text-soft)] transition",
                          isGroupCollapsed ? "rotate-[-90deg]" : "rotate-0",
                        )}
                      >
                        <IconChevronDown className="h-4 w-4" />
                      </span>
                    </button>
                  )}
                  <div
                    id={`${isMobile ? "mobile" : "desktop"}-team-sidebar-group-${group.id}`}
                    className="space-y-1"
                    hidden={isGroupCollapsed}
                  >
                    {group.items.map((item) => {
                      const active = item.id === props.activeId;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigate(item.href)}
                          title={isCollapsed ? item.label : undefined}
                          aria-label={isCollapsed ? item.label : undefined}
                          className={cn(
                            "group flex min-h-[44px] w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]",
                            active
                              ? "bg-[color:var(--team-nav-active-surface)] text-[color:var(--team-nav-active-text)] shadow-[0_8px_20px_var(--team-nav-active-shadow)]"
                              : "text-[color:var(--team-text-muted)] hover:bg-[color:var(--team-surface)] hover:text-[color:var(--team-text)]",
                          )}
                          aria-current={active ? "page" : undefined}
                        >
                          <span
                            className={cn(
                              "flex h-9 w-9 items-center justify-center rounded-2xl border",
                              active
                                ? "border-[color:var(--team-nav-active-border)] bg-[color:var(--team-nav-active-icon-surface)] text-[color:var(--team-nav-active-icon)]"
                                : "border-[color:var(--team-border)] bg-[color:var(--team-surface)] text-[color:var(--team-text-soft)] group-hover:text-[color:var(--team-text)]",
                            )}
                          >
                            {iconForTab(item.id)}
                          </span>
                          {isCollapsed ? null : (
                            <span className="truncate">{item.label}</span>
                          )}
                          {item.id === "partners" ? (
                            <PartnerRequestBadge />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {isMobile && utilityItems.length > 0 ? (
          <div className="space-y-2 border-t border-[color:var(--team-border)] pt-4">
            <div className="px-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--team-text-soft)]">
              Account and tools
            </div>
            <div className="space-y-1">
              {utilityItems.map((item) => {
                const active = item.id === props.activeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.href)}
                    className={cn(
                      "group flex min-h-[44px] w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]",
                      active
                        ? "bg-[color:var(--team-nav-active-surface)] text-[color:var(--team-nav-active-text)] shadow-[0_8px_20px_var(--team-nav-active-shadow)]"
                        : "text-[color:var(--team-text-muted)] hover:bg-[color:var(--team-surface)] hover:text-[color:var(--team-text)]",
                    )}
                    aria-current={active ? "page" : undefined}
                  >
                    <span
                      className={cn(
                        "flex h-9 w-9 items-center justify-center rounded-2xl border",
                        active
                          ? "border-[color:var(--team-nav-active-border)] bg-[color:var(--team-nav-active-icon-surface)] text-[color:var(--team-nav-active-icon)]"
                          : "border-[color:var(--team-border)] bg-[color:var(--team-surface)] text-[color:var(--team-text-soft)] group-hover:text-[color:var(--team-text)]",
                      )}
                    >
                      {iconForTab(item.id)}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </nav>

      <div
        className={cn(
          "mt-auto shrink-0 space-y-2",
          isCollapsed ? "px-1" : "px-2",
        )}
      >
        {isMobile ? (
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] px-3 py-2 text-xs font-semibold text-[color:var(--team-text)] shadow-sm transition hover:border-[color:var(--team-control-hover-border)] hover:text-[color:var(--team-link)] focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]"
          >
            {theme === "dark" ? (
              <IconSun className="h-4 w-4" />
            ) : (
              <IconMoon className="h-4 w-4" />
            )}
            <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleToggleCollapse}
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] px-3 py-2 text-xs font-semibold text-[color:var(--team-text)] shadow-sm transition hover:border-[color:var(--team-control-hover-border)] hover:text-[color:var(--team-link)] focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]"
          >
            {isCollapsed ? (
              <IconChevronRight className="h-4 w-4" />
            ) : (
              <IconChevronLeft className="h-4 w-4" />
            )}
            {isCollapsed ? null : <span>Collapse</span>}
          </button>
        )}
        {hasClassic && !inboxViewport ? (
          <button
            type="button"
            onClick={switchToClassic}
            className={cn(
              "flex min-h-[44px] w-full items-center justify-center rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] px-3 py-2 text-xs font-semibold text-[color:var(--team-text)] shadow-sm transition hover:border-[color:var(--team-border-strong)] hover:text-[color:var(--team-text)] focus:outline-none focus:ring-2 focus:ring-slate-200",
              isClassic ? "opacity-60" : "",
            )}
            disabled={isClassic}
          >
            {isCollapsed ? "Classic" : "Classic layout"}
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div
      className={cn(
        "team-app-canvas bg-[color:var(--team-app-bg)] text-[color:var(--team-text)] transition-colors",
        inboxViewport ? "h-dvh overflow-hidden" : "min-h-screen",
        themeClass,
      )}
    >
      <div
        inert={mobileOpen ? true : undefined}
        className={inboxViewport ? "h-full min-h-0" : "min-h-screen"}
      >
        <a
          href={`#${TEAM_MAIN_ID}`}
          className="sr-only fixed left-4 top-4 z-[100] rounded-xl bg-primary-700 px-4 py-3 font-semibold text-white shadow-xl focus:not-sr-only focus:outline-none focus:ring-2 focus:ring-primary-300"
        >
          Skip to main content
        </a>
        <div
          className={cn(
            "flex w-full",
            inboxViewport ? "h-full min-h-0" : "min-h-screen",
          )}
        >
          <aside
            aria-label="Team sidebar"
            className={cn(
              "team-sidebar-theme sticky top-0 h-dvh self-start hidden shrink-0 border-r border-[color:var(--team-border)] bg-[color:var(--team-sidebar-bg)] shadow-[8px_0_30px_var(--team-card-shadow)] lg:block",
              sidebarWidth,
            )}
          >
            {renderSidebarContent({ isCollapsed: collapsed, isMobile: false })}
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header
              data-team-header
              className="sticky top-0 z-40 shrink-0 border-b border-[color:var(--team-border-strong)] bg-[color:var(--team-header-bg)] shadow-[0_4px_18px_var(--team-card-shadow)] backdrop-blur"
            >
              <div className="flex w-full items-center justify-between gap-3 px-4 py-2.5 sm:gap-4 sm:px-6 sm:py-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <button
                    ref={mobileMenuButtonRef}
                    type="button"
                    onClick={openMobileNavigation}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] text-[color:var(--team-text)] shadow-sm transition hover:border-[color:var(--team-control-hover-border)] hover:text-[color:var(--team-link)] focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)] lg:hidden"
                    aria-label={
                      mobileOpen ? "Close navigation" : "Open navigation"
                    }
                    aria-expanded={mobileOpen}
                    aria-controls={MOBILE_DRAWER_ID}
                    aria-haspopup="dialog"
                  >
                    <IconMenu className="h-5 w-5" />
                  </button>
                  <div className="min-w-0">
                    <div
                      data-team-eyebrow
                      className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--team-brand-green)]"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--team-brand-gold)]" />
                      Team workspace
                    </div>
                    <h1
                      id="team-page-title"
                      className="truncate text-lg font-semibold tracking-tight text-[color:var(--team-text)] sm:text-xl"
                    >
                      {props.title}
                    </h1>
                  </div>
                  {isPending ? (
                    <span
                      aria-hidden="true"
                      className="hidden text-xs font-semibold text-[color:var(--team-text-soft)] sm:inline"
                    >
                      Loading...
                    </span>
                  ) : null}
                  <span
                    className="sr-only"
                    role="status"
                    aria-live="polite"
                    aria-atomic="true"
                  >
                    {isPending ? `Loading ${props.title}` : ""}
                  </span>
                </div>
                {inboxViewport ? (
                  <details ref={accountMenuRef} className="relative shrink-0">
                    <summary
                      aria-label="Account and settings"
                      className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] px-3 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
                    >
                      <IconGear className="h-4 w-4" />
                      <span className="max-w-24 truncate">
                        {props.user?.name || "Settings"}
                      </span>
                      <IconChevronDown className="h-4 w-4" />
                    </summary>
                    <div className="absolute right-0 z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] space-y-3 rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] p-3 shadow-xl">
                      {props.user ? (
                        <div className="border-b border-[color:var(--team-border)] pb-3 text-xs">
                          <p className="font-semibold">{props.user.name}</p>
                          {props.user.email ? (
                            <p className="mt-1 break-all text-[color:var(--team-text-muted)]">
                              {props.user.email}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="space-y-1">
                        {utilityItems.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleNavigate(item.href)}
                            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-[color:var(--team-panel-alt)]"
                          >
                            <span className="[&>svg]:h-4 [&>svg]:w-4">
                              {iconForTab(item.id)}
                            </span>
                            {item.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={handleToggleTheme}
                          aria-label={
                            theme === "dark"
                              ? "Use light theme"
                              : "Use dark theme"
                          }
                          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-[color:var(--team-panel-alt)]"
                        >
                          {theme === "dark" ? (
                            <IconSun className="h-4 w-4" />
                          ) : (
                            <IconMoon className="h-4 w-4" />
                          )}
                          {theme === "dark" ? "Light mode" : "Dark mode"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const query = new URLSearchParams(
                              searchParams.toString(),
                            );
                            query.set("tools", "diagnostics");
                            handleNavigate(`/team/inbox?${query.toString()}`);
                          }}
                          className="min-h-11 w-full rounded-lg px-2 text-left text-sm hover:bg-[color:var(--team-panel-alt)]"
                        >
                          Inbox diagnostics
                        </button>
                        {hasClassic ? (
                          <button
                            type="button"
                            onClick={switchToClassic}
                            disabled={isClassic}
                            className="min-h-11 w-full rounded-lg px-2 text-left text-sm hover:bg-[color:var(--team-panel-alt)]"
                          >
                            Classic layout
                          </button>
                        ) : null}
                      </div>
                      <details className="border-t border-[color:var(--team-border)] pt-3">
                        <summary className="cursor-pointer text-xs font-semibold">
                          Your access
                        </summary>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <AccessPill
                            label="Crew"
                            enabled={
                              props.access.hasCrew || props.access.hasOwner
                            }
                            tone="emerald"
                          />
                          <AccessPill
                            label="Office"
                            enabled={
                              props.access.hasOffice || props.access.hasOwner
                            }
                            tone="sky"
                          />
                          <AccessPill
                            label="Owner"
                            enabled={props.access.hasOwner}
                            tone="primary"
                          />
                        </div>
                      </details>
                    </div>
                  </details>
                ) : (
                  <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                    {utilityItems.map((item) => {
                      const active = item.id === props.activeId;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNavigate(item.href)}
                          aria-label={item.label}
                          className={cn(
                            "hidden min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-2xl border px-3 text-xs font-semibold shadow-sm transition focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)] sm:inline-flex",
                            active
                              ? "border-[color:var(--team-nav-active-border)] bg-[color:var(--team-nav-active-surface)] text-[color:var(--team-nav-active-text)]"
                              : "border-[color:var(--team-border)] bg-[color:var(--team-surface)] text-[color:var(--team-text)] hover:border-[color:var(--team-control-hover-border)] hover:text-[color:var(--team-link)]",
                          )}
                          aria-current={active ? "page" : undefined}
                        >
                          <span className="[&>svg]:h-4 [&>svg]:w-4">
                            {iconForTab(item.id)}
                          </span>
                          <span className="hidden sm:inline">{item.label}</span>
                          {item.id === "partners" ? (
                            <PartnerRequestBadge />
                          ) : null}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={handleToggleTheme}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] px-3 text-xs font-semibold text-[color:var(--team-text)] shadow-sm transition hover:border-[color:var(--team-control-hover-border)] hover:text-[color:var(--team-link)] focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]"
                      aria-label={
                        theme === "dark" ? "Use light theme" : "Use dark theme"
                      }
                    >
                      {theme === "dark" ? (
                        <IconSun className="h-4 w-4" />
                      ) : (
                        <IconMoon className="h-4 w-4" />
                      )}
                      <span className="hidden sm:inline">
                        {theme === "dark" ? "Light" : "Dark"}
                      </span>
                    </button>
                    <div className="hidden items-center gap-2 xl:flex">
                      <AccessPill
                        label="Crew"
                        enabled={props.access.hasCrew || props.access.hasOwner}
                        tone="emerald"
                      />
                      <AccessPill
                        label="Office"
                        enabled={
                          props.access.hasOffice || props.access.hasOwner
                        }
                        tone="sky"
                      />
                      <AccessPill
                        label="Owner"
                        enabled={props.access.hasOwner}
                        tone="primary"
                      />
                    </div>
                    {props.user ? (
                      <div className="hidden min-w-0 max-w-32 text-right text-xs text-[color:var(--team-text-muted)] lg:block xl:max-w-40 2xl:max-w-48">
                        <div
                          title={props.user.name}
                          className="truncate font-semibold text-[color:var(--team-text)]"
                        >
                          {props.user.name}
                        </div>
                        {props.user.email ? (
                          <div title={props.user.email} className="truncate">
                            {props.user.email}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </header>

            <div
              className={cn(
                "flex-1",
                inboxViewport ? "flex min-h-0 flex-col overflow-hidden" : "",
              )}
            >
              <main
                id={TEAM_MAIN_ID}
                tabIndex={-1}
                aria-labelledby="team-page-title"
                aria-busy={isPending}
                className={cn(
                  inboxViewport
                    ? "flex min-h-0 w-full flex-1 flex-col gap-2 overflow-hidden px-2 py-2 focus:outline-none sm:px-4 lg:pb-3"
                    : "w-full space-y-5 px-4 py-5 focus:outline-none sm:space-y-6 sm:px-6 sm:py-8 sm:pb-8",
                  mobileNavItems.length > 0
                    ? "pb-[calc(env(safe-area-inset-bottom,0px)+5.75rem)]"
                    : "pb-5",
                )}
              >
                {props.children}
              </main>
            </div>
          </div>
        </div>

        {mobileNavItems.length > 0 ? (
          <nav
            data-team-bottom-nav
            aria-label="Quick team navigation"
            className="fixed inset-x-0 bottom-0 z-40 border-t border-[color:var(--team-border)] bg-[color:var(--team-surface)] px-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)] pt-2 shadow-[0_-12px_30px_var(--team-card-shadow)] lg:hidden"
          >
            <div
              className="grid gap-1"
              style={{
                gridTemplateColumns: `repeat(${mobileNavItems.length}, minmax(0, 1fr))`,
              }}
            >
              {mobileNavItems.map((item) => {
                const active = item.id === props.activeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.href)}
                    className={cn(
                      "flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl px-0 py-2 text-center text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]",
                      active
                        ? "bg-[color:var(--team-nav-active-surface)] text-[color:var(--team-nav-active-text)] shadow-[0_8px_20px_var(--team-nav-active-shadow)]"
                        : "text-[color:var(--team-text)] hover:bg-[color:var(--team-surface)]",
                    )}
                    aria-current={active ? "page" : undefined}
                  >
                    <span
                      className={cn(
                        "flex h-8 w-8 items-center justify-center rounded-2xl border",
                        active
                          ? "border-[color:var(--team-nav-active-border)] bg-[color:var(--team-nav-active-icon-surface)] text-[color:var(--team-nav-active-icon)]"
                          : "border-[color:var(--team-border)] bg-[color:var(--team-surface)] text-[color:var(--team-text-soft)]",
                      )}
                    >
                      {iconForTab(item.id)}
                    </span>
                    <span className="max-w-full text-xs leading-4">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>
        ) : null}
      </div>

      {mobileOpen ? (
        <div
          id={MOBILE_DRAWER_ID}
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="team-mobile-navigation-title"
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[#0f2536]/50 backdrop-blur-sm"
            onClick={closeMobileNavigation}
          />
          <div
            ref={mobileDrawerRef}
            tabIndex={-1}
            className="team-sidebar-theme absolute inset-y-0 left-0 w-[300px] max-w-[85vw] border-r border-[color:var(--team-border)] bg-[color:var(--team-sidebar-bg)] shadow-2xl focus:outline-none"
          >
            <div className="flex items-center justify-between px-3 py-3">
              <h2
                id="team-mobile-navigation-title"
                className="text-sm font-semibold text-[color:var(--team-text)]"
              >
                Team navigation
              </h2>
              <button
                ref={mobileCloseButtonRef}
                type="button"
                onClick={closeMobileNavigation}
                className="min-h-[44px] rounded-xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] px-3 py-2 text-xs font-semibold text-[color:var(--team-text)] shadow-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--team-focus-ring)]"
                aria-label="Close navigation"
              >
                Close
              </button>
            </div>
            <div className="h-[calc(100dvh-68px)] overscroll-contain overflow-y-auto">
              {renderSidebarContent({ isCollapsed: false, isMobile: true })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
