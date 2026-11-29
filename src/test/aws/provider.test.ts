import { expect, test } from "bun:test";

import { FakeHttp, creds, failure } from "../connector.ts";
import { PT, aws, checked, consoleCreds, header, ssoCreds } from "./setup.ts";

const CALLER =
  "<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/ana</Arn><UserId>AIDA</UserId><Account>123456789012</Account></GetCallerIdentityResult></GetCallerIdentityResponse>";

const roleCredentials = (accessKeyId: string, expiration?: number) => ({
  roleCredentials: { accessKeyId, secretAccessKey: "s", sessionToken: "t", ...(expiration === undefined ? {} : { expiration }) },
});

const valuesOf = (listed: { value: string }[]) => listed.map((option) => option.value);

const CALLBACK = { url: "http://127.0.0.1:9/api/leases/t", command: '"/bin/big" lease http://127.0.0.1:9/api/leases/t' };

async function keys(http: FakeHttp, given = ssoCreds(), args: Record<string, unknown> = {}) {
  const answer = await checked(http, given, "cloud.lease_callback", { ...args, callback: CALLBACK });
  expect(answer.type).toBe("application/json");
  return JSON.parse(answer.body);
}

test("the cloud actions are the lease and the options", async () => {
  const actions = (await aws()).provider().actions;
  expect(actions.map((action: any) => action.name)).toEqual(["cloud.lease", "cloud.lease_callback", "cloud.options"]);
  expect(actions.filter((action: any) => action.secret).map((action: any) => action.name)).toEqual(["cloud.lease", "cloud.lease_callback"]);
});

test("the lease is a private profile whose credential process asks the callback", async () => {
  const http = new FakeHttp().once("GET", "/federation/credentials?account_id=111&role_name=Deploy", 200, roleCredentials("ASIA"));
  const declared = await checked(http, ssoCreds(), "cloud.lease", { binding: "111/Deploy", callback: CALLBACK });
  expect(declared.callback).toBe(true);
  expect(declared.env).toEqual({
    AWS_CONFIG_FILE: "{file:config}",
    AWS_PROFILE: "big",
    AWS_SDK_LOAD_CONFIG: "1",
    AWS_REGION: "eu-west-1",
    AWS_DEFAULT_REGION: "eu-west-1",
  });
  expect(declared.env.AWS_ACCESS_KEY_ID).toBeUndefined();
  expect(declared.files.config).toBe(`[profile big]\ncredential_process = ${CALLBACK.command}\nregion = eu-west-1\n`);
});

test("a lease without a callback command is refused", async () => {
  const http = new FakeHttp().always("GET", "/federation/credentials", 200, roleCredentials("ASIA"));
  expect((await failure(checked(http, ssoCreds(), "cloud.lease", { binding: "111/Deploy" }))).kind).toBe("permanent");
});

test("the profile leaves the region out when there is none", async () => {
  const module = (await aws()).module;
  expect(module.profileText("big", "x", undefined)).toBe("[profile big]\ncredential_process = x\n");
  expect(module.leaseOf("big", CALLBACK, undefined).env.AWS_REGION).toBeUndefined();
});

test("the identity becomes what a credential process prints", async () => {
  const module = (await aws()).module;
  const identity = { access_key_id: "AK", secret_access_key: "SK", session_token: "ST", region: "sa-east-1", expires_at: "2100-01-01T00:00:00Z" };
  expect(module.processCredentials(identity)).toEqual({
    Version: 1,
    AccessKeyId: "AK",
    SecretAccessKey: "SK",
    SessionToken: "ST",
    Expiration: "2100-01-01T00:00:00Z",
  });
  const unknown = module.processCredentials({ access_key_id: "AK", session_token: "", expires_at: "" });
  expect(unknown.Expiration).toBeUndefined();
  expect(unknown.SessionToken).toBeUndefined();
});

test("the options follow every page of accounts and roles", async () => {
  const http = new FakeHttp()
    .once("GET", "/assignment/accounts", 200, { accountList: [{ accountId: "111", accountName: "prod", emailAddress: "p@x" }], nextToken: "n1" })
    .once("GET", "/assignment/accounts", 200, { accountList: [{ accountId: "222", accountName: "dev" }] })
    .once("GET", "account_id=111", 200, { roleList: [{ roleName: "Admin" }, { roleName: "ReadOnly" }] })
    .once("GET", "account_id=222", 200, { roleList: [] });
  expect(await checked(http, ssoCreds(), "cloud.options")).toEqual([
    { value: "111/Admin", label: "prod · Admin" },
    { value: "111/ReadOnly", label: "prod · ReadOnly" },
    { value: "222", label: "dev" },
  ]);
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
  expect((await keys(http, ssoCreds(), { binding: "111/ReadOnly" })).AccessKeyId).toBe("ASIA");
  expect(http.sent.at(-1)?.url).toContain("account_id=111&role_name=ReadOnly");
});

test("the callback buys role credentials", async () => {
  const http = new FakeHttp().once("GET", "/federation/credentials?account_id=111&role_name=ReadOnly", 200, roleCredentials("ASIA", 4102444800000));
  expect(await keys(http, ssoCreds(), { account: "111", role: "ReadOnly" })).toEqual({
    Version: 1,
    AccessKeyId: "ASIA",
    SecretAccessKey: "s",
    SessionToken: "t",
    Expiration: "2100-01-01T00:00:00Z",
  });
});

test("a refused sso token is an auth error", async () => {
  const http = new FakeHttp().once("GET", "/federation/credentials", 401, "{}");
  expect((await failure(keys(http, ssoCreds(), { account: "1", role: "r" }))).kind).toBe("auth");
});

test("console credentials report their identity through sts", async () => {
  const http = new FakeHttp().always("POST", "sts.us-east-1.amazonaws.com", 200, CALLER);
  const answer = await keys(http, consoleCreds());
  expect(answer.AccessKeyId).toBe("ASIA1");
  expect(answer.SessionToken).toBe("st");
  expect(answer.Expiration).toBe("2100-01-01T00:00:00Z");
  expect(header(http.sent[0].headers, "authorization")).toContain("Credential=ASIA1/");
  expect(http.sent[0].body).toBe("Action=GetCallerIdentity&Version=2011-06-15");
  const declared = await checked(http, consoleCreds(), "cloud.lease", { callback: CALLBACK });
  expect(declared.env.AWS_REGION).toBe("us-east-1");
  expect(await checked(http, consoleCreds(), "cloud.options")).toEqual([{ value: "123456789012", label: "arn:aws:iam::123456789012:user/ana" }]);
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
  expect((await keys(http, ssoCreds(), { profiles, environment: "prod" })).AccessKeyId).toBe("ASIA");
  expect(http.sent.at(-1)?.url).toContain("account_id=222&role_name=Deploy");
});

test("the account and role asked for win over the ones chosen at sign in", async () => {
  const chosen = creds("sso-at", { region: "eu-west-1", account: "111", role: "Admin" });
  const http = new FakeHttp().once("GET", "/federation/credentials?account_id=222&role_name=Deploy", 200, roleCredentials("ASIB", 4102444800000));
  expect((await keys(http, chosen, { account: "222", role: "Deploy" })).AccessKeyId).toBe("ASIB");
  const kept = new FakeHttp().once("GET", "/federation/credentials?account_id=111&role_name=Admin", 200, roleCredentials("ASIC", 4102444800000));
  expect((await keys(kept, chosen)).AccessKeyId).toBe("ASIC");
});

test("console credentials answer for their own account whatever is asked", async () => {
  const http = new FakeHttp().always("POST", "sts.us-east-1.amazonaws.com", 200, CALLER);
  expect((await keys(http, consoleCreds(), { account: "123456789012" })).AccessKeyId).toBe("ASIA1");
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
  await keys(fetched, ssoCreds(), { profiles, environment: "Produção" });
  expect(fetched.sent.at(-1)?.url).toContain("account_id=222&role_name=Deploy");
  await keys(fetched, ssoCreds(), { profiles });
  expect(fetched.sent.at(-1)?.url).toContain("account_id=111&role_name=Dev");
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
