import { z } from "zod";
import { OWNER_API_OPERATIONS } from "./owner-api-registry";
import references from "./owner-api-reference.json";
import type { CatalogTool, ToolInput } from "./agent-tool-catalog";

export const OwnerApiDiscoverSchema = z
  .object({
    search: z.string().max(200).optional(),
    operation: z.string().max(300).optional(),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(100).default(30),
  })
  .strict();

export function discoverOwnerApi(
  input: z.infer<typeof OwnerApiDiscoverSchema>,
) {
  if (input.operation) {
    const found = OWNER_API_OPERATIONS.find(
      (o) => o.operation === input.operation,
    );
    if (!found)
      throw new Error("Unknown owner API operation; use owner_api_discover");
    const { load: _load, ...operation } = found;
    return {
      ...operation,
      tool: found.method === "GET" ? "owner_api_read" : "owner_api_write",
      input: {
        operation: found.operation,
        params: Object.fromEntries(found.params.map((p) => [p, `<${p}>`])),
        query: {},
        ...(found.method !== "GET"
          ? {
              body: {},
              requestKey: "unique-request-key-16chars",
              expectedVersion: "when required by the route",
            }
          : {}),
      },
      contract: (references as Record<string, unknown>)[found.path],
      guidance:
        "Use the existing route's request fields and validation. Money is in cents unless the contract says otherwise. Read current versions before edits. Owner delegation requires no additional dashboard approval. Existing business validation, opt-outs, financial ledger integrity and recent-login requirements for access administration remain authoritative.",
    };
  }
  const words = (input.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const matches = OWNER_API_OPERATIONS.filter((o) =>
    words.every((w) => o.operation.toLowerCase().includes(w)),
  );
  return {
    total: matches.length,
    operations: matches
      .slice(input.offset, input.offset + input.limit)
      .map(({ load: _load, ...o }) => o),
    nextOffset:
      input.offset + input.limit < matches.length
        ? input.offset + input.limit
        : null,
    guidance:
      "Call again with an exact operation to read its request contract. Use owner_api_read for GET and owner_api_write for other methods. Search finance by expenses, revenue, commissions, payments or plaid. Partner administration is under partner-management.",
  };
}

export function resolveOwnerApiTool(
  name: string,
  input: ToolInput,
): CatalogTool {
  const found = OWNER_API_OPERATIONS.find(
    (o) => o.operation === input.operation,
  );
  if (!found)
    throw new Error("Unknown owner API operation; use owner_api_discover");
  if ((name === "owner_api_read") !== (found.method === "GET"))
    throw new Error(
      "Use owner_api_read for GET; owner_api_write for mutations",
    );
  const supplied = Object.keys(input.params);
  if (
    supplied.length !== found.params.length ||
    found.params.some((p) => !input.params[p])
  )
    throw new Error(
      `Expected path parameters: ${found.params.join(", ") || "none"}`,
    );
  return {
    name,
    path: found.path,
    method: found.method,
    permissions: [],
    approval: found.method !== "GET",
    ownerApi: true,
    description: found.operation,
    load: found.load,
  };
}
