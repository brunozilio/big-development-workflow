import { expect, test } from "bun:test";

import { FakeHttp } from "../connector.ts";
import { call } from "./setup.ts";

const issue = (key: string, kind: string, level: number) => ({
  key,
  fields: { summary: key, status: { name: "A fazer" }, issuetype: { name: kind, subtask: level === -1, hierarchyLevel: level } },
});

const refs = (found: { issues?: any[] }) => (found.issues ?? []).map((one) => [one.ref, one.type, one.sprint === true]);

const pick = (query: string, extra: Record<string, unknown> = {}) => ({ query, pick: true, ...extra });

test("a full key is read directly and marked when it is in an open sprint", async () => {
  const http = new FakeHttp()
    .once("GET", "/issue/BIG-7", 200, issue("BIG-7", "História", 0))
    .once("POST", "/search/jql", 200, { isLast: true, issues: [{ key: "BIG-7" }] });
  const found = await call(http, "tracker.search", pick(" big-7 "));
  expect(refs(found)).toEqual([["BIG-7", "História", true]]);
  expect(http.sent[0].url).toContain("/issue/BIG-7");
  expect(JSON.parse(http.sent[1].body ?? "{}").jql).toBe('key in ("BIG-7") AND sprint in openSprints()');
  expect(http.sent).toHaveLength(2);
});

test("picking keeps only the root work items, never epics or subtasks", async () => {
  const page = {
    isLast: true,
    issues: [
      issue("BIG-1", "Story", 0),
      issue("BIG-2", "Task", 0),
      issue("BIG-3", "Bug", -1),
      issue("BIG-4", "Defeito", 0),
      issue("BIG-5", "Spike", 0),
      issue("BIG-6", "Epic", 1),
    ],
  };
  const http = new FakeHttp()
    .once("POST", "/search/jql", 200, page)
    .once("POST", "/search/jql", 200, { isLast: true, issues: [{ key: "BIG-5" }] });
  const found = await call(http, "tracker.search", pick("login"));
  expect(refs(found)).toEqual([
    ["BIG-1", "Story", false],
    ["BIG-2", "Task", false],
    ["BIG-4", "Defeito", false],
    ["BIG-5", "Spike", true],
  ]);
  expect(JSON.parse(http.sent[0].body ?? "{}").jql).toBe('project = "BIG" AND text ~ "login" AND issuetype not in subTaskIssueTypes() ORDER BY updated DESC');
});

test("a bare number reads the key in the project and also searches the text", async () => {
  const page = { isLast: true, issues: [issue("BIG-42", "Story", 0), issue("BIG-9", "Bug", 0)] };
  const http = new FakeHttp()
    .once("GET", "/issue/BIG-42", 200, issue("BIG-42", "Story", 0))
    .once("POST", "/search/jql", 200, page)
    .once("POST", "/search/jql", 200, { isLast: true, issues: [] });
  const found = await call(http, "tracker.search", pick("42"));
  expect(refs(found)).toEqual([
    ["BIG-42", "Story", false],
    ["BIG-9", "Bug", false],
  ]);
  expect(http.sent[0].url).toContain("/issue/BIG-42");
});

test("a key that does not exist finds nothing instead of failing", async () => {
  const http = new FakeHttp().once("GET", "/issue/BIG-999", 404, { errorMessages: ["x"] });
  expect(await call(http, "tracker.search", pick("BIG-999"))).toEqual({ issues: [], cursor: null });
});

test("a key typed with spaces or another dash is still read as the key", async () => {
  for (const typed of ["FIRP25XPTO - 2532", "firp25xpto–2532", " FIRP25XPTO -2532 ", "https://acme.atlassian.net/browse/FIRP25XPTO-2532"]) {
    const http = new FakeHttp()
      .once("GET", "/issue/FIRP25XPTO-2532", 200, issue("FIRP25XPTO-2532", "Story", 0))
      .once("POST", "/search/jql", 200, { isLast: true, issues: [] });
    const found = await call(http, "tracker.search", pick(typed));
    expect(refs(found)).toEqual([["FIRP25XPTO-2532", "Story", false]]);
    expect(http.sent[0].url).toContain("/issue/FIRP25XPTO-2532");
    expect(http.sent).toHaveLength(2);
  }
});

test("a key and number split by a space is tried as a key and as text", async () => {
  const http = new FakeHttp()
    .once("GET", "/issue/FIRP25XPTO-2532", 200, issue("FIRP25XPTO-2532", "Bug", 0))
    .once("POST", "/search/jql", 200, { isLast: true, issues: [] })
    .once("POST", "/search/jql", 200, { issues: [] });
  const found = await call(http, "tracker.search", pick("firp25xpto 2532"));
  expect(refs(found)).toEqual([["FIRP25XPTO-2532", "Bug", false]]);
  expect(http.sent[0].url).toContain("/issue/FIRP25XPTO-2532");
});

test("the exact key shows whatever its type but never as a subtask", async () => {
  const http = new FakeHttp()
    .once("GET", "/issue/BIG-8", 200, issue("BIG-8", "Tarefa", 0))
    .once("POST", "/search/jql", 200, { isLast: true, issues: [] });
  const found = await call(http, "tracker.search", pick("BIG-8"));
  expect(refs(found)).toEqual([["BIG-8", "Tarefa", false]]);
  const sub = new FakeHttp().once("GET", "/issue/BIG-9", 200, issue("BIG-9", "Subtarefa", -1));
  const subtask = await call(sub, "tracker.search", pick("BIG-9"));
  expect(subtask).toEqual({ issues: [], cursor: null });
});

test("when the issue read answers something else the key is found by JQL", async () => {
  const http = new FakeHttp()
    .once("GET", "/issue/BIG-5", 404, { errorMessages: ["x"] })
    .once("POST", "/search/jql", 200, { isLast: true, issues: [issue("BIG-5", "Story", 0)] })
    .once("POST", "/search/jql", 200, { issues: [] });
  const found = await call(http, "tracker.search", pick("BIG-5"));
  expect(refs(found)).toEqual([["BIG-5", "Story", false]]);
  expect(JSON.parse(http.sent[1].body ?? "{}").jql).toBe('key = "BIG-5"');
});

test("without a level on the issue the project types say which are root", async () => {
  const bare = (key: string, kind: string) => ({ key, fields: { summary: key, status: { name: "A fazer" }, issuetype: { name: kind } } });
  const page = { isLast: true, issues: [bare("APP-1", "Épico"), bare("APP-2", "História")] };
  const types = { issueTypes: [{ name: "Épico", hierarchyLevel: 1 }, { name: "História", hierarchyLevel: 0 }] };
  const http = new FakeHttp()
    .once("POST", "/search/jql", 200, page)
    .once("GET", "/issue/createmeta/APP/issuetypes", 200, types)
    .once("POST", "/search/jql", 200, { isLast: true, issues: [] });
  const found = await call(http, "tracker.search", pick("login", { project: "APP" }));
  expect(refs(found)).toEqual([["APP-2", "História", false]]);
});