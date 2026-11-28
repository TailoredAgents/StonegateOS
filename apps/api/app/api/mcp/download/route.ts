import type { NextRequest } from "next/server";
import {
  authenticateIntegration,
  accessEvent,
} from "@/lib/agent-integration-auth";
import { catalogTool, ToolInputSchema } from "@/lib/agent-tool-catalog";
import { invokeAgentRoute } from "@/lib/agent-operations";
import { readBoundedJsonRequest } from "@/lib/bounded-json-request";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (request.headers.has("origin"))
    return Response.json(
      { error: "Browser origins are not supported" },
      { status: 403 },
    );
  const integration = await authenticateIntegration(request);
  if (!integration)
    return Response.json(
      { error: "Invalid or expired integration" },
      { status: 401 },
    );
  try {
    const input = ToolInputSchema.parse(
      await readBoundedJsonRequest(request, {
        maximumBytes: 16_384,
        rejectDuplicateObjectKeys: true,
      }),
    );
    const tool = catalogTool("owner_api_read", input);
    await accessEvent(integration, "owner_api_read", "download_attempted");
    const response = await invokeAgentRoute(integration, tool, input);
    await accessEvent(
      integration,
      "owner_api_read",
      response.ok || response.status === 307
        ? "download_succeeded"
        : "download_failed",
    );
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch {
    return Response.json(
      {
        error:
          "Download unavailable; verify owner access, operation and arguments",
      },
      { status: 403 },
    );
  }
}
