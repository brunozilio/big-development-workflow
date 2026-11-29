import { expect, test } from "bun:test";

import { FakeHttp, failure } from "../connector.ts";
import { NOW, PT, aws, bodyOf, ran } from "./setup.ts";

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

async function sso(http: FakeHttp = new FakeHttp()) {
  const loaded = await aws(http);
  const steps = loaded.module.sso;
  return {
    loaded,
    fields: () => steps.fields({ language: PT }, loaded.ctx),
    start: (fields: Record<string, unknown>) => ran(() => steps.start({ fields, language: PT }, loaded.ctx)),
    poll: (started: unknown) => ran(() => steps.poll({ started, now: NOW }, loaded.ctx)),
    refresh: (grant: unknown) => ran(() => steps.refresh({ grant, now: NOW }, loaded.ctx)),
  };
}

test("the console sign in is the default and the company sso the alternative", async () => {
  const { loaded, fields } = await sso();
  expect(loaded.provider().auth.kind).toBe("loopback");
  const alternatives = loaded.alternatives(PT);
  expect(alternatives[0].key).toBe("sso");
  expect(alternatives[0].label).toBe("Usar SSO da empresa");
  expect(alternatives[0].button).toBe("Continuar");
  expect(alternatives[0].auth).toEqual({ kind: "steps", using: "sso" });
  expect(alternatives[1]?.key).toBe("access_keys");
  const shown = fields();
  expect(shown.map((field: any) => field.name)).toEqual(["start_url", "region"]);
  expect(shown[0].placeholder).toBe("https://empresa.awsapps.com/start");
  expect(shown[1].value).toBe("us-east-1");
});

test("a start url is required", async () => {
  const { start } = await sso();
  expect((await failure(start({ start_url: " " }))).message).toContain("Informe a Start URL do IAM Identity Center.");
});

test("a dynamic client is registered and the device code polled in the region", async () => {
  const http = new FakeHttp()
    .once("POST", "/client/register", 200, { clientId: "c1", clientSecret: "s1" })
    .once("POST", "/device_authorization", 200, {
      deviceCode: "d",
      userCode: "U",
      verificationUri: "https://v",
      verificationUriComplete: "https://v?c=U",
      expiresIn: 600,
      interval: 2,
    })
    .once("POST", "/token", 400, { error: "authorization_pending" })
    .once("POST", "/token", 400, { error: "slow_down", interval: 10 })
    .once("POST", "/token", 400, { error: "expired_token" })
    .once("POST", "/token", 400, { error: "bad_client" })
    .once("POST", "/token", 200, { accessToken: "at", refreshToken: "rt", expiresIn: 3600 });
  const flow = await sso(http);
  const started = await flow.start({ start_url: "https://portal.example/start", region: "eu-west-1" });
  expect(started.code.verification_uri_complete).toBe("https://v?c=U");
  expect([started.code.user_code, started.code.interval, started.code.expires_in]).toEqual(["U", 2, 600]);
  expect(http.sent[0].url).toBe("https://oidc.eu-west-1.amazonaws.com/client/register");
  expect(bodyOf(http, 0).clientName).toBe("botocore-client-default");
  expect(bodyOf(http, 0).scopes).toEqual(["sso:account:access"]);
  const begun = bodyOf(http, 1);
  expect([begun.clientId, begun.clientSecret]).toEqual(["c1", "s1"]);
  expect(begun.startUrl).toBe("https://portal.example/start");
  expect(await flow.poll(started)).toEqual({ state: "pending" });
  expect(await flow.poll(started)).toEqual({ state: "slow_down", interval: 10 });
  expect(await flow.poll(started)).toEqual({ state: "expired" });
  expect((await failure(flow.poll(started))).kind).toBe("auth");
  const polled = await flow.poll(started);
  expect(polled.state).toBe("authorized");
  const grant = polled.grant;
  expect(grant.access_token).toBe("at");
  expect(grant.client?.client_id).toBe("c1");
  expect(grant.extra.region).toBe("eu-west-1");
  expect(Date.parse(grant.expires_at) / 1000).toBe(4_600);
  const token = bodyOf(http, 2);
  expect(token.grantType).toBe(DEVICE_GRANT);
  expect(token.deviceCode).toBe("d");
  expect(http.sent[2].url).toBe("https://oidc.eu-west-1.amazonaws.com/token");
});

test("a refresh uses the registered client in the region and keeps the refresh token", async () => {
  const http = new FakeHttp().once("POST", "/token", 200, { accessToken: "at2", expiresIn: 3600 });
  const flow = await sso(http);
  const grant = { access_token: "at", refresh_token: "rt", client: { client_id: "c1", client_secret: "s1" }, extra: { region: "eu-west-1" } };
  const fresh = await flow.refresh(grant);
  expect([fresh.access_token, fresh.refresh_token]).toEqual(["at2", "rt"]);
  expect(fresh.extra.region).toBe("eu-west-1");
  expect(http.sent[0].url).toBe("https://oidc.eu-west-1.amazonaws.com/token");
  expect(bodyOf(http, 0)).toEqual({ clientId: "c1", clientSecret: "s1", grantType: "refresh_token", refreshToken: "rt" });
  const lost = await failure(flow.refresh({ access_token: "at", refresh_token: null, client: null, extra: null }));
  expect(lost.message).toContain("the registered client is missing");
});
