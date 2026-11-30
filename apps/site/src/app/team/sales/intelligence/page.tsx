import type { Route } from "next";
import { redirect } from "next/navigation";
import { teamLoginHref } from "@myst-os/sdk";
import {
  resolveTeamPrincipalResultFromCookies,
  requireVerifiedTeamPrincipal,
  teamPermissionMatches,
} from "@/lib/team-principal";
import TeamPage from "../../page";
import { callAdminApiAs } from "../../lib/api";
import { IntelligenceWorkspace } from "./Workspace";
import type { Workspace } from "./types";
import "./intelligence.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Lead Intelligence | Stonegate",
  robots: { index: false, follow: false },
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ opportunity?: string }>;
}) {
  const p = await searchParams;
  const suffix = p.opportunity
    ? `?opportunity=${encodeURIComponent(p.opportunity)}`
    : "";
  const path = "/team/sales/intelligence" + suffix;
  const verification = await resolveTeamPrincipalResultFromCookies();
  if (verification.kind === "invalid") redirect(teamLoginHref(path) as Route);
  const principal = requireVerifiedTeamPrincipal(verification);
  if (
    !principal.permissions.some((permission) =>
      teamPermissionMatches(permission, "sales.read"),
    )
  )
    redirect("/team");
  const r = await callAdminApiAs(
    principal,
    "/api/admin/lead-intelligence" + suffix,
  ).catch(() => null);
  const content = r?.ok ? (
    <div className="intelligence">
      <IntelligenceWorkspace initial={(await r.json()) as Workspace} />
    </div>
  ) : (
    <section className="p-6">
      <h1 className="text-2xl">Lead Intelligence is unavailable</h1>
      <p>Refresh after checking the API and database migration.</p>
    </section>
  );
  return (
    <TeamPage
      requestedPath={path}
      searchParams={Promise.resolve({
        tab: "lead-intelligence",
        _canonical: "1",
      })}
      workspaceTitle="Lead Intelligence"
      workspaceContent={content}
    />
  );
}
