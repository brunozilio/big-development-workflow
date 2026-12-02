import { expect, test } from "bun:test";

import { FakeHttp, checkedCall, connector, failure } from "../connector.ts";
import { session } from "./fake.ts";
import { CREDS, DEFAULT_FLAG_FIELD, call } from "./setup.ts";

const status = (id: string, name: string, category: string) => ({ id, name, statusCategory: { key: category } });

const names = (listed: { name: string }[]) => listed.map((one) => one.name);

test("statuses are every status the workflows of the project have, even unused ones", async () => {
  const grouped = [
    { name: "Bug", statuses: [status("1", "A fazer", "new"), status("3", "Feito", "done")] },
    { name: "Tarefa", statuses: [status("1", "A fazer", "new"), status("4", "Bloqueado", "indeterminate")] },
  ];
  const fake = session([grouped]);
  const listed = await call(fake, "tracker.statuses", {});
  expect(names(listed)).toEqual(["A fazer", "Feito", "Bloqueado"]);
  expect(listed[2].category).toBe("indeterminate");
  expect(fake.calls).toHaveLength(1);
  expect([fake.calls[0].tool, fake.calls[0].args.name]).toEqual(["executeRead", "listJiraStatuses"]);
  expect(fake.calls[0].args.inputs.projectIdOrKey).toBe("BIG");
  const flat = { values: [{ id: "9", name: "Revisão", statusCategory: "IN_PROGRESS" }], isLast: true };
  expect(await call(session([flat]), "tracker.statuses", { project: "OPS" })).toEqual([{ id: "9", name: "Revisão", category: "indeterminate" }]);
});

test("without a status list the statuses come from one issue of every type and its transitions", async () => {
  const issue = (key: string, kind: string, now: unknown) => ({ key, fields: { status: now, issuetype: { name: kind } } });
  const fake = session([
    "nothing matched",
    {
      issues: [
        issue("BIG-1", "Bug", status("1", "A fazer", "new")),
        issue("BIG-2", "Bug", status("2", "Fazendo", "indeterminate")),
        issue("BIG-3", "Tarefa", status("1", "A fazer", "new")),
      ],
    },
    { transitions: [{ id: "5", to: status("3", "Feito", "done") }] },
    { transitions: [{ id: "6", to: status("8", "Revisão", "indeterminate") }] },
  ]).knowing(["listJiraIssueTransitions"]);
  const listed = await call(fake, "tracker.statuses", {});
  expect(names(listed)).toEqual(["A fazer", "Fazendo", "Feito", "Revisão"]);
  expect(fake.calls[2].tool).toBe("searchJiraIssuesUsingJql");
  expect(fake.calls[2].args.fields).toContain("issuetype");
  expect(fake.calls[3].args.inputs.issueIdOrKey).toBe("BIG-1");
  expect(fake.calls[4].args.inputs.issueIdOrKey).toBe("BIG-3");
});

const issueTypes = () => ({
  issueTypes: [
    { id: "10019", name: "Bug", untranslatedName: "Bug" },
    { id: "10020", name: "Tarefa", untranslatedName: "Task" },
  ],
});

function typeFields() {
  const field = (key: string, name: string, schema: unknown, extra: Record<string, unknown> = {}) => ({
    required: true,
    key,
    fieldId: key,
    name,
    schema,
    hasDefaultValue: false,
    ...extra,
  });
  return {
    fields: [
      field("issuetype", "Tipo de item", { type: "issuetype" }),
      field("project", "Projeto", { type: "project" }),
      field("reporter", "Relator", { type: "user" }, { hasDefaultValue: true }),
      field("summary", "Resumo", { type: "string" }),
      field("customfield_10050", "Ambiente", { type: "option" }, { allowedValues: [{ id: "1", value: "Produção" }, { id: "2", value: "Homologação" }] }),
      field("customfield_10051", "Cliente", { type: "string" }),
      field("components", "Componentes", { type: "array", items: "component" }, { allowedValues: [{ id: "7", name: "API" }] }),
    ],
  };
}

test("fields are the required fields of the issue type that nothing else fills", async () => {
  const fake = session([issueTypes(), [], issueTypes(), typeFields()]);
  const found = await call(fake, "tracker.fields", {});
  expect(found).toEqual([
    {
      key: "customfield_10050",
      name: "Ambiente",
      type: "option",
      required: true,
      values: [
        { id: "1", name: "Produção" },
        { id: "2", name: "Homologação" },
      ],
    },
    { key: "customfield_10051", name: "Cliente", type: "string", required: true },
    { key: "components", name: "Componentes", type: "array", required: true, values: [{ id: "7", name: "API" }] },
  ]);
  expect(fake.calls[0].args.name).toBe("listJiraProjectIssueTypesMetadata");
  expect(fake.calls[0].args.inputs.projectIdOrKey).toBe("BIG");
  expect(fake.calls[3].args.name).toBe("getJiraIssueTypeMetaWithFields");
  expect(fake.calls[3].args.inputs.issueTypeId).toBe("10020");
  const unknown = await failure(call(session([issueTypes()]), "tracker.fields", { project: "BIG", type: "Épico" }));
  expect(unknown.kind).toBe("permanent");
});

test("create issue sends the extra fields in the shape each field takes", async () => {
  const fake = session([issueTypes(), typeFields(), { id: "11", key: "BIG-11" }]);
  const fields = { customfield_10050: "2", customfield_10051: "ACME", components: "7", customfield_9: "x" };
  const answer = await call(fake, "tracker.create_issue", { project: "BIG", title: "T", type: "bug", fields });
  expect(answer.ref).toBe("BIG-11");
  expect(fake.calls[1].args.inputs.issueTypeId).toBe("10019");
  expect(fake.calls[2].tool).toBe("createJiraIssue");
  expect(fake.calls[2].args.additional_fields).toEqual({
    customfield_10050: { id: "2" },
    customfield_10051: "ACME",
    components: [{ id: "7" }],
    customfield_9: "x",
  });
});

test("an issue reads description, subtasks, comments and the flag", async () => {
  const answer = {
    id: 10001,
    key: "BIG-1",
    fields: {
      summary: "T",
      status: { name: "Fazendo" },
      labels: [],
      description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "d" }] }] },
      subtasks: [{ key: "BIG-2", fields: { summary: "s", status: { name: "Feito", statusCategory: { key: "done" } } } }],
      issuetype: { name: "Story" },
      project: { id: "10003", key: "BIG" },
      assignee: { accountId: "u1", displayName: "Bia" },
      attachment: [{ filename: "a.png", size: 3, content: "https://f" }],
      comment: { comments: [{ id: "5", author: { displayName: "Ana" }, body: "texto", created: "2024-01-01T00:00:00.000+0000" }] },
      [DEFAULT_FLAG_FIELD]: [{ value: "Impediment" }],
    },
  };
  const fake = session([answer]);
  const read = await call(fake, "tracker.issue", { issue: "BIG-1" });
  expect(read.description).toBe("d");
  expect(read.ref).toBe("BIG-1");
  expect(read.id).toBe("10001");
  expect(read.impediment).toEqual({ on: true, reason: null });
  expect(read.subtasks[0]).toEqual({ ref: "BIG-2", title: "s", status: "Feito", url: "https://acme.atlassian.net/browse/BIG-2", done: true });
  expect(read.comments[0].body).toBe("texto");
  expect(read.comments[0].author).toEqual({ id: "Ana", name: "Ana" });
  expect(read.type).toBe("Story");
  expect(read.project).toBe("BIG");
  expect(read.assignee).toEqual({ id: "u1", name: "Bia" });
  expect(read.attachments[0].name).toBe("a.png");
  expect(fake.calls[0].args.responseContentFormat).toBe("markdown");
  expect(fake.calls[0].args.view).toBe("full");
});

test("the schema has the levels of the types, their children and the statuses of each type", async () => {
  const types = {
    issueTypes: [
      { id: "3", name: "Construção", hierarchyLevel: -1, subtask: true },
      { id: "4", name: "Teste", hierarchyLevel: -1, subtask: true },
      { id: "1", name: "Épico", hierarchyLevel: 1 },
      { id: "2", name: "Bug", hierarchyLevel: 0 },
      { id: "5", name: "Spike", hierarchyLevel: 0 },
    ],
  };
  const grouped = [
    { id: "2", name: "Bug", statuses: [status("1", "Aberto", "new"), status("7", "Corrigindo", "indeterminate")] },
    { id: "3", name: "Construção", statuses: [status("9", "Construindo", "indeterminate"), status("3", "Pronto", "done")] },
  ];
  const found = await call(session([types, grouped]), "tracker.schema", { project: "OPS" });
  const levels = found.types.map((type: { name: string; level: number }) => [type.name, type.level]);
  expect(levels).toEqual([
    ["Épico", 1],
    ["Bug", 2],
    ["Spike", 2],
    ["Construção", 3],
    ["Teste", 3],
  ]);
  expect(found.types[0].children).toEqual(["Bug", "Spike"]);
  expect(found.types[1].children).toEqual(["Construção", "Teste"]);
  expect(found.types[1].statuses[1]).toEqual({ id: "7", name: "Corrigindo", category: "doing" });
  expect(found.types[3].statuses[1].category).toBe("done");
  expect(found.types[4].statuses).toEqual([]);
  expect(found.default).toBe("Bug");
});

test("a transition to a category walks through the workflow until it gets there", async () => {
  const fake = session([
    { fields: { status: status("1", "Aberto", "new") } },
    { transitions: [{ id: "21", to: status("5", "Em análise", "indeterminate") }] },
    { key: "BIG-1", status: { name: "Em análise" } },
    { transitions: [{ id: "22", to: status("1", "Aberto", "new") }, { id: "23", to: status("3", "Concluído", "done") }] },
    { key: "BIG-1", status: { name: "Concluído" } },
  ]);
  const answer = await call(fake, "tracker.transition", { issue: "BIG-1", category: "done" }, "k");
  expect(answer).toEqual({ ref: "BIG-1", status: "Concluído", changed: true });
  const sent = fake.calls.filter((one) => one.tool === "transitionJiraIssue").map((one) => one.args.transitionId);
  expect(sent).toEqual(["21", "23"]);
});

test("a transition that is already in the category changes nothing", async () => {
  const fake = session([{ fields: { status: status("7", "Corrigindo", "indeterminate") } }]);
  const answer = await call(fake, "tracker.transition", { issue: "BIG-1", category: "doing" }, "k");
  expect(answer).toEqual({ ref: "BIG-1", status: "Corrigindo", changed: false });
});

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("an image attachment is downloaded from the short-lived link and a document stays a name", async () => {
  const issue = {
    key: "BIG-1",
    fields: {
      summary: "T",
      status: { name: "Fazendo" },
      attachment: [
        { id: "9", filename: "tela.png", mimeType: "image/png", size: 8 },
        { id: "10", filename: "notas.pdf", mimeType: "application/pdf", size: 4 },
      ],
    },
  };
  const fake = session([issue, { downloadUrl: "https://files.example/tela.png" }]).knowing(["downloadJiraIssueAttachment"]);
  const http = new FakeHttp().respond("GET", "https://files.example/tela.png", { status: 200, base64: PIXEL, body: "" });
  const loaded = await connector("jira", { mcp: fake.mcp, http, creds: CREDS });
  const read = await checkedCall(loaded, "tracker.issue", { issue: "BIG-1" });
  expect(read.attachments.map((file: { name: string; picture: unknown }) => [file.name, file.picture])).toEqual([
    ["tela.png", { media_type: "image/png", data: PIXEL }],
    ["notas.pdf", null],
  ]);
  expect(fake.calls[1].args).toMatchObject({ name: "downloadJiraIssueAttachment", inputs: { attachmentId: "9" } });
  expect(http.sent[0].binary).toBe(true);
  expect(http.sent[0].headers?.authorization).toBeUndefined();
});
