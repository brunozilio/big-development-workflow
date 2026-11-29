import { expect, test } from "bun:test";

import { FakeHttp, creds, failure } from "../connector.ts";
import { PT, aws, checked, consoleCreds, header, ssoCreds } from "./setup.ts";

const CALLER =
  "<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/ana</Arn><UserId>AIDA</UserId><Account>123456789012</Account></GetCallerIdentityResult></GetCallerIdentityResponse>";

const roleCredentials = (accessKeyId: string, expiration?: number) => ({
  roleCredentials: { accessKeyId, secretAccessKey: "s", sessionToken: "t", ...(expiration === undefined ? {} : { expiration }) },
});

const valuesOf = (listed: { value: string }[]) => listed.map((option) => option.value);

test("the cloud actions are offered without the last deployment", async () => {
  const names = (await aws()).provider().actions.map((action: any) => action.name);
  expect(names).toEqual(["cloud.identity", "cloud.accounts_and_roles", "cloud.options"]);
});

test("accounts and roles follow every page", async () => {
  const http = new FakeHttp()
    .once("GET", "/assignment/accounts", 200, { accountList: [{ accountId: "111", accountName: "prod", emailAddress: "p@x" }], nextToken: "n1" })
    .once("GET", "/assignment/accounts", 200, { accountList: [{ accountId: "222", accountName: "dev" }] })
    .once("GET", "account_id=111", 200, { roleList: [{ roleName: "Admin" }, { roleName: "ReadOnly" }] })
    .once("GET", "account_id=222", 200, { roleList: [] });
  const answer = await checked(http, ssoCreds(), "cloud.accounts_and_roles");
  expect(answer.accounts[0].roles).toEqual(["Admin", "ReadOnly"]);
  expect(answer.accounts[1].name).toBe("dev");
  expect(http.sent[0].url.startsWith("https://portal.sso.eu-west-1.amazonaws.com/assignment/accounts")).toBe(true);
  expect(http.sent[1].url).toContain("next_token=n1");
  expect(header(http.sent[0].headers, "x-amz-sso_bearer_token")).toBe("sso-at");
});

test("the options to bind are each account and role the identity then reads back", async () => {
  const http = new FakeHttp()
    .once("GET", "/assignment/accounts", 200, { accountList: [{ accountId: "111", accountName: "prod" }] })
    .once("GET", "account_id=111", 200, { roleList: [{ roleName: "Admin" }, { roleName: "ReadOnly" }] })
    .once("GET", "/federation/credentials?account_id=111&role_name=ReadOnly", 200, roleCredentials("ASIA"));
  expect(await checked(http, ssoCreds(), "cloud.options")).toEqual([
    { value: "111/Admin", label: "prod · Admin" },
    { value: "111/ReadOnly", label: "prod · ReadOnly" },
  ]);
  const answer = await checked(http, ssoCreds(), "cloud.identity", { binding: "111/ReadOnly" });
  expect([answer.account, answer.role]).toEqual(["111", "ReadOnly"]);
});

test("identity buys role credentials", async () => {
  const http = new FakeHttp().once("GET", "/federation/credentials?account_id=111&role_name=ReadOnly", 200, roleCredentials("ASIA", 4102444800000));
  const answer = await checked(http, ssoCreds(), "cloud.identity", { account: "111", role: "ReadOnly" });
  expect(answer.access_key_id).toBe("ASIA");
  expect(answer.session_token).toBe("t");
  expect(answer.expires_at).toBe("2100-01-01T00:00:00Z");
});

test("a refused sso token is an auth error", async () => {
  const http = new FakeHttp().once("GET", "/federation/credentials", 401, "{}");
  expect((await failure(checked(http, ssoCreds(), "cloud.identity", { account: "1", role: "r" }))).kind).toBe("auth");
});

test("console credentials report their identity through sts", async () => {
  const http = new FakeHttp().always("POST", "sts.us-east-1.amazonaws.com", 200, CALLER);
  const answer = await checked(http, consoleCreds(), "cloud.identity");
  expect(answer.account).toBe("123456789012");
  expect(answer.arn).toBe("arn:aws:iam::123456789012:user/ana");
  expect(answer.access_key_id).toBe("ASIA1");
  expect(answer.expires_at).toBe("2100-01-01T00:00:00Z");
  expect(header(http.sent[0].headers, "authorization")).toContain("Credential=ASIA1/");
  expect(http.sent[0].body).toBe("Action=GetCallerIdentity&Version=2011-06-15");
  const roles = await checked(http, consoleCreds(), "cloud.accounts_and_roles");
  expect(roles.accounts[0].roles).toEqual([]);
  const options = await (await aws(http)).accounts(consoleCreds());
  expect(options[0].label).toBe("ana");
});

test("signing in through sso chooses no account the application does", async () => {
  const http = new FakeHttp();
  const options = await (await aws(http)).accounts(creds("sso-at", { region: "eu-west-1", start_url: "https://acme.awsapps.com/start" }));
  expect(options).toHaveLength(1);
  expect(options[0].label).toBe("acme");
  expect(options[0].settings.account).toBeUndefined();
  expect(options[0].settings.role).toBeUndefined();
  expect(http.sent).toHaveLength(0);
});

test("the application picks the account and then one of its roles", async () => {
  const listing = new FakeHttp().once("GET", "/assignment/accounts", 200, {
    accountList: [
      { accountId: "111", accountName: "prod" },
      { accountId: "222", accountName: "dev" },
    ],
  });
  expect(await checked(listing, ssoCreds(), "cloud.options", { field: "account" })).toEqual([
    { value: "111", label: "prod" },
    { value: "222", label: "dev" },
  ]);
  const roles = new FakeHttp().once("GET", "/assignment/roles", 200, { roleList: [{ roleName: "Admin" }, { roleName: "Deploy" }] });
  expect(await checked(roles, ssoCreds(), "cloud.options", { field: "role", chosen: { account: "222" } })).toEqual([
    { value: "Admin", label: "Admin" },
    { value: "Deploy", label: "Deploy" },
  ]);
  expect(roles.sent[0].url).toContain("account_id=222");
  expect(await checked(new FakeHttp(), ssoCreds(), "cloud.options", { field: "role" })).toEqual([]);
  const profiles = [{ environment: { value: "prod" }, account: { value: "222" }, role: { value: "Deploy" } }];
  const http = new FakeHttp().once("GET", "/federation/credentials?account_id=222&role_name=Deploy", 200, roleCredentials("ASIA"));
  const identity = await checked(http, ssoCreds(), "cloud.identity", { profiles, environment: "prod" });
  expect([identity.account, identity.role]).toEqual(["222", "Deploy"]);
});

test("the account and role asked for win over the ones chosen at sign in", async () => {
  const chosen = creds("sso-at", { region: "eu-west-1", account: "111", role: "Admin" });
  const http = new FakeHttp().once("GET", "/federation/credentials?account_id=222&role_name=Deploy", 200, roleCredentials("ASIB", 4102444800000));
  const asked = await checked(http, chosen, "cloud.identity", { account: "222", role: "Deploy" });
  expect([asked.account, asked.role]).toEqual(["222", "Deploy"]);
  const kept = new FakeHttp().once("GET", "/federation/credentials?account_id=111&role_name=Admin", 200, roleCredentials("ASIC", 4102444800000));
  expect((await checked(kept, chosen, "cloud.identity")).access_key_id).toBe("ASIC");
});

test("console credentials answer for their own account whatever is asked", async () => {
  const http = new FakeHttp().always("POST", "sts.us-east-1.amazonaws.com", 200, CALLER);
  expect((await checked(http, consoleCreds(), "cloud.identity", { account: "123456789012" })).access_key_id).toBe("ASIA1");
});

test("an access key is kept as json keys", async () => {
  const spec = (await aws()).alternatives(PT)[1].auth;
  expect(spec.kind).toBe("token");
  expect(spec.form).toBe("json");
  expect(spec.fields.map((field: any) => [field.name, field.secret, field.setting])).toEqual([
    ["accessKeyId", false, false],
    ["secretAccessKey", true, false],
  ]);
});

test("the application binds an account and role to each environment", async () => {
  const http = new FakeHttp();
  const listed = valuesOf(await checked(http, ssoCreds(), "cloud.options", { field: "environment" }));
  expect(listed).toContain("develop");
  expect(listed).toContain("prod");
  expect(http.sent).toHaveLength(0);
  const typed = valuesOf(await checked(http, ssoCreds(), "cloud.options", { field: "environment", query: "PRO" }));
  expect(typed).toContain("prod");
  expect(typed).not.toContain("develop");
  const profiles = [
    { environment: { value: "develop", label: "Develop" }, account: { value: "111/Dev" } },
    { environment: { value: "prod", label: "Produção" }, account: { value: "222/Deploy" } },
  ];
  const fetched = new FakeHttp()
    .once("GET", "/federation/credentials?account_id=222&role_name=Deploy", 200, roleCredentials("ASIA"))
    .once("GET", "/federation/credentials?account_id=111&role_name=Dev", 200, roleCredentials("ASIA"));
  const prd = await checked(fetched, ssoCreds(), "cloud.identity", { profiles, environment: "Produção" });
  expect([prd.account, prd.role]).toEqual(["222", "Deploy"]);
  expect((await checked(fetched, ssoCreds(), "cloud.identity", { profiles })).account).toBe("111");
});

test("the role may be skipped when the account has none but the account may not", async () => {
  const each = (await aws()).presentation(PT).bindings[0].each;
  expect(each.fields.map((field: any) => [field.key, field.required, field.skippable === true])).toEqual([
    ["account", true, false],
    ["role", true, true],
  ]);
});

test("the listing summarizes the binding by the account alone", async () => {
  expect((await aws()).presentation(PT).bindings[0].summary.parts).toEqual(["{account}"]);
});
