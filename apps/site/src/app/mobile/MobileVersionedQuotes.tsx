import { NavigationLink as Link } from "@/components/NavigationLink";
import { requireCurrentTeamPrincipal } from "@/lib/team-principal";
import { hasTeamPermissionValue } from "@/lib/team-permissions";
import { quoteWorkspaceHref } from "../team/quotes-workspace";

/** Keep the enabled quote engine and its permission checks inside the mobile shell. */
export async function MobileVersionedQuotes({ mode }: { mode?: string }) {
  const principal = await requireCurrentTeamPrincipal();
  const canCreate = hasTeamPermissionValue(
    principal.permissions,
    "quotes.write",
  );
  const creating = mode === "create" && canCreate;
  const returnTo = "/mobile?screen=quotes";
  const content = creating
    ? await (
        await import("../team/components/QuoteV2BuilderSection")
      ).QuoteV2BuilderSection({ principal, returnTo })
    : await (
        await import("../team/components/QuotesSection")
      ).QuotesSection({ returnTo });
  return (
    <div className="team-theme-dark min-w-0 space-y-4">
      <nav aria-label="Quote workspace" className="flex flex-wrap gap-2">
        <Link
          href={quoteWorkspaceHref("manage", { returnTo })}
          aria-current={!creating ? "page" : undefined}
          className="rounded-lg border border-white/20 px-4 py-3"
        >
          Manage quotes
        </Link>
        {canCreate ? (
          <Link
            href={quoteWorkspaceHref("create", { returnTo })}
            aria-current={creating ? "page" : undefined}
            className="rounded-lg border border-white/20 px-4 py-3"
          >
            Create quote
          </Link>
        ) : null}
      </nav>
      {content}
    </div>
  );
}
