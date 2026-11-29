import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

/** Dependent services wait until the API has the additive Team UI contract. */
export async function awaitTeamApi({
  url,
  fetchImpl = fetch,
  attempts = 90,
  pauseMs = 10000,
}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetchImpl(new URL("/api/healthz", url), {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (
        response.ok &&
        Number(response.headers.get("x-stonegate-team-ui-contract")) >= 1
      )
        return;
    } catch {
      /* A deploy can briefly interrupt health checks. Retry within the deadline. */
    }
    if (attempt + 1 < attempts) await delay(pauseMs);
  }
  throw new Error(
    "The API has not released the required Team UI contract. Dependent services must wait; check the API deployment before retrying.",
  );
}

if (
  process.argv[1] === fileURLToPath(import.meta.url) &&
  process.env.RENDER &&
  process.env.RENDER_GIT_COMMIT
) {
  const url = process.env.NEXT_PUBLIC_API_BASE_URL || process.env.API_BASE_URL;
  if (!url)
    throw new Error("An API base URL is required before deployment.");
  console.log(
    "[team-release] Waiting for the API's compatible Team UI release.",
  );
  await awaitTeamApi({ url });
  console.log(
    "[team-release] API compatibility verified; dependent service can proceed.",
  );
}
