import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission, resolvePermissionContext } from "@/lib/permissions";
import { intelligenceAtomic } from "@/lib/lead-intelligence/http";
import { inTransaction } from "@/lib/lead-intelligence/db";
import {
  workspace,
  serviceContext,
  searchProspects,
  saveSettings,
  source,
  updateOpportunity,
  prospect,
  recover,
  settingsSchema,
  sourceSchema,
  reviewSchema,
  prospectSchema,
  recoverySchema,
} from "@/lib/lead-intelligence/service";
export const dynamic = "force-dynamic";
// Commands are validated again by the domain schemas, which are discoverable in MCP.
export const CommandSchema = z.discriminatedUnion("operation", [
  settingsSchema.extend({ operation: z.literal("settings") }),
  sourceSchema.extend({ operation: z.literal("source") }),
  reviewSchema.extend({ operation: z.literal("review") }),
  prospectSchema.extend({ operation: z.literal("prospect") }),
  recoverySchema.extend({ operation: z.literal("recover") }),
]);
export async function GET(request: NextRequest) {
  const denied = await requirePermission(request, "sales.read");
  if (denied) return denied;
  const c = serviceContext(await resolvePermissionContext(request));
  const params = request.nextUrl.searchParams;
  const page = z.coerce
    .number()
    .int()
    .min(1)
    .max(100000)
    .safeParse(params.get("page") || 1);
  const selected = z
    .string()
    .uuid()
    .optional()
    .safeParse(params.get("opportunity") || undefined);
  if (!page.success || !selected.success)
    return NextResponse.json(
      { error: "Invalid page or opportunity" },
      { status: 422 },
    );
  try {
    return NextResponse.json(
      params.has("search")
        ? {
            prospects: await searchProspects(
              c,
              (params.get("search") || "").slice(0, 120),
            ),
          }
        : await workspace(
            c,
            page.data,
            (params.get("filter") || "active").slice(0, 30),
            selected.data,
          ),
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "Lead Intelligence is unavailable. Check migration and API health.",
      },
      { status: 503 },
    );
  }
}
export async function POST(request: NextRequest) {
  return intelligenceAtomic(request, {
    schema: CommandSchema,
    action: "updated",
    permission: "sales.write",
    work: async (tx, input) =>
      inTransaction(tx, async () => {
        const c = serviceContext(await resolvePermissionContext(request));
        switch (input.operation) {
          case "settings":
            await saveSettings(c, input);
            return { saved: true };
          case "source":
            await source(c, input);
            return { saved: true };
          case "review":
            await updateOpportunity(c, input);
            return { saved: true };
          case "prospect":
            return prospect(c, input);
          case "recover":
            return recover(c, input);
        }
      }),
  });
}
