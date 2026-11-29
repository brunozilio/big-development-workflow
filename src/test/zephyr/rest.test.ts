import { expect, test } from "bun:test";

import { FakeHttp, failure } from "../connector.ts";
import { restCreds, zephyr } from "./fake.ts";

const BASE = "https://api.zephyrscale.smartbear.com/v2";

const bodyOf = (http: FakeHttp, at: number) => JSON.parse(http.sent[at].body ?? "null");

test("the smartbear sign in is the default and an api token the alternative", async () => {
  const loaded = await zephyr();
  expect(loaded.provider().auth.kind).toBe("loopback");
  const alternatives = loaded.alternatives("pt");
  expect(alternatives).toHaveLength(1);
  const [alternative] = alternatives;
  expect([alternative.key, alternative.label]).toEqual(["api_token", "Usar API token"]);
  const spec = alternative.auth;
  expect(spec.kind).toBe("token");
  expect(spec.form).toBe("json");
  expect(spec.fields.map((field: any) => field.name)).toEqual(["region", "token"]);
  expect(spec.fields[0].value).toBe("us");
  expect(spec.fields[0].setting).toBe(true);
  expect(spec.fields[0].help).toContain("eu");
  expect(spec.fields[1].setting).toBe(false);
  expect(spec.fields[1].help).toContain("Zephyr API Access Tokens");
});

test("an api token reaches the rest api of its region and keeps the region", async () => {
  const page = { values: [{ id: 10, key: "BIG", name: "Big" }], isLast: true };
  const http = new FakeHttp().once("GET", "/v2/projects?startAt=0&maxResults=50", 200, page);
  const accounts = await (await zephyr({ http, creds: restCreds({ region: "eu" }) })).accounts();
  expect(accounts).toHaveLength(1);
  expect(accounts[0].settings).toEqual({ region: "eu", project: "BIG", shown: { projects: ["BIG"] } });
  expect(http.sent[0].url).toBe("https://eu.api.zephyrscale.smartbear.com/v2/projects?startAt=0&maxResults=50");
  expect(http.sent[0].headers?.authorization).toBe("Bearer zt");
  const plain = new FakeHttp().once("GET", "/projects", 200, page);
  await (await zephyr({ http: plain, creds: restCreds({}) })).accounts();
  expect(plain.sent[0].url.startsWith(`${BASE}/`)).toBe(true);
  const wrong = await failure((await zephyr({ http: new FakeHttp(), creds: restCreds({ region: "mars" }) })).accounts());
  expect(wrong.kind).toBe("permanent");
  expect(wrong.message).toContain("us, eu");
});

test("over rest a case is created given its steps and linked to the issue", async () => {
  const http = new FakeHttp()
    .once("GET", "/issuelinks/BIG-1/testcases", 200, "[]")
    .once("GET", "/testcases/nextgen", 200, { values: [], nextStartAtId: null, limit: 50 })
    .once("POST", "/testcases/BIG-T7/teststeps", 201, { id: 1 })
    .once("POST", "/testcases/BIG-T7/links/issues", 201, { id: 2 })
    .once("POST", "/testcases", 201, { id: 7, key: "BIG-T7" });
  const args = { title: "Login works", issue: "BIG-1", issue_id: "10001", steps: [{ action: "open", expected: "in" }] };
  const loaded = await zephyr({ http, creds: restCreds({ project: "BIG" }) });
  expect(await loaded.call("tests.create_case", args, { key: "k1" })).toEqual({ ref: "BIG-T7", title: "Login works", url: "", created: true });
  const shown = http.sent.map((request) => `${request.method ?? "GET"} ${request.url}`);
  expect(shown[0]).toBe(`GET ${BASE}/issuelinks/BIG-1/testcases`);
  expect(shown[1].startsWith(`GET ${BASE}/testcases/nextgen?projectKey=BIG&nameOrKey=Login+works&limit=50`)).toBe(true);
  expect(shown[2]).toBe(`POST ${BASE}/testcases`);
  expect(bodyOf(http, 2).projectKey).toBe("BIG");
  expect(bodyOf(http, 3)).toEqual({ mode: "OVERWRITE", items: [{ inline: { description: "open", expectedResult: "in" } }] });
  expect(bodyOf(http, 4)).toEqual({ issueId: 10001 });
});

test("over rest a cycle is finished by putting it back with the new status", async () => {
  const http = new FakeHttp()
    .once("GET", "/statuses", 200, { values: [{ id: 3, name: "Done" }], isLast: true })
    .once("GET", "/testcycles/OPS-R4", 200, { id: 4, key: "OPS-R4", name: "Sprint", project: { id: 1 }, status: { id: 1 } })
    .once("PUT", "/testcycles/OPS-R4", 200, "");
  const loaded = await zephyr({ http, creds: restCreds({}) });
  expect(await loaded.call("tests.finish_cycle", { cycle: "OPS-R4", status: "done" }, { key: "" })).toEqual({ ref: "OPS-R4", status: "Done" });
  expect(http.sent[0].url).toContain("projectKey=OPS");
  expect(http.sent[0].url).toContain("statusType=TEST_CYCLE");
  expect(bodyOf(http, 2)).toEqual({ id: 4, key: "OPS-R4", name: "Sprint", project: { id: 1 }, status: { id: 3 } });
});
