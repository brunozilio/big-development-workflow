import { expect, test } from "bun:test";

import { FakeHttp, checkedCall, connector, failure } from "./connector.ts";

test("a connector loads and answers through the fake http", async () => {
  const http = new FakeHttp().once("GET", "/user", 200, { login: "octo" });
  const github = await connector("github", { http });
  expect(await github.accounts()).toEqual([{ id: "octo", label: "octo", settings: { login: "octo" } }]);
  expect(github.http.sentTo("GET", "/user")).toHaveLength(1);
});

test("an answer the fake does not know fails as permanent", async () => {
  const github = await connector("github");
  const refused = await failure(github.accounts());
  expect(refused.kind).toBe("permanent");
  expect(refused.message).toContain("no fake answer for GET");
});

test("a declared action is checked against its output schema", async () => {
  const http = new FakeHttp().once("GET", "/user/repos", 200, [{ full_name: "acme/app", default_branch: "main" }]);
  const github = await connector("github", { http });
  const answer = await checkedCall(github, "code.repos", {});
  expect(Array.isArray(answer) || typeof answer === "object").toBe(true);
});
