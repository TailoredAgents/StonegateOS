export function GET(): Response {
  return new Response("ok", {
    status: 200,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-stonegate-team-ui-contract": "1",
      ...(process.env["RENDER_GIT_COMMIT"]
        ? { "x-stonegate-build": process.env["RENDER_GIT_COMMIT"] }
        : {}),
    },
  });
}
