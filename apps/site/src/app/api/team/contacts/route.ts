import { isStaffDailyWorkflowEnabled } from "../../../../lib/staff-daily-workflow";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { callAdminApiAs } from "@/app/team/lib/api";
import { getSafeRedirectUrl } from "@/app/api/team/redirects";
import { requireTeamPrincipal } from "@/app/api/team/auth";
import {
  buildStoredContactSource,
  parseLeadSourceFormData,
} from "@/app/team/lib/booking-details";

export const dynamic = "force-dynamic";

function buildContactsRedirect(
  request: NextRequest,
  contactId?: string | null,
): URL {
  const url = getSafeRedirectUrl(request, "/team?tab=contacts");
  url.searchParams.set("tab", "contacts");
  if (contactId) url.searchParams.set("created", contactId);
  return url;
}

export async function GET(request: NextRequest): Promise<Response> {
  const quoteSearch = request.nextUrl.searchParams.get("purpose") === "quote";
  const auth = await requireTeamPrincipal(request, {
    permissions: quoteSearch
      ? ["contacts.read", "quotes.write"]
      : "contacts.read",
    permissionMode: "all",
    returnJson: true,
  });
  if (!auth.ok) return auth.response;

  const params = new URLSearchParams();
  if (isStaffDailyWorkflowEnabled()) params.set("scope", "customers");
  if (request.nextUrl.searchParams.get("purpose") === "quote")
    params.set("purpose", "quote");
  if (quoteSearch) params.set("purpose", "quote");
  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  const contactId = request.nextUrl.searchParams.get("contactId")?.trim() ?? "";
  const limit = request.nextUrl.searchParams.get("limit")?.trim() ?? "12";
  if (q) params.set("q", q);
  if (contactId) params.set("contactId", contactId);
  params.set("limit", limit);
  const offset = request.nextUrl.searchParams.get("offset");
  if (offset !== null) params.set("offset", offset);

  const apiResponse = await callAdminApiAs(
    auth.principal,
    `/api/admin/contacts?${params.toString()}`,
    { method: "GET" },
  );
  const text = await apiResponse.text();
  return new NextResponse(text, {
    status: apiResponse.status,
    headers: {
      "Content-Type":
        apiResponse.headers.get("Content-Type") ?? "application/json",
    },
  });
}

export async function POST(request: NextRequest): Promise<Response> {
  const redirectTo = getSafeRedirectUrl(request, "/team?tab=contacts");
  const wantsJson =
    request.headers.get("accept")?.includes("application/json") ?? false;
  function failure(
    message: string,
    status = 400,
    fieldErrors?: Record<string, string>,
    existingContactId?: string | null,
  ) {
    if (wantsJson)
      return NextResponse.json(
        { ok: false, message, fieldErrors, existingContactId },
        { status },
      );
    const response = NextResponse.redirect(
      existingContactId
        ? buildContactsRedirect(request, existingContactId)
        : redirectTo,
      303,
    );
    response.cookies.set({
      name: "myst-flash-error",
      value: message,
      path: "/",
    });
    return response;
  }
  const auth = await requireTeamPrincipal(request, {
    redirectTo,
    permissions: "contacts.write",
    returnJson: wantsJson,
  });

  if (!auth.ok) return auth.response;

  const formData = await request.formData().catch(() => null);
  if (!formData)
    return failure("The contact form could not be read. Please try again.");
  const firstName = formData.get("firstName");
  const lastName = formData.get("lastName");
  const email = formData.get("email");
  const phone = formData.get("phone");
  const pipelineStage = formData.get("pipelineStage");
  const pipelineNotes = formData.get("pipelineNotes");
  const salespersonMemberId = formData.get("salespersonMemberId");
  const addressLine1 = formData.get("addressLine1");
  const city = formData.get("city");
  const state = formData.get("state");
  const postalCode = formData.get("postalCode");

  if (
    typeof firstName !== "string" ||
    typeof lastName !== "string" ||
    firstName.trim().length === 0 ||
    lastName.trim().length === 0
  ) {
    return failure("First and last name are required", 400, {
      ...(typeof firstName !== "string" || !firstName.trim()
        ? { firstName: "Enter a first name" }
        : {}),
      ...(typeof lastName !== "string" || !lastName.trim()
        ? { lastName: "Enter a last name" }
        : {}),
    });
  }

  const sourceResult = parseLeadSourceFormData(formData);
  if (!sourceResult.ok) {
    return failure(sourceResult.error, 400, { sourceType: sourceResult.error });
  }

  const payload: Record<string, unknown> = {
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    email:
      typeof email === "string" && email.trim().length
        ? email.trim()
        : undefined,
    phone:
      typeof phone === "string" && phone.trim().length
        ? phone.trim()
        : undefined,
    source: buildStoredContactSource(sourceResult.value),
    pipelineStage:
      typeof pipelineStage === "string" && pipelineStage.trim().length
        ? pipelineStage.trim()
        : undefined,
    pipelineNotes:
      typeof pipelineNotes === "string" && pipelineNotes.trim().length
        ? pipelineNotes.trim()
        : undefined,
  };

  if (typeof salespersonMemberId === "string") {
    const trimmed = salespersonMemberId.trim();
    payload["salespersonMemberId"] = trimmed.length > 0 ? trimmed : null;
  }

  const hasAddress =
    typeof addressLine1 === "string" &&
    typeof city === "string" &&
    typeof state === "string" &&
    typeof postalCode === "string" &&
    addressLine1.trim().length > 0 &&
    city.trim().length > 0 &&
    state.trim().length > 0 &&
    postalCode.trim().length > 0;

  const anyAddressField =
    (typeof addressLine1 === "string" && addressLine1.trim().length > 0) ||
    (typeof city === "string" && city.trim().length > 0) ||
    (typeof state === "string" && state.trim().length > 0) ||
    (typeof postalCode === "string" && postalCode.trim().length > 0);

  if (anyAddressField && !hasAddress) {
    const fieldErrors: Record<string, string> = {};
    for (const name of ["addressLine1", "city", "state", "postalCode"]) {
      const value = formData.get(name);
      if (typeof value !== "string" || !value.trim())
        fieldErrors[name] = "Complete this address field";
    }
    return failure(
      "If you add an address, include street, city, state, and postal code",
      400,
      fieldErrors,
    );
  }

  if (hasAddress) {
    payload["property"] = {
      addressLine1: addressLine1.trim(),
      city: city.trim(),
      state: state.trim(),
      postalCode: postalCode.trim(),
    };
  }

  const apiResponse = await callAdminApiAs(
    auth.principal,
    "/api/admin/contacts",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  ).catch(() => null);
  if (!apiResponse)
    return failure(
      "Unable to reach Team services. Your entries are still here; please try again.",
      503,
    );

  if (!apiResponse.ok) {
    let message = "Unable to create contact";
    try {
      const data = (await apiResponse.json()) as {
        error?: string;
        existingContact?: {
          id?: string;
          firstName?: string | null;
          lastName?: string | null;
        } | null;
      };
      if (data.error === "contact_already_exists") {
        const existingName =
          `${data.existingContact?.firstName ?? ""} ${data.existingContact?.lastName ?? ""}`.trim();
        message =
          existingName.length > 0
            ? `Contact already exists (${existingName}).`
            : "Contact already exists.";
        const existingId =
          typeof data.existingContact?.id === "string"
            ? data.existingContact.id
            : null;
        return failure(message, 409, undefined, existingId);
      } else if (data.error) {
        message = data.error.replace(/_/g, " ");
      }
    } catch {
      // ignore
    }
    return failure(message, apiResponse.status);
  }

  let createdId: string | null = null;
  try {
    const data = (await apiResponse.json()) as { contact?: { id?: string } };
    if (
      typeof data?.contact?.id === "string" &&
      data.contact.id.trim().length > 0
    ) {
      createdId = data.contact.id.trim();
    }
  } catch {
    createdId = null;
  }

  const destination = buildContactsRedirect(request, createdId);
  const response = wantsJson
    ? NextResponse.json(
        {
          ok: true,
          contactId: createdId,
          redirectTo: destination.pathname + destination.search,
        },
        { status: 201 },
      )
    : NextResponse.redirect(destination, 303);
  response.cookies.set({
    name: "myst-flash",
    value: "Contact created",
    path: "/",
  });
  return response;
}
