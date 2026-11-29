import { expect, test } from "bun:test";

import { FakeHttp, failure } from "../connector.ts";
import { aws, bodyOf, header, ran } from "./setup.ts";

const ARN = "arn:aws:secretsmanager:eu-west-1:123456789012:secret:rds!db-1";
const TASK = "AWS_CONTAINER_CREDENTIALS_RELATIVE_URI";

async function read(http: FakeHttp, reference: string, environment: Record<string, string>) {
  const loaded = await aws(http);
  return ran(() => loaded.module.secret({ reference, environment }, loaded.ctx));
}

test("the connector reads secrets and names the task variable", async () => {
  const { module } = await aws();
  expect(typeof module.secret).toBe("function");
  expect(typeof module.holdsSecret).toBe("function");
  expect(module.secretEnvironment({})).toEqual([TASK]);
});

test("the connector says it holds only the secrets manager arns", async () => {
  const { module } = await aws();
  expect(module.holdsSecret({ reference: ARN })).toBe(true);
  for (const other of ["vault://databases/app", "arn:aws:ssm:eu-west-1:1:parameter/x", "arn:aws:secretsmanager::1:secret:x", ""]) {
    expect(module.holdsSecret({ reference: other })).toBe(false);
  }
});

test("the secret is read with the task credentials and signed for the region", async () => {
  const keys = { AccessKeyId: "ASIA1", SecretAccessKey: "sk", Token: "st", Expiration: "2100-01-01T00:00:00Z" };
  const http = new FakeHttp()
    .once("GET", "169.254.170.2/v2/credentials/abc", 200, keys)
    .once("POST", "secretsmanager.eu-west-1", 200, { SecretString: `{"password":"s3cr3t"}` });
  expect(await read(http, ARN, { [TASK]: "/v2/credentials/abc" })).toBe(`{"password":"s3cr3t"}`);
  const sent = http.sent;
  expect(sent[0].url).toBe("http://169.254.170.2/v2/credentials/abc");
  expect(sent[1].url).toBe("https://secretsmanager.eu-west-1.amazonaws.com/");
  expect(header(sent[1].headers, "x-amz-target")).toBe("secretsmanager.GetSecretValue");
  expect(header(sent[1].headers, "x-amz-security-token")).toBe("st");
  const authorization = header(sent[1].headers, "authorization") ?? "";
  expect(authorization).toContain("Credential=ASIA1/");
  expect(authorization).toContain("/eu-west-1/secretsmanager/aws4_request");
  expect(bodyOf(http, 1)).toEqual({ SecretId: ARN });
});

test("without task credentials or an arn the secret is refused", async () => {
  expect((await failure(read(new FakeHttp(), ARN, {}))).kind).toBe("auth");
  expect((await failure(read(new FakeHttp(), "nope", { [TASK]: "/x" }))).message).toContain("nope: not a secret ARN");
});
