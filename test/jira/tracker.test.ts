import { expect, test } from "bun:test";

import { ActionError } from "sdk/connectors/index.ts";

import { connector, creds, failure } from "../connector.ts";
import { session } from "./fake.ts";
import { CREDS, DEFAULT_FLAG_FIELD, SERVER, call, jira, label } from "./setup.ts";

test("the sign-in is the configured MCP server and asks for offline access", async () => {
  const begun: { name: string; args: Record<string, any> }[] = [];
  const loaded = await connector("jira", {
    oauth: (name, args) => {
      begun.push({ name, args });
      return { url: "https://auth/authorize", redirect_uri: "http://127.0.0.1:4321/callback" };
    },
  });
  const signIn = loaded.module.signIn;
  expect(signIn.name({}, loaded.ctx)).toBe(SERVER);
  expect(signIn.port).toBeUndefined();
  signIn.begin({ port: 4321 }, loaded.ctx);
  expect(begun).toHaveLength(1);
  expect(begun[0].name).toBe("oauth.mcp.begin");
  expect(begun[0].args.server).toBe(SERVER);
  expect(begun[0].args.port).toBe(4321);
  expect(begun[0].args.scopes).toContain("offline_access");
  expect(loaded.provider().name).toBe("Jira");
  expect(loaded.presentation("pt").description).toBe("Sua conta Atlassian");
  expect(loaded.presentation("en").description).toBe("Your Atlassian account");
});

test("the sites come from the accessible resources with their projects", async () => {
  const fake = session([[{ id: "c1", url: "https://acme.atlassian.net", name: "acme" }], { values: [{ key: "APP" }, { key: "OPS" }] }]);
  const options = await (await jira(fake)).accounts();
  expect(options[0].id).toBe("c1");
  expect(options[0].label).toBe("acme.atlassian.net");
  expect(options[0].settings.cloud_id).toBe("c1");
  expect(options[0].settings.shown).toEqual({ projects: ["APP", "OPS"] });
  expect(fake.calls[0].token).toBe("at");
  expect(fake.calls[0].url).toBe(SERVER);
  const sent = fake.calls[1];
  expect([sent.tool, sent.args.cloudId, sent.args.name]).toEqual(["executeRead", "c1", "listJiraProjects"]);
});

test("create issue finds the issue already labelled with the key", async () => {
  const found = { issues: [{ id: "2", key: "BIG-2", fields: { summary: "Fix it!", status: { name: "A fazer" } } }] };
  const fake = session([found]);
  const answer = await call(fake, "tracker.create_issue", { title: "Fix it!" }, "k1");
  expect(answer).toEqual({ ref: "BIG-2", title: "Fix it!", status: "A fazer", url: "https://acme.atlassian.net/browse/BIG-2", created: false });
  expect(fake.calls).toHaveLength(1);
  expect(fake.calls[0].tool).toBe("searchJiraIssuesUsingJql");
  expect(fake.calls[0].args.cloudId).toBe("cloud1");
  expect(fake.calls[0].args.jql).toBe(`project = "BIG" AND labels = "${await label("k1")}" ORDER BY created DESC`);
});

test("create issue creates with the key as a label", async () => {
  const types = {
    issueTypes: [
      { id: "1", name: "Épico", hierarchyLevel: 1 },
      { id: "2", name: "História", hierarchyLevel: 0 },
      { id: "3", name: "Construção", hierarchyLevel: -1, subtask: true },
    ],
  };
  const parent = { key: "BIG-1", fields: { issuetype: { name: "História" } } };
  const fake = session([{ issues: [] }, types, [], parent, { id: "10", key: "BIG-10" }]);
  const args = { project: "BIG", title: "T", description: "**b**", parent: "BIG-1", labels: ["x"] };
  const answer = await call(fake, "tracker.create_issue", args, "k2");
  expect([answer.ref, answer.title, answer.created]).toEqual(["BIG-10", "T", true]);
  const { tool, args: sent } = fake.calls[4];
  expect(tool).toBe("createJiraIssue");
  expect(await label("k2")).toMatch(/^ref-[0-9a-f]{12}$/);
  expect(sent.labels).toEqual(["x", await label("k2")]);
  expect(sent.issueType).toBe("Construção");
  expect(sent.parent).toBe("BIG-1");
  expect(sent.contentFormat).toBe("markdown");
  expect(sent.description).toBe("**b**");
});

test("a transition to the current status is already done", async () => {
  const fake = session([{ key: "BIG-1", fields: { status: { name: "Fazendo" } } }]);
  const answer = await call(fake, "tracker.transition", { issue: "BIG-1", status: "fazendo" }, "k");
  expect(answer).toEqual({ ref: "BIG-1", status: "Fazendo", changed: false });
  expect(fake.calls).toHaveLength(1);
});

test("a transition picks the transition that reaches the named status", async () => {
  const fake = session([
    { fields: { status: { name: "A fazer" } } },
    { transitions: [{ id: "11", to: { name: "Fazendo" } }, { id: 31, to: { name: "Feito" } }] },
    { key: "BIG-1", status: { name: "Feito" } },
  ]);
  const answer = await call(fake, "tracker.transition", { issue: "BIG-1", status: "Feito" }, "k");
  expect(answer).toEqual({ ref: "BIG-1", status: "Feito", changed: true });
  expect(fake.calls[1].tool).toBe("executeRead");
  expect(fake.calls[1].args.name).toBe("listJiraIssueTransitions");
  expect(fake.calls[1].args.inputs).toEqual({ issueIdOrKey: "BIG-1" });
  expect(fake.calls[2].tool).toBe("transitionJiraIssue");
  expect(fake.calls[2].args.transitionId).toBe("31");
  expect(fake.calls[2].args.cloudId).toBe("cloud1");
});

test("a transition without a path is permanent", async () => {
  const fake = session([{ fields: { status: { name: "A fazer" } } }, { transitions: [] }]);
  const refused = await failure(call(fake, "tracker.transition", { issue: "BIG-1", status: "Feito" }, "k"));
  expect(refused.kind).toBe("permanent");
});

test("a comment already posted is not posted again", async () => {
  const known = { id: "7", body: "Oi!", author: { accountId: "a1", displayName: "Ana" }, created: "2024-01-01T00:00:00.000+0000" };
  const fake = session([{ comments: [known], isLast: true, total: 1 }]);
  const answer = await call(fake, "tracker.comment", { issue: "BIG-1", body: "oi" }, "k3");
  expect(answer).toEqual({ id: "7", author: { id: "a1", name: "Ana" }, body: "Oi!", at: "2024-01-01T00:00:00.000+0000", created: false });
});

test("a new comment is sent as markdown", async () => {
  const fake = session([{ comments: [], isLast: true }, { commentId: "8", body: "oi" }]);
  const answer = await call(fake, "tracker.comment", { issue: "BIG-1", body: "oi" }, "k4");
  expect(answer).toEqual({ id: "8", author: null, body: "oi", at: "", created: true });
  expect(fake.calls[0].tool).toBe("listJiraIssueComments");
  expect(fake.calls[1].tool).toBe("addOrEditJiraIssueComment");
  expect([fake.calls[1].args.commentBody, fake.calls[1].args.contentFormat]).toEqual(["oi", "markdown"]);
});

test("set impediment flags the issue and explains why", async () => {
  const fake = session([{}, { comments: [] }, { commentId: "9" }]);
  const on = await call(fake, "tracker.set_impediment", { issue: "BIG-1", on: true, reason: "falta acesso" }, "k5");
  expect(on).toEqual({ on: true, reason: "falta acesso" });
  expect(fake.calls.map((sent) => sent.tool)).toEqual(["editJiraIssue", "listJiraIssueComments", "addOrEditJiraIssueComment"]);
  expect(fake.calls[0].args.fields).toEqual({ [DEFAULT_FLAG_FIELD]: [{ value: "Impediment" }] });
  const cleared = session([{}]);
  const off = await call(cleared, "tracker.set_impediment", { issue: "BIG-1", on: false }, "k6");
  expect(off).toEqual({ on: false, reason: null });
  expect(cleared.calls[0].args.fields).toEqual({ [DEFAULT_FLAG_FIELD]: null });
});

test("update issue edits the title and description as markdown", async () => {
  const fake = session([{ key: "BIG-9", fields: { summary: "Pacote 2", status: { name: "Aberto" } } }]);
  const answer = await call(fake, "tracker.update_issue", { issue: "BIG-9", title: "Pacote 2", description: "notas" }, "u1");
  expect(answer.ref).toBe("BIG-9");
  expect(fake.calls[0].tool).toBe("editJiraIssue");
  expect(fake.calls[0].args.fields).toEqual({ summary: "Pacote 2", description: "notas" });
  expect(fake.calls[0].args.contentFormat).toBe("markdown");
  await failure(call(session([]), "tracker.update_issue", { issue: "BIG-9" }, "u2"));
});

test("a link already there is not created again", async () => {
  const fake = session([{ fields: { issuelinks: [{ inwardIssue: { key: "APP-1" } }] } }]);
  const answer = await call(fake, "tracker.link_issues", { issue: "BIG-9", to: "APP-1" }, "l1");
  expect(answer).toEqual({ issue: "BIG-9", to: "APP-1", already: true });
  expect(fake.calls).toHaveLength(1);
  const fresh = session([{ fields: { issuelinks: [] } }, {}]);
  const created = await call(fresh, "tracker.link_issues", { issue: "BIG-9", to: "APP-2" }, "l2");
  expect(created).toEqual({ issue: "BIG-9", to: "APP-2", already: false });
  expect(fresh.calls[1].tool).toBe("createIssueLink");
  expect([fresh.calls[1].args.inwardIssue, fresh.calls[1].args.outwardIssue]).toEqual(["APP-2", "BIG-9"]);
});

test("a rejected token keeps the auth class and a bad key never reaches a tool", async () => {
  const rejected = await connector("jira", {
    creds: CREDS,
    mcp: () => {
      throw new ActionError("auth", "the server answered 401: invalid_token");
    },
  });
  expect((await failure(rejected.call("tracker.issue", { issue: "BIG-1" }, { key: "" }))).kind).toBe("auth");
  const fake = session([]);
  const injected = await failure(call(fake, "tracker.issue", { issue: 'BIG-1" OR 1=1' }));
  expect(injected.kind).toBe("permanent");
  expect(fake.calls).toEqual([]);
});

test("the fake server refuses the tools only the first version had", () => {
  const fake = session([{}]);
  const refusal = (tool: string, args: Record<string, unknown>) => {
    try {
      fake.mcp("mcp.call", { url: SERVER, token: "at", tool, arguments: args });
      return "";
    } catch (error) {
      return String((error as Error).message);
    }
  };
  for (const gone of ["getVisibleJiraProjects", "getTransitionsForJiraIssue", "addCommentToJiraIssue"]) {
    expect(refusal(gone, { cloudId: "c1" })).toContain("Unknown tool");
  }
  expect(refusal("executeRead", { cloudId: "c1", name: "getVisibleJiraProjects" })).toContain("Unknown operation");
  expect(refusal("getJiraIssue", { issueIdOrKey: "BIG-1" })).toContain("cloudId is required");
});

test("an API token alternative is offered and its token reaches the MCP server", async () => {
  const loaded = await jira();
  const alternatives = loaded.alternatives("pt");
  expect(alternatives).toHaveLength(1);
  const [alternative] = alternatives;
  expect(alternative.key).toBe("api_token");
  expect(alternative.label).toBe("Usar API token");
  expect(alternative.auth.kind).toBe("token");
  expect(alternative.auth.form).toBe("basic");
  expect(alternative.auth.fields.map((field: { name: string }) => field.name)).toEqual(["email", "token"]);
  const fake = session([[{ id: "c1", url: "https://acme.atlassian.net", name: "acme" }], { values: [] }]);
  const token = "Basic YW5hQGFjbWUuY29tOnQx";
  const options = await (await jira(fake)).accounts(creds(token, {}));
  expect(options).toHaveLength(1);
  expect(fake.calls.map((sent) => sent.token)).toEqual([token, token]);
});
