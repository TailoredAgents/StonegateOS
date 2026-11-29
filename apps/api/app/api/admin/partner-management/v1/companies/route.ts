import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { requirePermission } from "@/lib/permissions";
import { getVerifiedRequestActor } from "@/lib/verified-actor-context";
import {
  CompanyWriteSchema,
  companyDirectory,
  companyActivity,
  writeCompany,
} from "@/lib/company-workspace";
import { readBoundedJsonRequest } from "@/lib/bounded-json-request";
import {
  beginTeamMutation,
  TeamMutationFailure,
  teamMutationExceptionResponse,
  teamMutationResultResponse,
  teamMutationSuccessResult,
} from "@/lib/team-mutation";
import {
  claimTeamMutationIdempotency,
  completeTeamMutationIdempotency,
  settleTeamMutationIdempotencyFailure,
  teamMutationIdempotencyReplayResponse,
  type TeamMutationIdempotencyClaim,
} from "@/lib/team-mutation-idempotency";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest) {
  const denied = await requirePermission(request, "partners.accounts.read");
  if (denied) return denied;
  const memberId = getVerifiedRequestActor(request)?.id;
  if (!memberId)
    return NextResponse.json(
      { error: "Sign in to view companies." },
      { status: 401, headers },
    );
  const params = request.nextUrl.searchParams;
  const accountId = params.get("accountId") || undefined;
  if (accountId && !z.string().uuid().safeParse(accountId).success)
    return NextResponse.json(
      { error: "Invalid company." },
      { status: 422, headers },
    );
  try {
    const result = await companyDirectory(memberId, {
      q: (params.get("q") ?? "").trim().slice(0, 160),
      accountId,
      archived: params.get("archived") === "1",
      offset: Number(params.get("offset")) || 0,
    });
    if (accountId && !result.items.length)
      return NextResponse.json(
        { error: "Company not found." },
        { status: 404, headers },
      );
    const activity = accountId ? await companyActivity(accountId) : undefined;
    return NextResponse.json({ ok: true, ...result, ...activity }, { headers });
  } catch {
    return NextResponse.json(
      { error: "Companies could not be loaded. Please retry." },
      { status: 503, headers },
    );
  }
}
export async function POST(request: NextRequest) {
  // Establish session and CSRF boundary before inspecting the requested operation.
  const boundary = await beginTeamMutation(request, {
    principalTypes: ["human"],
    requiredPermissions: ["partners.accounts.read"],
    risk: "normal",
    requiresIdempotency: true,
    auditAction: "company.workspace",
  });
  if (!boundary.ok) return boundary.response;
  const mutation = boundary.mutation;
  let claim: TeamMutationIdempotencyClaim | null = null;
  try {
    const parsed = CompanyWriteSchema.safeParse(
      await readBoundedJsonRequest(request, {
        maximumBytes: 32768,
        deadlineMs: 10000,
        rejectDuplicateObjectKeys: true,
      }),
    );
    if (!parsed.success)
      throw new TeamMutationFailure("invalid", "Check the company details.");
    const input = parsed.data;
    if (input.action !== "followup") {
      const denied = await requirePermission(
        request,
        "partners.accounts.manage",
      );
      if (denied) return denied;
    }
    if (
      input.action === "contact" ||
      input.contactId ||
      input.phone ||
      input.email ||
      input.contactName
    ) {
      const denied = await requirePermission(request, "contacts.write");
      if (denied) return denied;
    }
    const db = getDb();
    const claimed = await claimTeamMutationIdempotency(db, mutation, {
      route: "POST /api/admin/partner-management/v1/companies",
      entityType: "partner_account",
      entityId: input.accountId ?? "new",
      payload: input,
    });
    if (claimed.kind === "replay")
      return teamMutationIdempotencyReplayResponse(claimed.replay);
    claim = claimed.claim;
    const result = await db.transaction(async (tx) => {
      const data = await writeCompany(
        tx,
        mutation.actor.id!,
        input,
        mutation.expectedVersion,
      );
      const audit = await mutation.audit.insertSuccess(tx, {
        entityType: "partner_account",
        entityId: data.accountId,
        metadata: {
          operation: input.action,
          personal: input.action === "followup",
        },
      });
      const success = teamMutationSuccessResult(mutation, data, {
        auditEventId: audit.auditEventId,
        committedAt: audit.committedAt,
        entityType: "partner_account",
        entityId: data.accountId,
        version: String(data.revision),
      });
      await completeTeamMutationIdempotency(
        tx,
        mutation,
        claimed.claim,
        success,
        200,
      );
      return success;
    });
    return teamMutationResultResponse(
      result,
      200,
      mutation.correlationId,
      headers,
    );
  } catch (error) {
    if (claim)
      await settleTeamMutationIdempotencyFailure(
        getDb(),
        mutation,
        claim,
        error,
      ).catch(() => undefined);
    return teamMutationExceptionResponse(error, mutation);
  }
}
