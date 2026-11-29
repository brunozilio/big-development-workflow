import { expect, test } from "bun:test";

import { sign, signature } from "../../connectors/aws/sigv4.ts";
import { element, keysOf, signedIdentityRequest } from "../../connectors/aws/sts.ts";
import { aws } from "./setup.ts";

const SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";

const headerIn = (added: [string, string][], name: string) => added.find(([found]) => found === name)?.[1] ?? "";

async function signed(method: string, url: string) {
  const { ctx } = await aws();
  const signing = { method, url, headers: [["Host", "example.amazonaws.com"]] as [string, string][], body: "", region: "us-east-1", service: "service", stamp: "20150830T123600Z" };
  return headerIn(sign(ctx, signing, { accessKeyId: "AKIDEXAMPLE", secretAccessKey: SECRET }), "authorization");
}

async function identityRequest(token: string, region: string, second: number) {
  const { ctx } = await aws();
  return signedIdentityRequest(ctx, keysOf(token), region, new Date(second * 1000));
}

test("sigv4 matches the aws test suite", async () => {
  const expected = (found: string) =>
    `AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=${found}`;
  expect(await signed("GET", "https://example.amazonaws.com/")).toBe(expected("5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31"));
  expect(await signed("POST", "https://example.amazonaws.com/")).toBe(expected("5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b"));
  expect(await signed("GET", "https://example.amazonaws.com/?Param2=value2&Param1=value1")).toBe(
    expected("b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500"),
  );
});

test("the signature matches the iam example", async () => {
  const { ctx } = await aws();
  const canonical =
    "GET\n/\nAction=ListUsers&Version=2010-05-08\ncontent-type:application/x-www-form-urlencoded; charset=utf-8\nhost:iam.amazonaws.com\nx-amz-date:20150830T123600Z\n\ncontent-type;host;x-amz-date\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  expect(signature(ctx, SECRET, "20150830T123600Z", "us-east-1", "iam", canonical)).toBe(
    "5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
  );
});

test("a session token is signed and returned", async () => {
  const { ctx } = await aws();
  const signing = {
    method: "POST",
    url: "https://sts.sa-east-1.amazonaws.com/",
    headers: [["content-type", "application/x-www-form-urlencoded; charset=utf-8"]] as [string, string][],
    body: "Action=GetCallerIdentity&Version=2011-06-15",
    region: "sa-east-1",
    service: "sts",
    stamp: "20231114T221320Z",
  };
  const added = sign(ctx, signing, { accessKeyId: "ASIA1", secretAccessKey: "s", sessionToken: "t" });
  expect(headerIn(added, "x-amz-security-token")).toBe("t");
  expect(headerIn(added, "x-amz-date")).toBe("20231114T221320Z");
  const authorization = headerIn(added, "authorization");
  expect(authorization.startsWith("AWS4-HMAC-SHA256 Credential=ASIA1/20231114/sa-east-1/sts/aws4_request")).toBe(true);
  expect(authorization).toContain("SignedHeaders=content-type;host;x-amz-date;x-amz-security-token,");
});

test("the identity request is signed for sts in the region", async () => {
  const request = await identityRequest(`{"accessKeyId":"ASIA1","secretAccessKey":"s","sessionToken":"t"}`, "sa-east-1", 1_700_000_000);
  expect(request.url).toBe("https://sts.sa-east-1.amazonaws.com/");
  expect(request.headers.authorization.startsWith("AWS4-HMAC-SHA256 Credential=ASIA1/20231114/sa-east-1/sts/aws4_request")).toBe(true);
  expect(request.headers["x-amz-security-token"]).toBe("t");
  expect(element("<a><Arn> arn:x </Arn></a>", "Arn")).toBe("arn:x");
});

test("a permanent access key is signed without a session token", async () => {
  const request = await identityRequest(`{"accessKeyId":"AKIA1","secretAccessKey":"s"}`, "us-east-1", 1_700_000_000);
  expect(request.headers["x-amz-security-token"]).toBeUndefined();
  expect(request.headers.authorization).toContain("SignedHeaders=content-type;host;x-amz-date,");
});
