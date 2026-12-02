import { expect, test } from "bun:test";

import { adfToMarkdown } from "../../connectors/jira/adf.ts";
import { markdownToAdf } from "../../connectors/jira/markdown.ts";
import { FakeHttp, checkedCall, connector, creds, failure } from "../connector.ts";
import { session } from "./fake.ts";
import { DEFAULT_FLAG_FIELD, label } from "./setup.ts";

const BASIC = "Basic Ym90QHNlcnZpY2VhY2NvdW50LmF0bGFzc2lhbi5jb206dDE=";
const API = "https://api.atlassian.com/ex/jira/cloud1/rest/api/3";
const SERVICE = creds(BASIC, { cloud_id: "cloud1", site_url: "https://acme.atlassian.net/", project: "BIG" });
const NO_TENANT = "No Jira site was found at this address. Use the address of the site, for example https://acme.atlassian.net.";

const adf = (text: string) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

async function service(http: FakeHttp, given = SERVICE) {
  const mcp = session([]);
  const loaded = await connector("jira", { mcp: mcp.mcp, http, creds: given });
  return { loaded, mcp };
}

async function run(http: FakeHttp, action: string, args: Record<string, unknown>, key = "k") {
  const { loaded, mcp } = await service(http);
  const answer = await checkedCall(loaded, action, args, { key });
  expect(mcp.calls).toEqual([]);
  return answer;
}

const TEXTAREA = "com.atlassian.jira.plugin.system.customfieldtypes:textarea";
const TEXTFIELD = "com.atlassian.jira.plugin.system.customfieldtypes:textfield";

const typesPage = (id: string, name: string) => ({
  issueTypes: [{ id, name, description: "", iconUrl: "https://acme.atlassian.net/i.png", self: `https://acme.atlassian.net/rest/api/3/issueType/${id}`, subtask: false, hierarchyLevel: 0 }],
  maxResults: 200,
  startAt: 0,
  total: 1,
});

const fieldMeta = (key: string, name: string, required: boolean, schema: Record<string, unknown>) => ({
  fieldId: key,
  key,
  name,
  operations: ["set"],
  required,
  hasDefaultValue: false,
  schema,
});

const fieldsPage = (fields: unknown[]) => ({ fields, maxResults: 200, startAt: 0, total: fields.length });

const bodyOf = (http: FakeHttp, method: string, part: string) => JSON.parse(http.sentTo(method, part)[0]?.body ?? "null");

test("the service account alternative asks for the site, the email and a scoped token", async () => {
  const { loaded } = await service(new FakeHttp());
  for (const language of ["en", "es", "pt-BR"] as const) {
    const [alternative] = loaded.alternatives(language as never);
    expect(alternative.key).toBe("api_token");
    expect(alternative.auth).toMatchObject({ kind: "token", form: "basic", holder: "service" });
    const fields = alternative.auth.fields;
    expect(fields.map((field: { name: string }) => field.name)).toEqual(["site_url", "email", "token"]);
    expect(fields.map((field: { setting: boolean }) => field.setting)).toEqual([true, false, false]);
    expect(fields[2].secret).toBe(true);
    expect(fields[2].help).toContain("admin.atlassian.com");
    expect(fields[2].help).toContain("read:jira-work write:jira-work");
  }
  expect(loaded.alternatives("pt-BR" as never)[0].label).toBe("Usar conta de serviço");
  expect(loaded.provider().auth).toEqual({ kind: "loopback" });
});

test("the service account finds the cloud id of the site and its projects over REST", async () => {
  const http = new FakeHttp()
    .once("GET", "/_edge/tenant_info", 200, { cloudId: "cloud1" })
    .once("GET", "/project/search", 200, { values: [{ id: "1", key: "APP", name: "App" }], isLast: true });
  const { loaded, mcp } = await service(http);
  const options = await loaded.accounts(creds(BASIC, { site_url: "acme.atlassian.net/" }));
  expect(options).toEqual([
    { id: "cloud1", label: "acme.atlassian.net", settings: { cloud_id: "cloud1", site_url: "https://acme.atlassian.net", shown: { projects: ["APP"] }, project: "APP" } },
  ]);
  expect(http.sent[0].url).toBe("https://acme.atlassian.net/_edge/tenant_info");
  expect(http.sent[0].headers?.authorization).toBeUndefined();
  expect(http.sent[1].url).toBe(`${API}/project/search?startAt=0&maxResults=50`);
  expect(http.sent[1].headers?.authorization).toBe(BASIC);
  expect(mcp.calls).toEqual([]);
});

test("a site without a tenant or a refused credential fails the service account sign-in", async () => {
  const { loaded } = await service(new FakeHttp().once("GET", "/_edge/tenant_info", 404, "nope"));
  expect((await failure(loaded.accounts(creds(BASIC, { site_url: "https://nada.atlassian.net" })))).message).toBe(NO_TENANT);
  expect((await failure(loaded.accounts(creds(BASIC, { site_url: "https://a.b/c" })))).message).toBe(NO_TENANT);
  const denied = new FakeHttp().once("GET", "/_edge/tenant_info", 200, { cloudId: "cloud1" }).once("GET", "/project/search", 401, "");
  const refused = await failure((await service(denied)).loaded.accounts(creds(BASIC, { site_url: "https://acme.atlassian.net" })));
  expect(refused.kind).toBe("auth");
  expect(refused.message).toContain("read:jira-work and write:jira-work");
});

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("an issue is read from the REST API with basic auth and its document becomes markdown", async () => {
  const issue = { id: "10", key: "BIG-1", fields: { summary: "T", status: { name: "Feito" }, description: adf("corpo"), project: { key: "BIG" } } };
  const http = new FakeHttp().once("GET", "/issue/BIG-1", 200, issue);
  const answer = await run(http, "tracker.issue", { issue: "BIG-1" });
  expect([answer.ref, answer.description, answer.status, answer.url]).toEqual(["BIG-1", "corpo", "Feito", "https://acme.atlassian.net/browse/BIG-1"]);
  const [sent] = http.sent;
  expect(sent.method).toBe("GET");
  expect(sent.url.startsWith(`${API}/issue/BIG-1?fields=summary%2Cproject%2Cdescription`)).toBe(true);
  expect(sent.url.endsWith(`%2C${DEFAULT_FLAG_FIELD}`)).toBe(true);
  expect(sent.headers?.authorization).toBe(BASIC);
});

test("a service account reads an image attachment with basic auth and leaves other files as names", async () => {
  const issue = {
    id: "10",
    key: "BIG-1",
    fields: {
      summary: "T",
      status: { name: "Feito" },
      attachment: [
        { id: "9", filename: "tela.png", mimeType: "image/png", size: 8, content: `${API}/attachment/content/9` },
        { id: "10", filename: "notas.pdf", mimeType: "application/pdf", size: 4, content: `${API}/attachment/content/10` },
      ],
    },
  };
  const http = new FakeHttp().once("GET", "/issue/BIG-1", 200, issue).respond("GET", "/attachment/content/9", { status: 200, base64: PIXEL, body: "" });
  const answer = await run(http, "tracker.issue", { issue: "BIG-1" });
  expect(answer.attachments.map((file: { name: string; picture: unknown }) => [file.name, file.picture])).toEqual([
    ["tela.png", { media_type: "image/png", data: PIXEL }],
    ["notas.pdf", null],
  ]);
  const [got] = http.sentTo("GET", "/attachment/content/9");
  expect(got.binary).toBe(true);
  expect(got.headers?.authorization).toBe(BASIC);
  expect(http.sentTo("GET", "/attachment/content/10")).toEqual([]);
});

test("an issue is drawn for the phone with the box that comments on it", async () => {
  const issue = { id: "10", key: "BIG-1", fields: { summary: "T", status: { name: "Feito" }, description: adf("corpo"), project: { key: "BIG" } } };
  const nodes = await run(new FakeHttp().once("GET", "/issue/BIG-1", 200, issue), "tracker.view", { issue: "BIG-1", waiting: true });
  expect(nodes[0]).toMatchObject({ kind: "title", text: "T", after: "BIG-1" });
  expect(nodes.at(-1).nodes.at(-1).call).toEqual({ action: "tracker.comment", args: { issue: "BIG-1" } });
});

test("the last page of the enhanced search has no token and ends the search", async () => {
  const page = { isLast: true, issues: [{ id: "13", key: "BIG-3", self: `${API}/issue/13`, fields: { summary: "x", status: { name: "Feito" } } }] };
  const found = await run(new FakeHttp().once("POST", "/search/jql", 200, page), "tracker.search", { query: "login" });
  expect(found.cursor).toBeNull();
  expect(found.issues.map((issue: { ref: string }) => issue.ref)).toEqual(["BIG-3"]);
});

test("search posts the jql to the enhanced search and pages by its token", async () => {
  const page = { isLast: false, nextPageToken: "t2", issues: [{ key: "BIG-3", fields: { summary: "x", status: { name: "Feito" } } }] };
  const http = new FakeHttp().once("POST", "/search/jql", 200, page);
  const found = await run(http, "tracker.search", { query: "login!", cursor: "t1" });
  expect(found.cursor).toBe("t2");
  expect(found.issues[0].ref).toBe("BIG-3");
  expect(http.sent[0].url).toBe(`${API}/search/jql`);
  expect(bodyOf(http, "POST", "/search/jql")).toEqual({
    jql: 'project = "BIG" AND text ~ "login" ORDER BY updated DESC',
    fields: ["summary", "status", "issuetype"],
    maxResults: 100,
    nextPageToken: "t1",
  });
});

test("a created issue is posted with its fields and a markdown description as a document", async () => {
  const types = typesPage("2", "História");
  const http = new FakeHttp()
    .once("POST", "/search/jql", 200, { isLast: true, issues: [] })
    .once("GET", "/issue/createmeta/BIG/issuetypes", 200, types)
    .once("GET", "/project/BIG/statuses", 200, [])
    .once("POST", "/rest/api/3/issue", 201, { id: "11", key: "BIG-11" });
  const answer = await run(http, "tracker.create_issue", { title: "T", description: "**b**", labels: ["x"] }, "k2");
  expect([answer.ref, answer.id, answer.created]).toEqual(["BIG-11", "11", true]);
  expect(http.sentTo("POST", "/rest/api/3/issue")[0].url).toBe(`${API}/issue`);
  expect(bodyOf(http, "POST", "/rest/api/3/issue")).toEqual({
    fields: {
      project: { key: "BIG" },
      summary: "T",
      issuetype: { name: "História" },
      description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "b", marks: [{ type: "strong" }] }] }] },
      labels: ["x", await label("k2")],
    },
  });
});

test("a rich-text custom field is sent as a document and a single-line one as text", async () => {
  const meta = fieldsPage([
    fieldMeta("customfield_1", "Área", false, { type: "string", custom: TEXTFIELD, customId: 1 }),
    fieldMeta("customfield_2", "Notas", false, { type: "string", custom: TEXTAREA, customId: 2 }),
  ]);
  const http = new FakeHttp()
    .once("POST", "/search/jql", 200, { isLast: true, issues: [] })
    .always("GET", "/issue/createmeta/BIG/issuetypes/2", 200, meta)
    .always("GET", "/issue/createmeta/BIG/issuetypes", 200, typesPage("2", "Task"))
    .always("GET", "/project/BIG/statuses", 200, [])
    .once("POST", "/rest/api/3/issue", 201, { id: "12", key: "BIG-12", self: `${API}/issue/12` });
  const fields = { customfield_1: "*curto*", customfield_2: "nota *leve*" };
  const answer = await run(http, "tracker.create_issue", { title: "T", fields }, "k4");
  expect(answer.ref).toBe("BIG-12");
  const sent = bodyOf(http, "POST", "/rest/api/3/issue").fields;
  expect(sent.customfield_1).toBe("*curto*");
  expect(sent.customfield_2).toEqual({
    type: "doc",
    version: 1,
    content: [{ type: "paragraph", content: [{ type: "text", text: "nota " }, { type: "text", text: "leve", marks: [{ type: "em" }] }] }],
  });
});

test("an update reads the edit metadata and sends rich-text custom fields as documents", async () => {
  const editmeta = {
    fields: {
      customfield_1: { key: "customfield_1", name: "Área", operations: ["set"], required: false, schema: { type: "string", custom: TEXTFIELD, customId: 1 } },
      customfield_2: { key: "customfield_2", name: "Notas", operations: ["set"], required: false, schema: { type: "string", custom: TEXTAREA, customId: 2 } },
    },
  };
  const http = new FakeHttp()
    .once("GET", "/issue/BIG-1/editmeta", 200, editmeta)
    .once("PUT", "/issue/BIG-1", 200, { id: "10", key: "BIG-1", fields: { summary: "S", status: { name: "A fazer" } } });
  await run(http, "tracker.update_issue", { issue: "BIG-1", fields: { customfield_1: "a", customfield_2: "b" } });
  expect(http.sentTo("GET", "/editmeta")[0].url).toBe(`${API}/issue/BIG-1/editmeta`);
  expect(bodyOf(http, "PUT", "/issue/BIG-1")).toEqual({ fields: { customfield_1: "a", customfield_2: adf("b") } });
});

test("an update puts the fields and reads back the issue", async () => {
  const http = new FakeHttp().once("PUT", "/issue/BIG-1", 200, { key: "BIG-1", fields: { summary: "Novo", status: { name: "A fazer" } } });
  const answer = await run(http, "tracker.update_issue", { issue: "BIG-1", title: "Novo", description: "texto" });
  expect([answer.ref, answer.title, answer.changed]).toEqual(["BIG-1", "Novo", true]);
  expect(http.sent[0].url).toBe(`${API}/issue/BIG-1?returnIssue=true`);
  expect(bodyOf(http, "PUT", "/issue/BIG-1")).toEqual({ fields: { summary: "Novo", description: adf("texto") } });
});

test("a transition reads the transitions and posts the chosen one", async () => {
  const http = new FakeHttp()
    .once("GET", "/issue/BIG-1/transitions", 200, { transitions: [{ id: "31", to: { name: "Feito" } }] })
    .once("POST", "/issue/BIG-1/transitions", 204, "")
    .once("GET", "/issue/BIG-1?", 200, { key: "BIG-1", fields: { status: { name: "A fazer" } } });
  const answer = await run(http, "tracker.transition", { issue: "BIG-1", status: "Feito" });
  expect(answer).toEqual({ ref: "BIG-1", status: "Feito", changed: true });
  expect(http.sent.map((sent) => `${sent.method} ${sent.url}`)).toEqual([
    `GET ${API}/issue/BIG-1?fields=status`,
    `GET ${API}/issue/BIG-1/transitions`,
    `POST ${API}/issue/BIG-1/transitions`,
  ]);
  expect(bodyOf(http, "POST", "/transitions")).toEqual({ transition: { id: "31" } });
});

test("a comment lists the comments and posts a document", async () => {
  const http = new FakeHttp()
    .once("GET", "/issue/BIG-1/comment", 200, { comments: [{ id: "7", body: adf("outro"), created: "2024-01-01T00:00:00.000+0000" }] })
    .once("POST", "/issue/BIG-1/comment", 201, { id: "8", body: adf("oi"), author: { accountId: "s1", displayName: "Bot" } });
  const answer = await run(http, "tracker.comment", { issue: "BIG-1", body: "oi" }, "k3");
  expect(answer).toEqual({ id: "8", author: { id: "s1", name: "Bot" }, body: "oi", at: "", created: true });
  expect(http.sent[0].url).toBe(`${API}/issue/BIG-1/comment?orderBy=-created&maxResults=100`);
  expect(bodyOf(http, "POST", "/comment")).toEqual({ body: adf("oi") });
});

test("a link reads the links of the issue and posts a new one", async () => {
  const http = new FakeHttp().once("GET", "/issue/BIG-1?", 200, { key: "BIG-1", fields: { issuelinks: [] } }).once("POST", "/issueLink", 201, "");
  const answer = await run(http, "tracker.link_issues", { issue: "BIG-1", to: "BIG-2", kind: "Blocks" });
  expect(answer).toEqual({ issue: "BIG-1", to: "BIG-2", already: false });
  expect(http.sent[0].url).toBe(`${API}/issue/BIG-1?fields=issuelinks`);
  expect(bodyOf(http, "POST", "/issueLink")).toEqual({ type: { name: "Blocks" }, inwardIssue: { key: "BIG-2" }, outwardIssue: { key: "BIG-1" } });
});

test("projects, statuses and required fields come from their REST endpoints", async () => {
  const projects = new FakeHttp().once("GET", "/project/search", 200, { values: [{ id: "1", key: "OPS", name: "Ops" }], isLast: true });
  expect(await run(projects, "tracker.projects", { query: " op " })).toEqual([{ id: "1", key: "OPS", name: "Ops", avatar: null }]);
  expect(projects.sent[0].url).toBe(`${API}/project/search?startAt=0&maxResults=50&query=op`);
  const listed = [{ id: "1", name: "Bug", statuses: [{ id: "3", name: "Feito", statusCategory: { key: "done" } }] }];
  const statuses = new FakeHttp().once("GET", "/project/BIG/statuses", 200, listed);
  expect(await run(statuses, "tracker.statuses", {})).toEqual([{ id: "3", name: "Feito", category: "done" }]);
  const types = typesPage("2", "Task");
  const required = fieldsPage([
    fieldMeta("customfield_1", "Área", true, { type: "string", custom: TEXTFIELD, customId: 1 }),
    fieldMeta("summary", "Summary", true, { type: "string", system: "summary" }),
    fieldMeta("customfield_2", "Notas", false, { type: "string", custom: TEXTAREA, customId: 2 }),
  ]);
  const fields = new FakeHttp()
    .once("GET", "/issuetypes/2", 200, required)
    .always("GET", "/issue/createmeta/BIG/issuetypes", 200, types)
    .once("GET", "/project/BIG/statuses", 200, []);
  expect(await run(fields, "tracker.fields", {})).toEqual([{ key: "customfield_1", name: "Área", type: "string", required: true }]);
  expect(fields.sentTo("GET", "/issuetypes/2")[0].url).toBe(`${API}/issue/createmeta/BIG/issuetypes/2?maxResults=200`);
});

test("an impediment is the flag field put on the issue", async () => {
  const http = new FakeHttp().once("PUT", "/issue/BIG-1", 200, { key: "BIG-1" });
  expect(await run(http, "tracker.set_impediment", { issue: "BIG-1", on: true })).toEqual({ on: true, reason: null });
  expect(bodyOf(http, "PUT", "/issue/BIG-1")).toEqual({ fields: { [DEFAULT_FLAG_FIELD]: [{ value: "Impediment" }] } });
});

test("REST errors keep their kind and carry the messages of Jira", async () => {
  const missing = new FakeHttp().once("GET", "/issue/BIG-9", 404, { errorMessages: ["Issue does not exist"], errors: {} });
  const gone = await failure(run(missing, "tracker.issue", { issue: "BIG-9" }));
  expect([gone.kind, gone.message]).toEqual(["permanent", "Jira answered 404: Issue does not exist"]);
  const invalid = new FakeHttp().once("PUT", "/issue/BIG-1", 400, { errorMessages: [], errors: { summary: "too long" } });
  expect((await failure(run(invalid, "tracker.update_issue", { issue: "BIG-1", title: "x" }))).message).toBe("Jira answered 400: summary: too long");
  const limited = new FakeHttp().once("GET", "/issue/BIG-1", 429, "", { "retry-after": "5" });
  expect((await failure(run(limited, "tracker.issue", { issue: "BIG-1" }))).kind).toBe("rate_limited");
  const down = new FakeHttp().once("GET", "/issue/BIG-1", 503, "");
  expect((await failure(run(down, "tracker.issue", { issue: "BIG-1" }))).kind).toBe("transient");
});

test("the poll reads changed issues and their history over REST", async () => {
  const page = { isLast: true, issues: [{ key: "BIG-1", fields: { updated: "2024-01-02T10:00:00.000+0000" } }] };
  const detail = {
    key: "BIG-1",
    fields: { created: "2020-01-01T00:00:00.000+0000", comment: { comments: [{ id: "2", created: "2024-01-02T09:00:00.000+0000", body: adf("novo") }] } },
    changelog: { histories: [{ id: "h1", created: "2024-01-02T10:00:00.000+0000", items: [{ field: "status", fromString: "A", toString: "B" }] }] },
  };
  const http = new FakeHttp().once("POST", "/search/jql", 200, page).once("GET", "/issue/BIG-1", 200, detail);
  const { loaded, mcp } = await service(http);
  const batch = await loaded.invoke("poll", { creds: SERVICE, cursor: "2024-01-02T00:00:00Z", watch: [] });
  expect(batch.events.map((event: { kind: string }) => event.kind)).toEqual(["jira.comment.added", "jira.status.changed"]);
  expect(batch.events[0].data.body).toBe("novo");
  expect(batch.cursor).toBe("2024-01-02T10:00:00Z");
  expect(bodyOf(http, "POST", "/search/jql").jql.startsWith('project in ("BIG") AND updated >= "-')).toBe(true);
  expect(http.sentTo("GET", "/issue/BIG-1")[0].url).toBe(`${API}/issue/BIG-1?fields=summary%2Cstatus%2Cissuetype%2Cparent%2Ccreated%2Cupdated%2Ccomment&expand=changelog`);
  expect(mcp.calls).toEqual([]);
});

test("attachments of a service account go through the gateway with basic auth", async () => {
  const http = new FakeHttp().once("GET", "/issue/BIG-1", 200, { key: "BIG-1", fields: { attachment: [] } }).once("POST", "/attachments", 200, "[]");
  const answer = await run(http, "tracker.attach", { issue: "BIG-1", files: [{ name: "a.png", contentType: "image/png", base64: "cG5n" }] });
  expect(answer).toEqual({ attached: ["a.png"], skipped: [] });
  const [upload] = http.sentTo("POST", "/attachments");
  expect(upload.url).toBe(`${API}/issue/BIG-1/attachments`);
  expect(upload.headers?.authorization).toBe(BASIC);
});

test("markdown becomes a document that reads back as the same markdown", () => {
  const markdown = [
    "## Critérios",
    "uma linha com `code`, **forte**, *leve*, ~~riscado~~ e [link](https://x.y)\nsegunda linha",
    "- a\n- b",
    "1. c\n2. d",
    "```ts\nconst x = 1;\n```",
    "> citado",
    "---",
  ].join("\n\n");
  expect(adfToMarkdown(markdownToAdf(markdown))).toBe(markdown);
  expect(markdownToAdf("")).toEqual({ type: "doc", version: 1, content: [] });
  const em = [{ type: "em" }];
  expect(markdownToAdf("_a_ e *b*").content[0].content).toEqual([{ type: "text", text: "a", marks: em }, { type: "text", text: " e " }, { type: "text", text: "b", marks: em }]);
  expect(markdownToAdf("snake_case_name e 2 * 3 * 4").content[0].content).toEqual([{ type: "text", text: "snake_case_name e 2 * 3 * 4" }]);
});
