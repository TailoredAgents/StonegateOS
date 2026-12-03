import assert from "node:assert/strict";
import test from "node:test";
import { awaitTeamApi } from "../infra/render/await-team-api.mjs";

test("waits through old API and transient failure until the compatible API is healthy", async () => {
  let requests = 0;
  await awaitTeamApi({
    url: "https://api.example.invalid",
    attempts: 4,
    pauseMs: 1,
    fetchImpl: async (url) => {
      assert.equal(url.pathname, "/api/healthz");
      requests++;
      if (requests === 1) throw new Error("Deploy in progress");
      if (requests === 2)
        return new Response("ok", {
          headers: { "x-stonegate-team-ui-contract": "1" },
        });
      return new Response("ok", {
        headers: { "x-stonegate-team-ui-contract": "2" },
      });
    },
  });
  assert.equal(requests, 3);
});

test("fails the Site release when the API never becomes compatible", async () => {
  let requests = 0;
  await assert.rejects(
    awaitTeamApi({
      url: "https://api.example.invalid",
      attempts: 2,
      pauseMs: 1,
      fetchImpl: async () => {
        requests++;
        return new Response("unhealthy", {
          status: 503,
          headers: { "x-stonegate-team-ui-contract": "2" },
        });
      },
    }),
    /Dependent services must wait/,
  );
  assert.equal(requests, 2);
});
