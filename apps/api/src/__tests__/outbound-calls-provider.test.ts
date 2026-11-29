import { createHmac } from "node:crypto";
import {
  createTwilioProviderCall,
  inspectOrEndTwilioCall,
} from "@/lib/twilio-provider";
import {
  browserCallingToken,
  type CallingSessionRow,
} from "@/lib/outbound-calls";
const sid = "CA" + "1".repeat(32),
  account = "AC" + "2".repeat(32),
  key = "11111111-1111-4111-8111-111111111111";
const environment = {
  E2E_RUN_ID: "calls-provider-test",
  TWILIO_ACCOUNT_SID: account,
  TWILIO_AUTH_TOKEN: "test",
  TWILIO_FROM: "+14045550100",
  TWILIO_API_BASE_URL: "http://127.0.0.1:4010",
  TWILIO_WEBHOOK_PUBLIC_BASE_URL: "http://127.0.0.1:3001",
};
it("records only the individual customer leg and binds all callbacks to its operation", async () => {
  let sent: URLSearchParams | null = null;
  const fetchImpl: typeof fetch = (_url, init) => {
    sent = new URLSearchParams(
      init?.body instanceof URLSearchParams
        ? init.body.toString()
        : typeof init?.body === "string"
          ? init.body
          : "",
    );
    return Promise.resolve(Response.json({ sid }, { status: 201 }));
  };
  const url = (event: string) =>
    `http://127.0.0.1:3001/api/webhooks/twilio/call-session/${event}?requestKey=${key}&leg=customer`;
  const result = await createTwilioProviderCall(
    {
      to: "+14045550101",
      requestUrl: url("customer"),
      statusCallbackUrl: url("status"),
      recordingCallbackUrl: url("recording"),
    },
    { environment, fetchImpl },
  );
  expect(result.ok).toBe(true);
  expect(sent!.get("Record")).toBe("true");
  expect(sent!.get("RecordingChannels")).toBe("dual");
  expect(sent!.get("RecordingStatusCallback")).toBe(url("recording"));
});
it("inspects the exact call and can terminate it while new calls are disabled", async () => {
  const requests: Array<{ url: string; method: string; body: string }> = [];
  const fetchImpl: typeof fetch = (url, init) => {
    requests.push({
      url: url instanceof Request ? url.url : url.toString(),
      method: init?.method ?? "GET",
      body:
        init?.body instanceof URLSearchParams
          ? init.body.toString()
          : typeof init?.body === "string"
            ? init.body
            : "",
    });
    return Promise.resolve(
      Response.json({
        sid,
        status: init?.method === "POST" ? "completed" : "in-progress",
      }),
    );
  };
  expect(
    await inspectOrEndTwilioCall(sid, false, { environment, fetchImpl }),
  ).toMatchObject({ ok: true, status: "in-progress" });
  expect(
    await inspectOrEndTwilioCall(sid, true, {
      environment: { ...environment, TEAM_KILL_EXTERNAL_SENDS: "1" },
      fetchImpl,
    }),
  ).toMatchObject({ ok: true, status: "completed" });
  expect(requests[1]).toEqual({
    url: `http://127.0.0.1:4010/2010-04-01/Accounts/${account}/Calls/${sid}.json`,
    method: "POST",
    body: "Status=completed",
  });
});
it("issues a short-lived headset credential bound to the signed-in member", () => {
  const values = {
    OUTBOUND_BROWSER_CALLING_ENABLED: "true",
    TWILIO_VOICE_API_KEY_SID: "SK" + "3".repeat(32),
    TWILIO_VOICE_API_KEY_SECRET: "test-secret",
    TWILIO_ACCOUNT_SID: account,
    TWILIO_VOICE_APP_SID: "AP" + "4".repeat(32),
  };
  const before = Object.fromEntries(
    Object.keys(values).map((k) => [k, process.env[k]]),
  );
  Object.assign(process.env, values);
  try {
    const token = browserCallingToken({
      member_id: key,
      mode: "browser",
      agent_request_key: key,
    } as CallingSessionRow);
    const [header, payload, signature] = token.token.split(".");
    const claims = JSON.parse(
      Buffer.from(payload!, "base64url").toString(),
    ) as {
      exp: number;
      iat: number;
      grants: {
        identity: string;
        voice: { outgoing: { application_sid: string } };
      };
    };
    expect(signature).toBe(
      createHmac("sha256", "test-secret")
        .update(header + "." + payload)
        .digest("base64url"),
    );
    expect(claims.exp - claims.iat).toBe(900);
    expect(claims.grants.identity).toBe("stonegate_" + key.replace(/-/g, ""));
    expect(claims.grants.voice.outgoing.application_sid).toBe(
      values.TWILIO_VOICE_APP_SID,
    );
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
