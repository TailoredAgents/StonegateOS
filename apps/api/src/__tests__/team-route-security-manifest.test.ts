import fs from "node:fs";
import path from "node:path";
import {
  buildTeamRouteSecurityContract,
  routeIsInTeamSecurityScope,
  TEAM_ROUTE_HTTP_METHODS,
  TEAM_ROUTE_SECURITY_EXEMPTIONS,
  TEAM_ROUTE_SECURITY_MIGRATION_BACKLOG,
  TEAM_ROUTE_SECURITY_ROOTS,
  type TeamRouteHttpMethod,
} from "@/lib/team-route-security-manifest";

type RouteMethodSource = {
  route: string;
  method: TeamRouteHttpMethod;
  fileSource: string;
  methodSource: string;
};

const API_ROOT = path.resolve(process.cwd());
const ROUTE_EXPORT_PATTERN = new RegExp(
  `export\\s+async\\s+function\\s+(${TEAM_ROUTE_HTTP_METHODS.join("|")})\\s*\\(`,
  "gu",
);
const PERMISSION_LITERAL_PATTERN =
  /["']([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+)["']/gu;

function listRouteFiles(root: string): string[] {
  const absoluteRoot = path.resolve(API_ROOT, root);
  const stat = fs.statSync(absoluteRoot);
  if (stat.isFile()) return [root];

  const routes: string[] = [];
  const visit = (absoluteDirectory: string): void => {
    for (const entry of fs.readdirSync(absoluteDirectory, {
      withFileTypes: true,
    })) {
      const absolutePath = path.join(absoluteDirectory, entry.name);
      if (entry.isDirectory()) {
        visit(absolutePath);
      } else if (entry.name === "route.ts") {
        routes.push(
          path.relative(API_ROOT, absolutePath).replaceAll("\\", "/"),
        );
      }
    }
  };
  visit(absoluteRoot);
  return routes.sort();
}

function readRouteMethods(route: string): RouteMethodSource[] {
  const fileSource = fs.readFileSync(path.resolve(API_ROOT, route), "utf8");
  const matches = [...fileSource.matchAll(ROUTE_EXPORT_PATTERN)];
  return matches.map((match, index) => ({
    route,
    method: match[1] as TeamRouteHttpMethod,
    fileSource,
    methodSource: fileSource.slice(
      match.index,
      matches[index + 1]?.index ?? fileSource.length,
    ),
  }));
}

function requirePermissionCalls(source: string): string[] {
  return functionCalls(source, "requirePermission(");
}

function functionCalls(source: string, marker: string): string[] {
  const calls: string[] = [];
  let searchIndex = 0;
  while (searchIndex < source.length) {
    const start = source.indexOf(marker, searchIndex);
    if (start < 0) break;
    let depth = 1;
    let index = start + marker.length;
    let quote: '"' | "'" | "`" | null = null;
    let escaped = false;
    for (; index < source.length && depth > 0; index += 1) {
      const character = source[index];
      if (quote) {
        if (escaped) {
          escaped = false;
        } else if (character === "\\") {
          escaped = true;
        } else if (character === quote) {
          quote = null;
        }
        continue;
      }
      if (character === '"' || character === "'" || character === "`") {
        quote = character;
      } else if (character === "(") {
        depth += 1;
      } else if (character === ")") {
        depth -= 1;
      }
    }
    calls.push(source.slice(start, index));
    searchIndex = index;
  }
  return calls;
}

function mutationBoundaryPermissions(source: string): string[] {
  return [
    ...new Set(
      functionCalls(source, "beginTeamMutation(").flatMap((call) => {
        const required =
          /requiredPermissions\s*:\s*\[([^\]]*)\]/u.exec(call)?.[1] ?? "";
        return [...required.matchAll(PERMISSION_LITERAL_PATTERN)].map(
          (match) => match[1],
        );
      }),
    ),
  ];
}

function permissionLiterals(source: string): string[] {
  return [
    ...new Set(
      requirePermissionCalls(source).flatMap((call) =>
        [...call.matchAll(PERMISSION_LITERAL_PATTERN)].map((match) => match[1]),
      ),
    ),
  ];
}

function helperDefinitionsWithPermission(fileSource: string): Array<{
  name: string;
  source: string;
  permissions: string[];
}> {
  const functionPattern = /(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)\s*\(/gu;
  const definitions = [...fileSource.matchAll(functionPattern)];
  return definitions.flatMap((match, index) => {
    const source = fileSource.slice(
      match.index,
      definitions[index + 1]?.index ?? fileSource.length,
    );
    const permissionIndex = source.indexOf("requirePermission(");
    if (permissionIndex < 0) return [];
    return [
      {
        name: match[1],
        source,
        permissions: permissionLiterals(source.slice(permissionIndex)),
      },
    ];
  });
}

/** Verify imported guards rather than exempting these routes from the inventory. */
function partnerDelegatedGuard(routeMethod: RouteMethodSource): {
  index: number;
  permissions: string[];
  verify: () => void;
} | null {
  const prefix = "app/api/admin/partner-management/v1/";
  const routeKey = `${routeMethod.method} ${routeMethod.route}`;
  if (routeKey === `GET ${prefix}service-requests/route.ts`) {
    const permissions = ["partners.accounts.read", "appointments.read"];
    const index = routeMethod.methodSource.indexOf("requirePermission(");
    return {
      index,
      permissions,
      verify: () => {
        expect(index).toBeGreaterThanOrEqual(0);
        expect(routeMethod.methodSource).toContain(
          "for (const permission of [",
        );
        for (const permission of permissions)
          expect(routeMethod.methodSource).toContain(`"${permission}"`);
        expect(routeMethod.methodSource).toContain(
          "const denied = await requirePermission(request, permission)",
        );
        expect(routeMethod.methodSource).toContain(
          "if (denied) return denied;",
        );
        expect(index).toBeLessThan(
          routeMethod.methodSource.indexOf(
            "listPartnerServiceReviews(request.nextUrl.searchParams)",
          ),
        );
      },
    };
  }

  const relationshipOperations: Record<
    string,
    {
      helper:
        | "getPartnerRelationshipContext"
        | "handlePartnerRelationshipWrite";
      kind?: "create" | "invite" | "workflow" | "resend" | "revoke" | "enable";
      permissions: string[];
    }
  > = {
    [`POST ${prefix}accounts/route.ts`]: {
      helper: "handlePartnerRelationshipWrite",
      kind: "create",
      permissions: ["partners.accounts.manage", "partners.invitations.send"],
    },
    [`POST ${prefix}accounts/[accountId]/enable/route.ts`]: {
      helper: "handlePartnerRelationshipWrite",
      kind: "enable",
      permissions: ["partners.accounts.manage"],
    },
    [`GET ${prefix}accounts/[accountId]/workflow/route.ts`]: {
      helper: "getPartnerRelationshipContext",
      permissions: ["partners.accounts.read"],
    },
    [`POST ${prefix}accounts/[accountId]/workflow/route.ts`]: {
      helper: "handlePartnerRelationshipWrite",
      kind: "workflow",
      permissions: ["partners.accounts.manage"],
    },
    [`POST ${prefix}invitations/route.ts`]: {
      helper: "handlePartnerRelationshipWrite",
      kind: "invite",
      permissions: ["partners.invitations.send"],
    },
    [`POST ${prefix}invitations/resend/route.ts`]: {
      helper: "handlePartnerRelationshipWrite",
      kind: "resend",
      permissions: ["partners.invitations.send"],
    },
    [`POST ${prefix}invitations/revoke/route.ts`]: {
      helper: "handlePartnerRelationshipWrite",
      kind: "revoke",
      permissions: ["partners.invitations.revoke"],
    },
  };
  const relationship = relationshipOperations[routeKey];
  if (relationship) {
    const helperSource = fs.readFileSync(
      path.resolve(
        API_ROOT,
        "src/lib/partner-relationship-management-route.ts",
      ),
      "utf8",
    );
    const helperStart = helperSource.indexOf(
      `function ${relationship.helper}(`,
    );
    const helperRest = helperSource.slice(helperStart);
    const nextHelper = /\nexport (?:async )?function /u.exec(helperRest);
    const helper = helperRest.slice(0, nextHelper?.index ?? helperRest.length);
    const index = routeMethod.methodSource.indexOf(`${relationship.helper}(`);
    return {
      index,
      permissions: relationship.permissions,
      verify: () => {
        expect(helperStart).toBeGreaterThanOrEqual(0);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(routeMethod.fileSource).toContain(
          'from "@/lib/partner-relationship-management-route"',
        );
        expect(routeMethod.methodSource.slice(0, index)).not.toMatch(
          /\brequest\.(?:arrayBuffer|formData|json|text)\s*\(|\b(?:fetch|getDb)\s*\(/u,
        );
        for (const permission of relationship.permissions)
          expect(helper).toContain(`"${permission}"`);

        if (relationship.kind) {
          expect(routeMethod.methodSource).toContain(`"${relationship.kind}"`);
          const guardIndex = helper.indexOf("beginTeamMutation(");
          expect(guardIndex).toBeGreaterThanOrEqual(0);
          expect(guardIndex).toBeLessThan(helper.indexOf("getDb()"));
          expect(guardIndex).toBeLessThan(
            helper.indexOf("readBoundedJsonRequest("),
          );
          expect(helper).toContain('principalTypes: ["human"]');
          expect(helper).toContain("requiresIdempotency: true");
          expect(helper).toContain(
            "if (!boundary.ok) return boundary.response;",
          );
        } else {
          const guardIndex = helper.indexOf("requirePermission(");
          expect(guardIndex).toBeGreaterThanOrEqual(0);
          expect(guardIndex).toBeLessThan(helper.indexOf("getDb()"));
          expect(helper).toContain("if (denied) return denied;");
        }
      },
    };
  }

  const structuredRoutes: Record<
    string,
    { helper: string; file: string; operation?: string; permissions: string[] }
  > = {
    [`GET ${prefix}accounts/[accountId]/service-rates/route.ts`]: {
      helper: "getPartnerServiceRates",
      file: "partner-structured-rates-route",
      permissions: ["partners.accounts.read", "partners.commercial.read"],
    },
    [`PATCH ${prefix}accounts/[accountId]/service-rates/route.ts`]: {
      helper: "mutatePartnerServiceRates",
      file: "partner-structured-rates-route",
      permissions: ["partners.rates", "partners.accounts.manage"],
    },
    ...Object.fromEntries(
      [
        ["POST", "price", "price"],
        ["POST", "visits", "visit"],
        ["PATCH", "visits/[visitId]", "visit_status"],
        ["POST", "visits/[visitId]/schedule", "visit_reschedule"],
      ].map(([method, path, operation]) => [
        `${method} ${prefix}service-requests/[jobId]/${path}/route.ts`,
        {
          helper: "partnerMultiServiceMutationRoute",
          file: "partner-multi-service-route",
          operation,
          permissions: [
            "partners.accounts.read",
            "appointments.read",
            operation === "price"
              ? "partners.commercial.manage"
              : "appointments.update",
          ],
        },
      ]),
    ),
  };
  const structured =
    structuredRoutes[`${routeMethod.method} ${routeMethod.route}`];
  if (structured) {
    const helperFile = fs.readFileSync(
      path.resolve(API_ROOT, `src/lib/${structured.file}.ts`),
      "utf8",
    );
    const start = helperFile.indexOf(`function ${structured.helper}(`);
    const rest = helperFile.slice(start);
    const next = /\n(?:export )?(?:async )?function /u.exec(rest);
    const helper = rest.slice(0, next?.index ?? rest.length);
    const read = routeMethod.method === "GET";
    const marker = read ? "requirePermission(" : "beginTeamMutation(";
    return {
      index: routeMethod.methodSource.indexOf(`${structured.helper}(`),
      permissions: structured.permissions,
      verify: () => {
        expect(start).toBeGreaterThanOrEqual(0);
        expect(routeMethod.fileSource).toContain(
          `from "@/lib/${structured.file}"`,
        );
        const signature = structured.operation
          ? `context: { params: Promise<{ jobId?: string${structured.operation.startsWith("visit_") ? "; visitId?: string" : ""} }> }, )`
          : "context: Context, ): Promise<Response>";
        const argumentsText = structured.operation
          ? `request, context, "${structured.operation}"`
          : "request, (await context.params).accountId";
        expect(routeMethod.methodSource.replace(/\s+/gu, " ").trim()).toBe(
          `export async function ${routeMethod.method}( request: NextRequest, ${signature} { return ${structured.helper}(${argumentsText}); }`,
        );
        const guardIndex = helper.indexOf(marker);
        expect(guardIndex).toBeGreaterThanOrEqual(0);
        expect(
          helper.slice(0, guardIndex).replace(/await\s*$/u, ""),
        ).not.toMatch(/\bawait\b/u);
        expect(guardIndex).toBeLessThan(firstSensitiveBoundary(helper)!);
        for (const permission of structured.permissions)
          expect(helper).toContain(`"${permission}"`);
        expect(helper).toContain(
          read
            ? "if (denied) return denied;"
            : "if (!boundary.ok) return boundary.response;",
        );
        if (read) expect(helper).toContain('{ mode: "all" }');
        else {
          expect(helper).toContain('principalTypes: ["human"]');
          expect(helper).toContain("requiresIdempotency: true");
          expect(helper).toContain("claimTeamMutationIdempotency(");
          expect(helper).toContain("completeTeamMutationIdempotency(");
          expect(helper).toContain("mutation.audit.insertSuccess(");
          if (structured.operation) {
            expect(helper).toContain("mutation.expectedVersion");
            expect(helper).toContain(
              'risk: operation === "price" ? "financial" : "external"',
            );
            expect(helper).toContain("maxAuthenticationAgeSeconds: 15 * 60");
          } else {
            expect(helper).toContain('risk: "financial"');
            const writer = fs.readFileSync(
              path.resolve(API_ROOT, "src/lib/partner-structured-rates.ts"),
              "utf8",
            );
            expect(helper).toContain("savePartnerServiceRates(");
            expect(writer).toContain(
              "assertTeamMutationExpectedVersion(mutation, account.portalRateRevision)",
            );
          }
        }
      },
    };
  }
  const delegates: Record<string, string> = {
    [`GET ${prefix}request-inbox/route.ts`]: "listPartnerRequestInbox",
    [`GET ${prefix}request-inbox/[kind]/[requestId]/route.ts`]:
      "getPartnerRequestInboxItem",
    [`GET ${prefix}service-requests/[jobId]/arrival-preview/route.ts`]:
      "partnerInboxCanAct",
    [`POST ${prefix}owner-alerts/groups/[groupId]/opened/route.ts`]:
      "group_opened",
    [`POST ${prefix}owner-alerts/requests/[bookingId]/opened/route.ts`]:
      "request_opened",
  };
  const delegate = delegates[`${routeMethod.method} ${routeMethod.route}`];
  if (!delegate) return null;
  const opened = delegate.endsWith("_opened");
  const helperSource = fs.readFileSync(
    path.resolve(
      API_ROOT,
      opened
        ? "src/lib/partner-owner-alert-routes.ts"
        : "src/lib/partner-request-inbox.ts",
    ),
    "utf8",
  );
  const compact = (source: string) => source.replace(/\s+/gu, " ").trim();
  const namedFunction = (name: string) => {
    const start = helperSource.indexOf(`function ${name}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = helperSource.slice(start);
    const next = /\n(?:export )?(?:async )?function /u.exec(rest);
    return rest.slice(0, next?.index ?? rest.length);
  };
  const permissions = opened
    ? mutationBoundaryPermissions(namedFunction("mutateOwnerAlerts"))
    : [
        "partners.accounts.read",
        "appointments.read",
        ...(delegate === "partnerInboxCanAct"
          ? ["appointments.update"]
          : [
              "partners.cancellation_requests.read",
              "partners.change_requests.read",
              "partners.billing_disputes.read",
            ]),
      ];
  const index = routeMethod.methodSource.indexOf(
    `${opened ? "mutateOwnerAlerts" : delegate}(`,
  );
  return {
    index,
    permissions,
    verify: () => {
      const method = routeMethod.methodSource;
      expect(index).toBeGreaterThanOrEqual(0);
      if (opened) {
        expect(routeMethod.fileSource).toContain(
          'from "@/lib/partner-owner-alert-routes"',
        );
        const parameter = delegate === "group_opened" ? "groupId" : "bookingId";
        // Resolving routing syntax is safe; no body parsing or I/O may occur here.
        expect(compact(method)).toBe(
          `export async function POST( request: NextRequest, context: { params: Promise<{ ${parameter}?: string }> }, ) { return mutateOwnerAlerts( request, "${delegate}", (await context.params).${parameter}, ); }`,
        );
        const helper = namedFunction("mutateOwnerAlerts");
        const guardIndex = helper.indexOf("beginTeamMutation(");
        expect(guardIndex).toBeGreaterThanOrEqual(0);
        expect(
          helper.slice(0, guardIndex).replace(/await\s*$/u, ""),
        ).not.toMatch(/\bawait\b/u);
        expect(guardIndex).toBeLessThan(firstSensitiveBoundary(helper)!);
        expect(mutationBoundaryPermissions(helper)).toEqual([
          "partners.accounts.read",
          "appointments.read",
        ]);
        expect(helper).toContain('principalTypes: ["human"]');
        const ownerGuard = helper.indexOf(
          'if (mutation.actor.role !== "owner")',
        );
        expect(ownerGuard).toBeGreaterThan(guardIndex);
        expect(ownerGuard).toBeLessThan(helper.indexOf("getDb()"));
        expect(ownerGuard).toBeLessThan(
          helper.indexOf("readBoundedJsonRequest("),
        );
        expect(helper).toContain("if (!boundary.ok) return boundary.response;");
        return;
      }
      expect(routeMethod.fileSource).toContain(
        'from "@/lib/partner-request-inbox"',
      );
      const before = method.slice(0, index);
      expect(before).toContain("await resolvePermissionContext(request)");
      expect(before).toContain("if (!context.authenticated)");
      expect(before).toContain("status: 401");
      // Query/id syntax may select a policy; all database/body/provider work
      // must follow the helper's permission check.
      expect(
        before.replace(
          /await resolvePermissionContext\(request\)|await params|await\s*$/gu,
          "",
        ),
      ).not.toMatch(/\bawait\b/u);
      expect(before).not.toMatch(
        /\b(?:getDb|fetch|readBoundedJsonRequest)\s*\(|\brequest\.(?:json|text|formData|arrayBuffer)\s*\(/u,
      );
      expect(compact(namedFunction("partnerInboxCanRead"))).toContain(
        "context.authenticated && READ[kind].every((permission) => context.permissions.some((grant) => permissionMatches(grant, permission)), )",
      );
      if (delegate === "partnerInboxCanAct") {
        expect(compact(method)).toContain(
          'if (!partnerInboxCanAct(context, "service")) return NextResponse.json( { ok: false, error: "forbidden" }, { status: 403, headers }, );',
        );
        expect(index).toBeLessThan(firstSensitiveBoundary(method)!);
        expect(compact(namedFunction("partnerInboxCanAct"))).toContain(
          "partnerInboxCanRead(context, kind) && context.permissions.some((grant) => permissionMatches(grant, WRITE[kind]))",
        );
        expect(helperSource).toContain('service: "appointments.update"');
      } else {
        const helper = namedFunction(delegate);
        const permissionGuard =
          delegate === "listPartnerRequestInbox"
            ? "sourceSql(context)"
            : "if (!partnerInboxCanRead(context, kind))";
        expect(helper.indexOf(permissionGuard)).toBeGreaterThanOrEqual(0);
        expect(helper.indexOf(permissionGuard)).toBeLessThan(
          helper.indexOf("getDb()"),
        );
        expect(helper).toContain(
          'throw new PartnerRequestInboxError(403, "forbidden")',
        );
        expect(compact(namedFunction("sourceSql"))).toContain(
          'if (!branches.length) throw new PartnerRequestInboxError(403, "forbidden");',
        );
        expect(namedFunction("sourceSql")).not.toMatch(
          /\b(?:getDb|fetch)\s*\(|\bawait\b/u,
        );
      }
      for (const permission of permissions)
        expect(helperSource).toContain(`"${permission}"`);
    },
  };
}

function callsDelegatedGuard(routeMethod: RouteMethodSource) {
  const permissionsByRoute: Record<string, string[]> = {
    "app/api/admin/call-sessions/[id]/draft/route.ts": ["outbound.write"],
    "app/api/admin/call-sessions/route.ts": ["calls.place", "outbound.write"],
    "app/api/admin/integrations/batchdialer/route.ts": ["outbound.import"],
    "app/api/admin/outbound/calls/[taskId]/outcome/route.ts": [
      "outbound.write",
    ],
    "app/api/admin/outbound/calls/manage/route.ts": ["outbound.write"],
  };
  const permissions = permissionsByRoute[routeMethod.route];
  if (routeMethod.method !== "POST" || !permissions) return null;
  const index = routeMethod.methodSource.indexOf("callsAtomic(request,");
  return {
    index,
    permissions,
    verify: () => {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(routeMethod.fileSource).toContain(
        'import { callsAtomic } from "@/lib/outbound-calls-http"',
      );
      // The only work permitted before delegation is extracting path parameters.
      const before = routeMethod.methodSource.slice(0, index);
      expect(before).not.toMatch(
        /getDb|fetch|request\.(?:json|text|nextUrl|url)|safeParse/u,
      );
      expect(
        before.replace(/const \{ (?:id|taskId) \} = await params;/u, ""),
      ).not.toMatch(/\bawait\b/u);
      const call = functionCalls(routeMethod.methodSource, "callsAtomic(")[0]!;
      const permissionOption = /permission:\s*(\[[^\]]+\]|"[^"]+")/u.exec(
        call,
      )?.[1];
      expect(
        permissionOption
          ? [...permissionOption.matchAll(PERMISSION_LITERAL_PATTERN)].map(
              (m) => m[1],
            )
          : ["outbound.write"],
      ).toEqual(permissions);
      expect(call).toContain('action: "');
      expect(call.includes("external: true")).toBe(
        routeMethod.route === "app/api/admin/call-sessions/route.ts",
      );
      const helper = fs.readFileSync(
        path.join(API_ROOT, "src/lib/outbound-calls-http.ts"),
        "utf8",
      );
      const boundary = helper.indexOf("await beginTeamMutation(");
      expect(boundary).toBeGreaterThan(0);
      for (const marker of [
        "readBoundedJsonRequest(request",
        "getDb()",
        "options.work(",
      ])
        expect(boundary).toBeLessThan(helper.indexOf(marker));
      expect(helper).toContain("if (!boundary.ok) return boundary.response;");
      expect(helper).toContain('principalTypes: ["human"]');
      expect(helper).toContain('options.permission ?? "outbound.write"');
      expect(helper).toContain("Array.isArray(options.permission)");
      expect(helper).toContain(
        'risk: options.external ? "external" : "normal"',
      );
      expect(helper).toContain("requiresIdempotency: true");
      expect(helper).toContain(
        'auditAction: "outbound.calls." + options.action',
      );
      expect(helper).toContain("claimTeamMutationIdempotency(");
      expect(helper).toContain("mutation.audit.insertSuccess(");
    },
  };
}

function intelligenceDelegatedGuard(routeMethod: RouteMethodSource) {
  const permissionsByRoute: Record<string, string[]> = {
    "app/api/admin/lead-intelligence/route.ts": ["sales.write"],
  };
  const permissions = permissionsByRoute[routeMethod.route];
  if (routeMethod.method !== "POST" || !permissions) return null;
  const index = routeMethod.methodSource.indexOf("intelligenceAtomic(request,");
  return {
    index,
    permissions,
    verify: () => {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(routeMethod.fileSource).toContain(
        'import { intelligenceAtomic } from "@/lib/lead-intelligence/http"',
      );
      // The only work permitted before delegation is extracting path parameters.
      const before = routeMethod.methodSource.slice(0, index);
      expect(before).not.toMatch(
        /getDb|fetch|request\.(?:json|text|nextUrl|url)|safeParse/u,
      );
      expect(
        before.replace(/const \{ (?:id|taskId) \} = await params;/u, ""),
      ).not.toMatch(/\bawait\b/u);
      const call = functionCalls(
        routeMethod.methodSource,
        "intelligenceAtomic(",
      )[0]!;
      const permissionOption = /permission:\s*(\[[^\]]+\]|"[^"]+")/u.exec(
        call,
      )?.[1];
      expect(
        permissionOption
          ? [...permissionOption.matchAll(PERMISSION_LITERAL_PATTERN)].map(
              (m) => m[1],
            )
          : ["sales.write"],
      ).toEqual(permissions);
      expect(call).toContain('action: "');
      expect(call.includes("external: true")).toBe(
        routeMethod.route === "app/api/admin/call-sessions/route.ts",
      );
      const helper = fs.readFileSync(
        path.join(API_ROOT, "src/lib/lead-intelligence/http.ts"),
        "utf8",
      );
      const boundary = helper.indexOf("await beginTeamMutation(");
      expect(boundary).toBeGreaterThan(0);
      for (const marker of [
        "readBoundedJsonRequest(request",
        "getDb()",
        "options.work(",
      ])
        expect(boundary).toBeLessThan(helper.indexOf(marker));
      expect(helper).toContain("if (!boundary.ok) return boundary.response;");
      expect(helper).toContain('principalTypes: ["human", "service"]');
      expect(helper).toContain('options.permission ?? "sales.write"');
      expect(helper).toContain("Array.isArray(options.permission)");
      expect(helper).toContain(
        'risk: options.external ? "external" : "normal"',
      );
      expect(helper).toContain("requiresIdempotency: true");
      expect(helper).toContain(
        'auditAction: "lead_intelligence." + options.action',
      );
      expect(helper).toContain("claimTeamMutationIdempotency(");
      expect(helper).toContain("mutation.audit.insertSuccess(");
    },
  };
}

function findEffectiveGuard(routeMethod: RouteMethodSource): {
  index: number;
  permissions: string[];
  helperSource: string | null;
  verifyDelegated?: () => void;
} | null {
  const delegated =
    intelligenceDelegatedGuard(routeMethod) ??
    callsDelegatedGuard(routeMethod) ??
    partnerDelegatedGuard(routeMethod);
  if (delegated) {
    return {
      index: delegated.index,
      permissions: delegated.permissions,
      helperSource: null,
      verifyDelegated: delegated.verify,
    };
  }
  const directIndex = routeMethod.methodSource.indexOf("requirePermission(");
  const mutationBoundaryIndex =
    routeMethod.methodSource.indexOf("beginTeamMutation(");
  if (
    directIndex >= 0 &&
    (mutationBoundaryIndex < 0 || directIndex < mutationBoundaryIndex)
  ) {
    return {
      index: directIndex,
      permissions: permissionLiterals(routeMethod.methodSource),
      helperSource: null,
    };
  }

  if (mutationBoundaryIndex >= 0) {
    return {
      index: mutationBoundaryIndex,
      permissions: mutationBoundaryPermissions(routeMethod.methodSource),
      helperSource: null,
    };
  }

  for (const helper of helperDefinitionsWithPermission(
    routeMethod.fileSource,
  )) {
    const callPattern = new RegExp(
      `\\b${helper.name}\\s*\\(\\s*(?:_?request)\\b`,
      "u",
    );
    const match = callPattern.exec(routeMethod.methodSource);
    if (match) {
      return {
        index: match.index,
        permissions: helper.permissions,
        helperSource: helper.source,
      };
    }
  }
  return null;
}

function firstSensitiveBoundary(source: string): number | null {
  const boundaries = [
    /\bgetDb\s*\(/u,
    /\bfetch\s*\(/u,
    /\bcontext\.params\b/u,
    /\brequest\.(?:arrayBuffer|formData|json|text)\s*\(/u,
    /\brequest\.(?:nextUrl|url)\b/u,
    /\.(?:delete|insert|select|update)\s*\(/u,
  ];
  const indexes = boundaries
    .map((pattern) => pattern.exec(source)?.index ?? -1)
    .filter((index) => index >= 0);
  return indexes.length > 0 ? Math.min(...indexes) : null;
}

function assertGuardPrecedesSensitiveWork(
  routeMethod: RouteMethodSource,
  guard: NonNullable<ReturnType<typeof findEffectiveGuard>>,
): void {
  if (guard.verifyDelegated) {
    guard.verifyDelegated();
    return;
  }
  const workBeforeGuard = routeMethod.methodSource
    .slice(0, guard.index)
    .replace(/\bawait\s*$/u, "");
  expect(workBeforeGuard).not.toMatch(/\bawait\b/u);
  const firstMethodBoundary = firstSensitiveBoundary(routeMethod.methodSource);
  if (firstMethodBoundary !== null) {
    expect(guard.index).toBeLessThan(firstMethodBoundary);
  }

  if (guard.helperSource) {
    const helperGuardIndex = guard.helperSource.indexOf("requirePermission(");
    const firstHelperBoundary = firstSensitiveBoundary(guard.helperSource);
    expect(helperGuardIndex).toBeGreaterThanOrEqual(0);
    const helperWorkBeforeGuard = guard.helperSource
      .slice(0, helperGuardIndex)
      .replace(/\bawait\s*$/u, "");
    expect(helperWorkBeforeGuard).not.toMatch(/\bawait\b/u);
    if (firstHelperBoundary !== null) {
      expect(helperGuardIndex).toBeLessThan(firstHelperBoundary);
    }
  }
}

function exemptionFor(route: string, method: TeamRouteHttpMethod) {
  return TEAM_ROUTE_SECURITY_EXEMPTIONS.find(
    (exemption) => exemption.route === route && exemption.method === method,
  );
}

const scopedRouteFiles = TEAM_ROUTE_SECURITY_ROOTS.flatMap(listRouteFiles);
const scopedRouteMethods = [...new Set(scopedRouteFiles)]
  .sort()
  .flatMap(readRouteMethods);

describe("/team API route security manifest", () => {
  it("recursively inventories every exported HTTP route method in scope", () => {
    expect(scopedRouteFiles.length).toBeGreaterThan(100);
    expect(scopedRouteMethods.length).toBeGreaterThan(scopedRouteFiles.length);
    expect(scopedRouteMethods).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          route: "app/api/admin/contacts/route.ts",
          method: "GET",
        }),
        expect.objectContaining({
          route: "app/api/admin/contacts/route.ts",
          method: "POST",
        }),
        expect.objectContaining({
          route:
            "app/api/admin/inbox/messages/[messageId]/media/[index]/route.ts",
          method: "HEAD",
        }),
        expect.objectContaining({
          route: "app/api/appointment-media/[id]/upload/route.ts",
          method: "PUT",
        }),
      ]),
    );
  });

  it.each(scopedRouteMethods)(
    "$method $route declares an effective permission guard before parsing or I/O",
    (routeMethod) => {
      const exemption = exemptionFor(routeMethod.route, routeMethod.method);
      if (exemption) {
        for (const evidence of exemption.requiredEvidence) {
          expect(routeMethod.methodSource).toContain(evidence);
        }
        return;
      }

      const guard = findEffectiveGuard(routeMethod);
      expect(guard).not.toBeNull();
      if (!guard) return;
      expect(guard.permissions.length).toBeGreaterThan(0);
      assertGuardPrecedesSensitiveWork(routeMethod, guard);
    },
  );

  it("assigns permission, risk, idempotency, and audit contracts to every guarded method", () => {
    const contracts = scopedRouteMethods.flatMap((routeMethod) => {
      if (exemptionFor(routeMethod.route, routeMethod.method)) return [];
      const guard = findEffectiveGuard(routeMethod);
      if (!guard) return [];
      return [
        buildTeamRouteSecurityContract({
          route: routeMethod.route,
          method: routeMethod.method,
          permissions: guard.permissions,
        }),
      ];
    });

    expect(contracts.length).toBe(
      scopedRouteMethods.length - TEAM_ROUTE_SECURITY_EXEMPTIONS.length,
    );
    for (const contract of contracts) {
      expect(contract.permissions.length).toBeGreaterThan(0);
      expect(contract.requiredPermissions).toEqual(contract.permissions);
      expect(contract.principalTypes.length).toBeGreaterThan(0);
      expect([
        "read",
        "normal",
        "external",
        "financial",
        "destructive",
      ]).toContain(contract.risk);
      expect(typeof contract.requiresIdempotency).toBe("boolean");
      expect(typeof contract.auditRequired).toBe("boolean");
      if (contract.auditRequired) {
        expect(contract.auditActionExpectation).toMatch(/^team_api\./u);
      } else {
        expect(contract.auditActionExpectation).toBeNull();
      }
      expect(contract.auditAction).toMatch(/^team_api\./u);
    }
  });

  it("keeps the service-only outbox dispatcher behind both permission and principal checks", () => {
    const routeMethod = scopedRouteMethods.find(
      ({ route, method }) =>
        route === "app/api/admin/outbox/dispatch/route.ts" && method === "POST",
    );
    expect(routeMethod).toBeDefined();
    expect(routeMethod?.methodSource).toContain(
      'requirePermission(request, "outbox.dispatch")',
    );
    expect(routeMethod?.methodSource).toContain(
      'permissionContext.source !== "service"',
    );
  });

  it("keeps break-glass exchange POST-only and service-only", () => {
    const routeMethods = scopedRouteMethods.filter(
      ({ route }) =>
        route === "app/api/admin/team/break-glass/exchange/route.ts",
    );
    expect(routeMethods).toHaveLength(1);
    expect(routeMethods[0]?.method).toBe("POST");
    expect(routeMethods[0]?.methodSource).toContain(
      'requiredPermissions: ["access.break_glass"]',
    );
    expect(routeMethods[0]?.methodSource).toContain(
      'principalTypes: ["service"]',
    );
    const contract = buildTeamRouteSecurityContract({
      route: routeMethods[0]!.route,
      method: routeMethods[0]!.method,
      permissions: ["access.break_glass"],
    });
    expect(contract.serviceOnly).toBe(true);
    expect(contract.principalTypes).toEqual(["service"]);
  });

  it("keeps all exemptions narrow, evidenced, and inside the protected scope", () => {
    const uniqueKeys = new Set<string>();
    for (const exemption of TEAM_ROUTE_SECURITY_EXEMPTIONS) {
      const key = `${exemption.method} ${exemption.route}`;
      expect(uniqueKeys.has(key)).toBe(false);
      uniqueKeys.add(key);
      expect(routeIsInTeamSecurityScope(exemption.route)).toBe(true);
      expect(exemption.kind).toBe("signed_callback");
      expect(exemption.reason.length).toBeGreaterThan(40);
      expect(exemption.requiredEvidence.length).toBeGreaterThanOrEqual(3);
      expect(exemption.auditActionExpectation).toMatch(/^team_api\./u);
    }
  });

  it("reports and locks protected shared routes still outside the migrated set", () => {
    const allApiRoutes = listRouteFiles("app/api");
    const discoveredBacklog = allApiRoutes
      .filter((route) => !routeIsInTeamSecurityScope(route))
      .flatMap((route) => {
        const source = fs.readFileSync(path.resolve(API_ROOT, route), "utf8");
        if (
          !source.includes("requirePermission(") &&
          !source.includes("beginTeamMutation(") &&
          !source.includes("isAdminRequest(")
        ) {
          return [];
        }
        return readRouteMethods(route).map(({ method }) => ({ route, method }));
      })
      .sort((left, right) =>
        `${left.route}#${left.method}`.localeCompare(
          `${right.route}#${right.method}`,
        ),
      );

    const declaredBacklog = TEAM_ROUTE_SECURITY_MIGRATION_BACKLOG as readonly {
      route: string;
      methods: readonly TeamRouteHttpMethod[];
      reason: string;
    }[];
    const expectedBacklog = declaredBacklog
      .flatMap(({ route, methods }) =>
        methods.map((method) => ({ route, method })),
      )
      .sort((left, right) =>
        `${left.route}#${left.method}`.localeCompare(
          `${right.route}#${right.method}`,
        ),
      );

    expect(discoveredBacklog).toEqual(expectedBacklog);
    for (const item of declaredBacklog) {
      expect(item.reason.length).toBeGreaterThan(40);
    }
  });
});
