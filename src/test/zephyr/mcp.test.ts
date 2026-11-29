import { expect, test } from "bun:test";

import { carriesTag, label, marked } from "sdk/connectors/idempotency.ts";
import { NO_PROJECT } from "sdk/connectors/index.ts";

import { failure } from "../connector.ts";
import { SERVER, ZephyrMcp, call, mcpCreds, noMore, plain, zephyr } from "./fake.ts";

const k1 = async () => label((await zephyr()).ctx, "k1");

test("the sign in is the configured mcp server asking for the api scope", async () => {
  const asked: [string, any][] = [];
  const oauth = (name: string, args: any) => {
    asked.push([name, args]);
    if (name === "oauth.mcp.begin") return { url: "https://auth.test/authorize?scope=api", state: "s", verifier: "v", redirect_uri: args.redirect };
    return { access_token: "at", refresh_token: "rt", expires_at: null, scope: null, client: null, extra: null };
  };
  const loaded = await zephyr({ oauth });
  const signIn = loaded.module.signIn;
  expect(loaded.provider().auth.kind).toBe("loopback");
  expect(signIn.name({}, loaded.ctx)).toBe(SERVER);
  expect(signIn.port({}, loaded.ctx)).toBe(33418);
  const started = signIn.begin({ port: 33418 }, loaded.ctx);
  const flow = { server: SERVER, redirect: "http://127.0.0.1:33418/oauth/callback", scopes: ["api"] };
  expect(asked[0]).toEqual(["oauth.mcp.begin", { ...flow, port: 33418 }]);
  expect(started.redirect_uri).toBe("http://127.0.0.1:33418/oauth/callback");
  const grant = signIn.exchange({ authorization: started, code: "c1", now: 1000 }, loaded.ctx);
  expect(asked[1]).toEqual(["oauth.mcp.exchange", { ...flow, authorization: started, code: "c1", now: 1000 }]);
  expect(grant.access_token).toBe("at");
  signIn.refresh({ grant, now: 1000 }, loaded.ctx);
  expect(asked[2]).toEqual(["oauth.mcp.refresh", { ...flow, grant, now: 1000 }]);
  expect(loaded.presentation("pt").group).toBe("tests");
  expect(loaded.module.events).toBeUndefined();
});

test("a new case is created given its steps and linked to the issue", async () => {
  const mcp = new ZephyrMcp()
    .answer("zephyr_get_issue_link_test_cases", { result: [] })
    .answer("zephyr_get_test_cases", { values: [], nextStartAtId: null, limit: 50 })
    .answer("zephyr_create_test_case", { id: 7, key: "BIG-T7", self: "https://api/7" })
    .answer("zephyr_create_test_case_steps", { id: 1 })
    .answer("zephyr_create_test_case_issue_link", { id: 2 });
  const args = {
    title: "Login works",
    objective: "o",
    labels: ["auto"],
    issue: "BIG-1",
    issue_id: "10001",
    steps: [{ action: "open", data: "user", expected: "logged in" }, { action: "leave", expected: "out" }],
  };
  expect(await call(mcp, "tests.create_case", args)).toEqual({ ref: "BIG-T7", title: "Login works", url: "", created: true });
  const calls = mcp.calls();
  expect(calls.map(([name]) => name)).toEqual([
    "zephyr_get_issue_link_test_cases",
    "zephyr_get_test_cases",
    "zephyr_create_test_case",
    "zephyr_create_test_case_steps",
    "zephyr_create_test_case_issue_link",
  ]);
  expect(calls[0][1]).toEqual({ issueKey: "BIG-1" });
  expect(calls[1][1]).toEqual({ projectKey: "BIG", nameOrKey: "Login works", limit: 50 });
  expect(calls[2][1]).toEqual({ projectKey: "BIG", name: "Login works", objective: "o", labels: ["auto", await k1()] });
  expect(calls[3][1].mode).toBe("OVERWRITE");
  expect(calls[3][1].items).toEqual([
    { inline: { description: "open", testData: "user", expectedResult: "logged in" } },
    { inline: { description: "leave", expectedResult: "out" } },
  ]);
  expect(calls[4][1]).toEqual({ testCaseKey: "BIG-T7", issueId: 10001 });
  expect(mcp.reached().every((reached) => reached.url === SERVER && reached.token === "zt")).toBe(true);
});

test("a case already linked with the same title is reused", async () => {
  const mcp = new ZephyrMcp()
    .answer("zephyr_get_issue_link_test_cases", { result: [{ key: "BIG-T1" }, { key: "BIG-T2" }] })
    .answer("zephyr_get_test_case", { key: "BIG-T1", name: "Other" })
    .answer("zephyr_get_test_case", { key: "BIG-T2", name: "login  WORKS" });
  const args = { title: "Login works", issue: "BIG-1", issue_id: 10001, steps: [{ action: "a" }] };
  expect(await call(mcp, "tests.create_case", args)).toEqual({ ref: "BIG-T2", title: "login  WORKS", url: "", created: false });
  expect(mcp.calls().every(([name]) => !name.startsWith("zephyr_create"))).toBe(true);
});

test("the cases of an issue carry their titles", async () => {
  const mcp = new ZephyrMcp()
    .answer("zephyr_get_issue_link_test_cases", { result: [{ key: "BIG-T1", version: 1 }] })
    .answer("zephyr_get_test_case", { key: "BIG-T1", name: "Login" });
  expect(await call(mcp, "tests.cases", { issue: "BIG-1" })).toEqual([{ ref: "BIG-T1", title: "Login" }]);
});

test("a result is recorded with the remote status and milliseconds", async () => {
  const mcp = new ZephyrMcp().answer("zephyr_create_test_execution", { id: 99, self: "https://api/99" });
  const args = { case: "OPS-T3", cycle: "OPS-R1", status: "not_run", comment: "c", seconds: 1.5 };
  expect(await plain(mcp, {}, "tests.record", args)).toEqual({ ref: "99" });
  expect(mcp.calls()[0][1]).toEqual({
    projectKey: "OPS",
    testCaseKey: "OPS-T3",
    testCycleKey: "OPS-R1",
    statusName: "Not Executed",
    comment: "c",
    executionTime: 1500,
  });
  for (const [status, remote] of [["passed", "Pass"], ["failed", "Fail"], ["blocked", "Blocked"]]) {
    const each = new ZephyrMcp()
      .answer("zephyr_get_test_executions", { values: [], nextStartAtId: null, limit: 50 })
      .answer("zephyr_create_test_execution", { id: 1 });
    await call(each, "tests.record", { case: "BIG-T1", cycle: "BIG-R1", status });
    expect(each.calls()[1][1].statusName).toBe(remote);
  }
  const untouched = new ZephyrMcp();
  expect((await failure(call(untouched, "tests.record", { case: "BIG-T1", cycle: "BIG-R1", status: "ok" }))).kind).toBe("permanent");
  expect(untouched.calls()).toHaveLength(0);
});

test("a cycle is created and linked to the issue", async () => {
  const mcp = new ZephyrMcp().answer("zephyr_create_test_cycle", { id: 5, key: "BIG-R5" }).answer("zephyr_create_test_cycle_issue_link", { id: 6 });
  expect(await plain(mcp, { project: "BIG" }, "tests.create_cycle", { title: "Run 1", issue_id: 42 })).toEqual({ ref: "BIG-R5", url: "" });
  const calls = mcp.calls();
  expect(calls[0][1]).toEqual({ projectKey: "BIG", name: "Run 1" });
  expect(calls[1][1]).toEqual({ testCycleIdOrKey: "BIG-R5", issueId: 42 });
});

test("without a project a case is blocked before any write", async () => {
  const mcp = new ZephyrMcp();
  expect((await failure(plain(mcp, {}, "tests.create_case", { title: "T" }, "k"))).message).toBe(`blocked: ${NO_PROJECT}`);
  expect(mcp.calls()).toHaveLength(0);
});

test("without a chosen project the case goes to the project of its issue", async () => {
  const mcp = new ZephyrMcp().answer("zephyr_get_issue_link_test_cases", { result: [] }).answer("zephyr_create_test_case", { key: "DEMO-T1" });
  expect((await plain(mcp, {}, "tests.create_case", { title: "T", issue: "DEMO-17" })).ref).toBe("DEMO-T1");
  expect(mcp.calls()[1][1].projectKey).toBe("DEMO");
});

test("a case goes into the folder of its issue made once", async () => {
  const args = { title: "T", issue: "DEMO-17", folder: "DEMO-17" };
  const making = new ZephyrMcp()
    .answer("zephyr_get_issue_link_test_cases", { result: [] })
    .answer("zephyr_get_folders", { values: [{ id: 3, name: "DEMO-17", parentId: 9 }], isLast: true })
    .answer("zephyr_create_folder", { id: 41, self: "https://api/folders/41" })
    .answer("zephyr_create_test_case", { key: "DEMO-T1" });
  await plain(making, {}, "tests.create_case", args);
  expect(making.calls()[2][1]).toEqual({ projectKey: "DEMO", name: "DEMO-17", folderType: "TEST_CASE" });
  expect(making.calls()[3][1].folderId).toBe(41);
  const found = new ZephyrMcp()
    .answer("zephyr_get_issue_link_test_cases", { result: [] })
    .answer("zephyr_get_folders", { values: [{ id: 41, name: "DEMO-17", parentId: null }], isLast: true })
    .answer("zephyr_create_test_case", { key: "DEMO-T2" });
  await plain(found, {}, "tests.create_case", args);
  expect(found.calls().map(([name]) => name)).not.toContain("zephyr_create_folder");
  expect(found.calls()[2][1].folderId).toBe(41);
});

test("projects are paged filtered and the only one becomes the account project", async () => {
  const first = Array.from({ length: 50 }, (_, n) => ({ id: n, key: `P${n}` }));
  const mcp = new ZephyrMcp()
    .answer("zephyr_get_projects", { values: first, isLast: false })
    .answer("zephyr_get_projects", { values: [{ id: 77, key: "APP" }], isLast: true });
  expect(await call(mcp, "tests.projects", { query: "app" })).toEqual([{ id: "77", key: "APP", name: "APP" }]);
  expect(mcp.calls()[1][1]).toEqual({ startAt: 50, maxResults: 50 });
  const single = new ZephyrMcp().answer("zephyr_get_projects", { values: [{ id: 1, key: "BIG" }] });
  const options = await (await zephyr({ mcp: single, creds: mcpCreds({}) })).accounts();
  expect(options[0].settings).toEqual({ project: "BIG", shown: { projects: ["BIG"] } });
});

test("a retried cycle with the same key is found by its marker and not created again", async () => {
  const first = new ZephyrMcp().answer("zephyr_get_test_cycles", noMore("next")).answer("zephyr_create_test_cycle", { id: 5, key: "BIG-R5" });
  expect(await call(first, "tests.create_cycle", { title: "Run 1", description: "d" })).toEqual({ ref: "BIG-R5", url: "" });
  expect(first.calls()[0][1]).toEqual({ projectKey: "BIG", maxResults: 1000, startAt: 0 });
  const stored = String(first.calls()[1][1].description ?? "");
  const { ctx } = await zephyr();
  expect(stored.startsWith("d")).toBe(true);
  expect(carriesTag(ctx, stored, "k1")).toBe(true);
  expect(stored).not.toContain("<");
  const other = { id: 4, key: "BIG-R4", name: "Run 1", description: marked(ctx.connectors.marker, "d", "k0") };
  const mine = { id: 5, key: "BIG-R5", name: "Run 1", description: `<p>${stored}</p>` };
  const retried = new ZephyrMcp()
    .answer("zephyr_get_test_cycles", { values: [other], isLast: false })
    .answer("zephyr_get_test_cycles", { values: [mine], isLast: true });
  expect(await call(retried, "tests.create_cycle", { title: "Run 1", description: "d" })).toEqual({ ref: "BIG-R5", url: "" });
  expect(retried.calls()[1][1].startAt).toBe(1);
  expect(retried.calls().every(([name]) => !name.startsWith("zephyr_create"))).toBe(true);
});

test("a retried result with the same key is found by its marker and not recorded again", async () => {
  const args = { case: "BIG-T1", cycle: "BIG-R1", status: "passed" };
  const first = new ZephyrMcp()
    .answer("zephyr_get_test_executions", noMore("nextStartAtId"))
    .answer("zephyr_create_test_execution", { id: 9, key: "BIG-E9" });
  expect(await call(first, "tests.record", args)).toEqual({ ref: "BIG-E9" });
  expect(first.calls()[0][1]).toEqual({ projectKey: "BIG", testCycle: "BIG-R1", testCase: "BIG-T1", limit: 50 });
  const stored = String(first.calls()[1][1].comment ?? "");
  expect(carriesTag((await zephyr()).ctx, stored, "k1")).toBe(true);
  expect(stored.startsWith("\n")).toBe(false);
  const retried = new ZephyrMcp()
    .answer("zephyr_get_test_executions", { values: [{ id: 8, key: "BIG-E8", comment: null }], nextStartAtId: 9, limit: 1 })
    .answer("zephyr_get_test_executions", { values: [{ id: 9, key: "BIG-E9", comment: stored }], nextStartAtId: null, limit: 1 });
  expect(await call(retried, "tests.record", args)).toEqual({ ref: "BIG-E9" });
  expect(retried.calls()[1][1].startAtId).toBe(9);
  expect(retried.calls().every(([name]) => !name.startsWith("zephyr_create"))).toBe(true);
});

test("a retried case with the same key is found by its label and not created again", async () => {
  const args = { title: "Login works", labels: ["auto"] };
  const first = new ZephyrMcp().answer("zephyr_get_test_cases", noMore("nextStartAtId")).answer("zephyr_create_test_case", { id: 7, key: "BIG-T7" });
  expect(await call(first, "tests.create_case", args)).toEqual({ ref: "BIG-T7", title: "Login works", url: "", created: true });
  const stored = first.calls()[1][1].labels;
  expect(stored).toEqual(["auto", await k1()]);
  const retried = new ZephyrMcp()
    .answer("zephyr_get_test_cases", { values: [{ id: 6, key: "BIG-T6", name: "Login works", labels: ["auto"] }], nextStartAtId: 7, limit: 1 })
    .answer("zephyr_get_test_cases", { values: [{ id: 7, key: "BIG-T7", name: "Login works", labels: stored }], nextStartAtId: null, limit: 1 });
  expect(await call(retried, "tests.create_case", args)).toEqual({ ref: "BIG-T7", title: "Login works", url: "", created: false });
  expect(retried.calls()[1][1].startAtId).toBe(7);
  expect(retried.calls().every(([name]) => !name.startsWith("zephyr_create"))).toBe(true);
});

test("a result with the issue id is linked to the issue", async () => {
  const mcp = new ZephyrMcp()
    .answer("zephyr_create_test_execution", { id: 9, key: "BIG-E9" })
    .answer("zephyr_create_test_execution_issue_link", {});
  const args = { case: "BIG-T1", cycle: "BIG-R1", status: "passed", issue_id: "10009" };
  expect(await plain(mcp, {}, "tests.record", args)).toEqual({ ref: "BIG-E9" });
  expect(mcp.calls()[1]).toEqual(["zephyr_create_test_execution_issue_link", { testExecutionIdOrKey: "BIG-E9", issueId: 10009 }]);
});

test("a cycle is finished with the project's done status", async () => {
  const statuses = {
    values: [
      { id: 1, name: "Not Executed" },
      { id: 2, name: "Done", archived: true },
      { id: 3, name: "Concluído" },
    ],
    isLast: true,
  };
  const mcp = new ZephyrMcp().answer("zephyr_get_statuses", statuses).answer("zephyr_update_test_cycle", {});
  expect(await call(mcp, "tests.finish_cycle", { cycle: "OPS-R4", status: "done" })).toEqual({ ref: "OPS-R4", status: "Concluído" });
  expect(mcp.calls()[0][1].statusType).toBe("TEST_CYCLE");
  expect(mcp.calls()[0][1].projectKey).toBe("BIG");
  expect(mcp.calls()[1][1]).toEqual({ testCycleIdOrKey: "OPS-R4", statusId: 3 });
  const none = new ZephyrMcp().answer("zephyr_get_statuses", { values: [], isLast: true });
  expect(await call(none, "tests.finish_cycle", { cycle: "OPS-R4", status: "done" })).toEqual({ ref: "OPS-R4" });
  expect(none.calls()).toHaveLength(1);
});
