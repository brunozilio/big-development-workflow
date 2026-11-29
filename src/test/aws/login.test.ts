import { expect, test } from "bun:test";
import { createHash, createPublicKey, verify } from "node:crypto";

import { FakeHttp, failure } from "../connector.ts";
import { LOGIN_CLIENT_ID, NOW, aws, bodyOf, header, ran } from "./setup.ts";

const keysOf = (token: string) => JSON.parse(token);

const idToken = () => `e30.${Buffer.from(JSON.stringify({ sub: "arn:aws:iam::123456789012:user/ana" })).toString("base64url")}.sig`;

const answer = (refresh: string) => ({
  accessToken: { accessKeyId: "ASIA1", secretAccessKey: "sk", sessionToken: "st" },
  tokenType: "aws_sigv4",
  expiresIn: 900,
  refreshToken: refresh,
  idToken: idToken(),
});

const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

function verified(proof: string | undefined, uri: string): boolean {
  const parts = (proof ?? "").split(".");
  const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  const [head, body] = [decode(parts[0]), decode(parts[1])];
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: head.jwk.x, y: head.jwk.y }, format: "jwk" });
  const signedWell = verify("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(parts[2], "base64url"));
  return head.typ === "dpop+jwt" && head.alg === "ES256" && body.htu === uri && body.htm === "POST" && signedWell;
}

async function login(http: FakeHttp = new FakeHttp()) {
  const loaded = await aws(http);
  const signIn = loaded.module.signIn;
  return {
    name: () => signIn.name({}, loaded.ctx),
    begin: (port: number) => ran(() => signIn.begin({ port }, loaded.ctx)),
    exchange: (authorization: any, code: string) => ran(() => signIn.exchange({ authorization, code, now: NOW }, loaded.ctx)),
    refresh: (grant: unknown) => ran(() => signIn.refresh({ grant, now: NOW }, loaded.ctx)),
  };
}

test("the authorize url is the one the command line opens", async () => {
  const flow = await login();
  const started = await flow.begin(7420);
  expect(started.url.startsWith("https://us-east-1.signin.aws.amazon.com/v1/authorize?")).toBe(true);
  const query = new URL(started.url).searchParams;
  expect(query.get("client_id")).toBe(LOGIN_CLIENT_ID);
  expect(query.get("code_challenge_method")).toBe("SHA-256");
  expect(query.get("scope")).toBe("openid");
  expect(query.get("redirect_uri")).toBe("http://127.0.0.1:7420/oauth/callback");
  expect(query.get("code_challenge")).toBe(challengeOf(started.verifier));
  expect(query.get("state")).toBe(started.state);
  expect(flow.name()).toBe(LOGIN_CLIENT_ID);
});

test("the code is exchanged with a proof of possession and the keys are kept", async () => {
  const http = new FakeHttp().once("POST", "/v1/token", 200, answer("rt1"));
  const flow = await login(http);
  const started = await flow.begin(1);
  const grant = await flow.exchange(started, "code1");
  const keys = keysOf(grant.access_token);
  expect([keys.accessKeyId, keys.accountId]).toEqual(["ASIA1", "123456789012"]);
  expect(keys.expiresAt).toBe("1970-01-01T00:31:40Z");
  expect(Date.parse(grant.expires_at) / 1000).toBe(1_900);
  expect(grant.refresh_token).toBe("rt1");
  expect(grant.extra.region).toBe("us-east-1");
  const sent = http.sent[0];
  expect(sent.url).toBe("https://us-east-1.signin.aws.amazon.com/v1/token");
  const body = bodyOf(http, 0);
  expect(body.grantType).toBe("authorization_code");
  expect(body.code).toBe("code1");
  expect(body.codeVerifier).toBe(started.verifier);
  expect(body.redirectUri).toBe("http://127.0.0.1:1/oauth/callback");
  expect(verified(header(sent.headers, "dpop"), sent.url)).toBe(true);
});

test("a refresh reuses the proof key and keeps the account", async () => {
  const http = new FakeHttp()
    .once("POST", "/v1/token", 200, answer("rt1"))
    .once("POST", "/v1/token", 200, { tokenOutput: answer("rt2") })
    .once("POST", "/v1/token", 400, { error: "TOKEN_EXPIRED", message: "expired" });
  const flow = await login(http);
  const started = await flow.begin(1);
  const grant = await flow.exchange(started, "code1");
  const fresh = await flow.refresh(grant);
  expect(fresh.refresh_token).toBe("rt2");
  expect(fresh.extra.proof_key).toBe(grant.extra.proof_key);
  expect(keysOf(fresh.access_token).accountId).toBe("123456789012");
  expect(bodyOf(http, 1)).toEqual({ clientId: LOGIN_CLIENT_ID, grantType: "refresh_token", refreshToken: "rt1" });
  expect(verified(header(http.sent[1].headers, "dpop"), http.sent[1].url)).toBe(true);
  const refused = await failure(flow.refresh(fresh));
  expect(refused.kind).toBe("auth");
  expect(refused.message).toContain("TOKEN_EXPIRED expired");
});
