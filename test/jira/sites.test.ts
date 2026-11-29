import { expect, test } from "bun:test";

import { connector, creds, failure } from "../connector.ts";
import { session, structuredSession } from "./fake.ts";
import { CREDS, NO_PROJECT, NO_SITE, NO_SITES, call, jira, realSites } from "./setup.ts";

const poll = async (fake: ReturnType<typeof session>, cursor: string | null, watch: string[] = []) =>
  (await jira(fake)).invoke("poll", { creds: CREDS, cursor, watch });

function expectWindow(jql: string, projects: string, since: string) {
  const prefix = `${projects} AND updated >= "-`;
  const suffix = `m" ORDER BY updated ASC`;
  expect(jql.startsWith(prefix) && jql.endsWith(suffix)).toBe(true);
  const minutes = Number(jql.slice(prefix.length, jql.length - suffix.length));
  const elapsed = Math.floor((Date.now() - Date.parse(since)) / 60000);
  expect(minutes).toBeGreaterThan(elapsed);
  expect(minutes).toBeLessThanOrEqual(elapsed + 7);
}

test("the first poll starts the cursor and later polls read changes since it", async () => {
  const idle = session([]);
  const first = await poll(idle, null);
  expect(first.events).toEqual([]);
  expect(first.cursor).not.toBe("");
  expect(idle.calls).toEqual([]);
  const page = { isLast: true, issues: [{ key: "BIG-1", fields: { updated: "2024-01-02T10:00:00.000+0000" } }] };
  const detail = {
    key: "BIG-1",
    fields: {
      summary: "T",
      status: { name: "Feito" },
      created: "2023-12-01T00:00:00.000+0000",
      updated: "2024-01-02T10:00:00.000+0000",
      comment: {
        comments: [
          { id: "1", created: "2023-12-31T00:00:00.000+0000", body: "velho" },
          { id: "2", created: "2024-01-02T09:00:00.000+0000", author: { displayName: "Ana" }, body: "novo" },
        ],
      },
    },
    changelog: {
      histories: [
        {
          id: "h1",
          created: "2024-01-02T10:00:00.000+0000",
          author: { displayName: "Ana" },
          items: [{ field: "status", fromString: "Fazendo", toString: "Feito" }, { field: "labels", fromString: null, toString: null }],
        },
      ],
    },
  };
  const fake = session([page, detail]);
  const batch = await poll(fake, "2024-01-02T00:00:00Z");
  expect(batch.events.map((event: { kind: string }) => event.kind)).toEqual(["jira.comment.added", "jira.status.changed"]);
  expect(batch.events[0].data.body).toBe("novo");
  expect(batch.events[0].data.author).toEqual({ id: "Ana", name: "Ana" });
  expect(batch.events[1].data.to).toBe("Feito");
  expect(batch.events[1].id).toBe("jira:BIG-1:status:h1");
  expect(batch.events[1].at).toBe("2024-01-02T10:00:00Z");
  expect(batch.cursor).toBe("2024-01-02T10:00:00Z");
  expectWindow(fake.calls[0].args.jql, 'project in ("BIG")', "2024-01-02T00:00:00Z");
  expect(fake.calls[1].args.expand).toBe("changelog");
  expect(batch.events.every((event: { scope: string }) => event.scope === "BIG")).toBe(true);
});

test("the poll watches every space bound to the connection and marks each event with its space", async () => {
  const page = { isLast: true, issues: [{ key: "OPS-7", fields: { updated: "2024-01-02T10:00:00.000+0000" } }] };
  const detail = {
    key: "OPS-7",
    fields: { created: "2024-01-02T10:00:00.000+0000", summary: "S", issuetype: { name: "Bug" }, parent: { key: "OPS-1" } },
  };
  const fake = session([page, detail]);
  const batch = await poll(fake, "2024-01-02T00:00:00Z", ["WEB", "OPS", "WEB"]);
  expect(batch.events[0].scope).toBe("OPS");
  expect(batch.events[0].data.type).toBe("Bug");
  expect(batch.events[0].data.parent).toBe("OPS-1");
  expectWindow(fake.calls[0].args.jql, 'project in ("WEB", "OPS")', "2024-01-02T00:00:00Z");
});

test("an issue not updated since the cursor is not read again", async () => {
  const page = {
    isLast: true,
    issues: [
      { key: "BIG-1", fields: { updated: "2024-01-01T23:00:00.000+0000" } },
      { key: "BIG-2", fields: { updated: "2024-01-02T00:00:00.000+0000" } },
    ],
  };
  const fake = session([page]);
  const batch = await poll(fake, "2024-01-02T00:00:00Z");
  expect(batch.events).toEqual([]);
  expect(batch.cursor).toBe("2024-01-02T00:00:00Z");
  expect(fake.calls).toHaveLength(1);
});

test("a flag change in the history is an impediment event with booleans", async () => {
  const page = { isLast: true, issues: [{ key: "BIG-1", fields: { updated: "2024-01-02T10:00:00.000+0000" } }] };
  const detail = {
    key: "BIG-1",
    fields: { created: "2020-01-01T00:00:00.000+0000" },
    changelog: {
      histories: [
        {
          id: "h2",
          created: "2024-01-02T10:00:00.000+0000",
          author: { displayName: "Ana" },
          items: [{ field: "Flagged", fromString: "", toString: "Impediment" }],
        },
      ],
    },
  };
  const batch = await poll(session([page, detail]), "2024-01-01T00:00:00Z");
  expect(batch.events[0].kind).toBe("jira.impediment.changed");
  expect(batch.events[0].id).toBe("jira:BIG-1:Flagged:h2");
  expect(batch.events[0].data).toEqual({ from: false, to: true, author: "Ana" });
});

test("search reads the query, falls back to the connection project and pages by cursor", async () => {
  const page = { isLast: false, nextPageToken: "t2", issues: [{ key: "BIG-3", fields: { summary: "x", status: { name: "Feito" } } }] };
  const fake = session([page]);
  const found = await call(fake, "tracker.search", { query: "login!", limit: 5, cursor: "t1" });
  expect(found).toEqual({
    issues: [{ ref: "BIG-3", title: "x", status: "Feito", url: "https://acme.atlassian.net/browse/BIG-3" }],
    cursor: "t2",
  });
  expect(fake.calls[0].args.jql).toBe('project = "BIG" AND text ~ "login" ORDER BY updated DESC');
  expect(fake.calls[0].args.nextPageToken).toBe("t1");
});

test("the site is found however the server wraps the list", async () => {
  const one = { values: [{ id: "1", key: "APP", name: "App" }], isLast: true };
  for (const sites of [realSites(), { result: realSites() }, { resources: realSites() }]) {
    const options = await (await jira(structuredSession([sites, one]))).accounts();
    expect(options).toHaveLength(1);
    expect(options[0].label).toBe("minhaempresa.atlassian.net");
    expect(options[0].settings.cloud_id).toBe("0aeb9d87-1111");
    expect(options[0].settings.project).toBe("APP");
  }
  const options = await (await jira(session([{ result: realSites() }, { values: [] }]))).accounts();
  expect(options[0].settings.project).toBeUndefined();
});

test("the site of the second version of the server comes as cloud id", async () => {
  const v2 = [{ cloudId: "0aeb9d87-2222", products: [{ access: "read-write", id: "jira" }], url: "https://minhaempresa.atlassian.net" }];
  const options = await (await jira(structuredSession([v2, { values: [], isLast: true }]))).accounts();
  expect(options[0].id).toBe("0aeb9d87-2222");
  expect(options[0].settings.cloud_id).toBe("0aeb9d87-2222");
  expect(options[0].label).toBe("minhaempresa.atlassian.net");
});

test("an account without sites fails the sign-in", async () => {
  for (const empty of [[], { result: [] }, "nothing here"]) {
    const refused = await failure((await jira(session([empty]))).accounts());
    expect(refused.message).toBe(NO_SITES);
  }
  expect((await jira()).provider().chooses).toEqual(["cloud_id"]);
});

test("a connection without a site or a project is blocked", async () => {
  const fake = session([]);
  const unsited = await connector("jira", { mcp: fake.mcp, creds: creds("at", {}) });
  expect((await failure(unsited.call("tracker.search", { query: "x" }, { key: "" }))).message).toBe(`blocked: ${NO_SITE}`);
  const projectless = await connector("jira", { mcp: fake.mcp, creds: creds("at", { cloud_id: "c1" }) });
  expect((await failure(projectless.call("tracker.create_issue", { title: "T" }, { key: "" }))).message).toBe(`blocked: ${NO_PROJECT}`);
  expect(fake.calls).toEqual([]);
});

test("projects list the visible projects of the site and page through them", async () => {
  const full = Array.from({ length: 50 }, (_, n) => ({ id: String(n), key: `P${n}`, name: "x" }));
  const last = { values: [{ id: "99", key: "OPS", name: "Operações", avatarUrls: { "48x48": "https://a/ops.png" } }], isLast: true };
  const fake = session([{ values: full }, last]);
  const projects = await call(fake, "tracker.projects", { query: " op " });
  expect(projects).toHaveLength(51);
  expect(projects[50]).toEqual({ id: "99", key: "OPS", name: "Operações", avatar: "https://a/ops.png" });
  expect(fake.calls[0].tool).toBe("executeRead");
  expect(fake.calls[0].args.name).toBe("listJiraProjects");
  expect(fake.calls[0].args.cloudId).toBe("cloud1");
  expect(fake.calls[0].args.inputs.query).toBe("op");
  expect(fake.calls[1].args.inputs.startAt).toBe(50);
});

test("a created issue goes to the chosen project and reads a wrapped answer", async () => {
  const types = { issueTypes: [{ id: "1", name: "História", hierarchyLevel: 0 }] };
  const fake = structuredSession([{ issues: [] }, types, [], { result: { id: "10", key: "OPS-3" } }]);
  const answer = await call(fake, "tracker.create_issue", { project: "OPS", title: "T" }, "k");
  expect([answer.ref, answer.id]).toEqual(["OPS-3", "10"]);
  expect(fake.calls[3].args.projectKey).toBe("OPS");
  expect(fake.calls[3].args.issueType).toBe("História");
});

test("projects are found through discover when the operation has another name", async () => {
  const discovered =
    "Matches:\n1. getJiraProject (executeRead): get one Jira project\n   inputs: projectIdOrKey\n" +
    "2. searchJiraProjects (executeRead): search the Jira projects visible to the user\n   inputs: query, startAt, maxResults";
  const page = { values: [{ id: "1", key: "APP", name: "App" }], isLast: true };
  const fake = session([discovered, page]).knowing(["listJiraIssueTransitions", "searchJiraProjects"]);
  const projects = await call(fake, "tracker.projects", {});
  expect(projects[0].key).toBe("APP");
  expect(fake.calls.map((one) => [one.tool, one.args.name ?? ""])).toEqual([
    ["executeRead", "listJiraProjects"],
    ["discover", ""],
    ["executeRead", "searchJiraProjects"],
  ]);
  expect(fake.calls[1].args.query).toBe("list jira projects visible to the user");
});

test("transitions are found through discover and an unknown answer keeps the first error", async () => {
  const discovered = {
    operations: [
      { name: "getJiraIssue", summary: "Get an issue" },
      { name: "getJiraIssueTransitions", tool: "executeRead", summary: "Transitions available for an issue" },
    ],
  };
  const fake = session([
    { fields: { status: { name: "A fazer" } } },
    discovered,
    { result: { transitions: [{ id: "5", name: "Concluir", to: { name: "Feito" } }] } },
    { key: "BIG-1" },
  ]).knowing(["listJiraProjects", "getJiraIssueTransitions"]);
  const answer = await call(fake, "tracker.transition", { issue: "BIG-1", status: "Concluir" }, "k");
  expect(answer).toEqual({ ref: "BIG-1", status: "Feito", changed: true });
  expect(fake.calls[3].args.name).toBe("getJiraIssueTransitions");
  expect(fake.calls[4].args.transitionId).toBe("5");
  const lost = session([{ fields: { status: { name: "A fazer" } } }, "nothing matched"]).knowing([]);
  const refused = await failure(call(lost, "tracker.transition", { issue: "BIG-1", status: "Feito" }, "k"));
  expect(refused.message).toContain("Unknown operation");
});
