import type { ReactNode } from "react";
import TeamPage from "../../page";
import Link from "next/link";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { teamLoginHref } from "@myst-os/sdk";
import {
  resolveTeamPrincipalResultFromCookies,
  requireVerifiedTeamPrincipal,
} from "@/lib/team-principal";
import { callAdminApiAs } from "../../lib/api";
import { IntegrationControl } from "./Controls";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Agent connections | Stonegate",
  robots: { index: false, follow: false },
};
type Integration = {
  id: string;
  name: string;
  tools: string[];
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
};
type Operation = {
  id: string;
  name: string;
  tool: string;
  payload: unknown;
  payload_hash: string;
  status: string;
  expires_at: string;
  result: unknown;
  presentation?: {
    title: string;
    subject: string;
    summary: string;
    changes: Array<{ label: string; value: string }>;
    requiresDetails: boolean;
  };
};
function IntegrationFrame({ children }: { children: ReactNode }) {
  return (
    <TeamPage
      requestedPath="/team/tools/integrations"
      searchParams={Promise.resolve({ tab: "chat", _canonical: "1" })}
      workspaceTitle="Agent connections"
      workspaceContent={children}
    />
  );
}
export default async function IntegrationPage() {
  const verification = await resolveTeamPrincipalResultFromCookies();
  if (verification.kind === "invalid")
    redirect(teamLoginHref("/team/tools/integrations") as Route);
  const principal = requireVerifiedTeamPrincipal(verification);
  if (principal.roleSlug !== "owner") redirect("/team");
  const response = await callAdminApiAs(
    principal,
    "/api/admin/agent-integrations",
  );
  if (!response.ok)
    return (
      <IntegrationFrame>
        <section className="mx-auto max-w-4xl space-y-4">
          <Link href="/team/tools/agent">← Agent</Link>
          <h1 className="mt-6 text-2xl font-semibold">
            Agent connections are unavailable
          </h1>
          <p className="mt-3">
            Connections could not be loaded. Refresh the page to try again.
          </p>
        </section>
      </IntegrationFrame>
    );
  const data = (await response.json()) as {
    integrations: Integration[];
    operations: Operation[];
    activity: {
      tool: string;
      outcome: string;
      name: string;
      created_at: string;
    }[];
  };
  return (
    <IntegrationFrame>
      <section className="text-[color:var(--team-text)]">
        <div className="mx-auto max-w-5xl space-y-8">
          <Link
            href="/team/tools/agent"
            className="text-sm font-medium text-[color:var(--team-text-muted)]"
          >
            ← Agent
          </Link>
          <header>
            <h1 className="text-3xl font-semibold tracking-tight">
              Agent connections
            </h1>
            <p className="mt-3 max-w-3xl text-[color:var(--team-text-muted)]">
              Connect your agent to customer history and sales operations.
              Review proposed actions here. Approving access does not launch a
              campaign.
            </p>
          </header>
          <section className="rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] p-6">
            <h2 className="mb-4 text-lg font-semibold">Connect an agent</h2>
            <p className="mb-5 text-sm text-[color:var(--team-text-muted)]">
              Let an agent help with customer records and sales. You review
              messages and sensitive changes before they run. Connections expire
              after 30 days and you can revoke access at any time. Enable
              payment confirmations and job completion separately below.
            </p>
            <IntegrationControl action="create" />
          </section>
          <section className="space-y-3">
            <h2 className="text-xl font-semibold">Connections</h2>
            {data.integrations.length === 0 && <p>No connections yet.</p>}
            {data.integrations.map((i) => (
              <article
                key={i.id}
                className="rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] p-5"
              >
                <h3 className="font-semibold">{i.name}</h3>
                <p className="my-2 text-sm text-[color:var(--team-text-muted)]">
                  {i.revoked_at
                    ? "Revoked"
                    : new Date(i.expires_at) < new Date()
                      ? "Expired"
                      : "Active"}{" "}
                  · {i.tools.length} capabilities · expires{" "}
                  {new Date(i.expires_at).toLocaleDateString("en-US", {
                    timeZone: "America/New_York",
                  })}
                </p>
                {!i.revoked_at && (
                  <IntegrationControl action="revoke" id={i.id} />
                )}
                {!i.revoked_at && new Date(i.expires_at) > new Date() && (
                  <div className="mt-4">
                    <p className="mb-3 text-sm text-[color:var(--team-text-muted)]">
                      Allow this connection to complete jobs and record payments
                      you confirm were already received. These actions cannot
                      charge a customer. Existing review and payroll protections
                      apply.
                    </p>
                    <IntegrationControl
                      action={
                        i.tools.includes("appointment_confirm_payment")
                          ? "disable_financial_actions"
                          : "enable_financial_actions"
                      }
                      id={i.id}
                    />
                  </div>
                )}
                {!i.revoked_at &&
                  new Date(i.expires_at) > new Date() &&
                  !i.tools.includes("promotional_sms_release") && (
                    <div className="mt-4">
                      <p className="mb-3 text-sm text-[color:var(--team-text-muted)]">
                        Let this agent prepare and send promotional texts to
                        individual customers. You must approve each text before
                        it is sent.
                      </p>
                      <IntegrationControl
                        action="enable_individual_sms"
                        id={i.id}
                      />
                    </div>
                  )}
              </article>
            ))}
          </section>
          <section className="space-y-3">
            <h2 className="text-xl font-semibold">
              Action review and receipts
            </h2>
            <p className="text-sm text-[color:var(--team-text-muted)]">
              Check who is affected and what will change before approving.
              Revoking access stops future actions, but cannot recall messages
              or changes already submitted.
            </p>
            {data.operations.length === 0 && <p>No proposed actions.</p>}
            {data.operations.map((o) => (
              <article
                key={o.id}
                className="rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)] p-5"
              >
                <h3 className="font-semibold">
                  {o.presentation?.title ?? "Review proposed action"}
                </h3>
                <p className="my-2 text-sm">
                  Connection: {o.name} · {o.status.replaceAll("_", " ")} ·
                  expires{" "}
                  {new Date(o.expires_at).toLocaleString("en-US", {
                    timeZone: "America/New_York",
                  })}{" "}
                  Eastern
                </p>
                {o.presentation ? (
                  <div className="space-y-3">
                    <p className="font-medium">{o.presentation.subject}</p>
                    <p className="text-sm">{o.presentation.summary}</p>
                    <dl className="grid gap-2 sm:grid-cols-2">
                      {o.presentation.changes.map((change) => (
                        <div
                          key={change.label}
                          className="min-w-0 rounded-xl bg-[color:var(--team-surface-muted)] p-3"
                        >
                          <dt className="text-xs font-semibold text-[color:var(--team-text-muted)]">
                            {change.label}
                          </dt>
                          <dd className="mt-1 whitespace-pre-wrap break-words text-sm">
                            {change.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ) : (
                  <p className="text-sm">
                    A summary is unavailable. Review the complete action details
                    before approving.
                  </p>
                )}
                <details
                  className="mt-3"
                  open={!o.presentation || o.presentation.requiresDetails}
                >
                  <summary className="cursor-pointer py-2 text-sm font-semibold">
                    Technical details
                  </summary>
                  <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-[color:var(--team-surface-muted)] p-4 text-xs">
                    {JSON.stringify(o.payload, null, 2)}
                  </pre>
                </details>
                {o.status === "pending" &&
                  new Date(o.expires_at) > new Date() && (
                    <div className="mt-4 flex flex-wrap gap-3">
                      <IntegrationControl
                        action="approve"
                        id={o.id}
                        payloadHash={o.payload_hash}
                      />
                      <IntegrationControl
                        action="reject"
                        id={o.id}
                        payloadHash={o.payload_hash}
                      />
                    </div>
                  )}
                {o.result != null && (
                  <details className="mt-3">
                    <summary>Result</summary>
                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
                      {JSON.stringify(o.result, null, 2)}
                    </pre>
                  </details>
                )}
              </article>
            ))}
          </section>
          <section>
            <h2 className="mb-3 text-xl font-semibold">Recent activity</h2>
            <div className="overflow-auto rounded-2xl border border-[color:var(--team-border)] bg-[color:var(--team-surface)]">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-3">Connection</th>
                    <th className="p-3">Tool</th>
                    <th className="p-3">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {data.activity.map((e, n) => (
                    <tr key={n} className="border-t border-slate-100">
                      <td className="p-3">{e.name}</td>
                      <td className="p-3">{e.tool}</td>
                      <td className="p-3">{e.outcome}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </section>
    </IntegrationFrame>
  );
}
