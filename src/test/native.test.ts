import { expect, test } from "bun:test";

import { change, findingList, issue, merge, pipeline, qualityReport, review, stages, tasks, testCases } from "../blocks.js";
import { changeNodes, mergeNodes, reviewNodes } from "../native/change.ts";
import { issueNodes } from "../native/issue.ts";
import { pipelineNodes } from "../native/pipeline.ts";
import { changeShape, issueShape, pipelineShape } from "../ui/development/raw.ts";

type Any = any;

const every = (found: Any): Any[] => (Array.isArray(found) ? found.flatMap(every) : found && typeof found === "object" ? [found, ...Object.values(found).flatMap(every)] : []);
const kind = (nodes: Any, name: string) => every(nodes).filter((one) => one.kind === name && !("avatar" in one));

function localized(nodes: Any): void {
  for (const one of every(nodes)) {
    if (!("en" in one)) continue;
    expect(Object.keys(one).sort()).toEqual(["en", "es", "pt"]);
    for (const text of Object.values(one)) expect(String(text)).not.toMatch(/^blocks\./);
  }
}

test("the blocks of a connection say which action draws them and keep what the page reads", () => {
  const native = (block: Any) => block.native;
  expect(native(issue("APP-1"))).toEqual({ action: "tracker.view", args: { issue: "APP-1" } });
  expect(native(change("a/b#1"))).toEqual({ action: "code.view", args: { pr: "a/b#1", as: "change" } });
  expect(native(review("a/b#1", { session: "s" }))).toEqual({ action: "code.view", args: { pr: "a/b#1", as: "review", session: "s" } });
  expect(native(merge("a/b#1", ["squash"]))).toEqual({ action: "code.view", args: { pr: "a/b#1", as: "merge", methods: ["squash"] } });
  expect(native(pipeline("a/b!2"))).toEqual({ action: "pipelines.view", args: { run: "a/b!2" } });
  expect(merge("a/b#1", ["squash"])).toMatchObject({ type: "merge", change: "a/b#1", capability: "code", methods: ["squash"] });
});

const ISSUE = {
  ref: "APP-1", url: "https://x/APP-1", title: "Login", status: "Doing", type: "Story", assignee: "Ana", description: "texto",
  attachments: [{ name: "tela.png", size: "1 KB", url: "https://x/1" }],
  subtasks: [{ ref: "APP-2", title: "Um", done: true, type: "Task" }, { ref: "APP-3", title: "Dois" }],
  comments: [{ id: "c1", author: "Lia", body: "oi", at: "2026-01-01T00:00:00Z" }],
};

test("an issue shows what it has and takes a comment", () => {
  const nodes = issueNodes(issueShape(ISSUE), "Jira");
  localized(nodes);
  expect(kind(nodes, "title")[0]).toMatchObject({ text: "Login", after: "APP-1", link: { url: "https://x/APP-1" } });
  expect(kind(nodes, "section").map((one) => one.title.pt)).toEqual(["Anexos", "Subtarefas", "Comentários"]);
  expect(kind(nodes, "section")[1].progress).toEqual({ value: 1, total: 2 });
  expect(kind(nodes, "person").map((one) => [one.person.name, one.nodes[0].text])).toEqual([["Lia", "oi"]]);
  expect(kind(nodes, "submit")[0]).toMatchObject({ call: { action: "tracker.comment", args: { issue: "APP-1" } }, fields: { body: "comment" } });
  expect(kind(issueNodes(issueShape({ ref: "A" }), "Jira", false), "submit")).toEqual([]);
});

const PULL = { number: 7, title: "T", state: "open", url: "https://x/7", author: "ana", head: "f", base: "main", body: "corpo", reviews: [{ id: 1, author: "bia", verdict: "approve", body: "ok", at: "2026-01-01" }, { id: 2, author: "lu", verdict: "request_changes", body: "falta" }] };
const FILES = [{ path: "src/a.ts", additions: 2, deletions: 1, patch: "@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d" }];
const THREADS = [
  { id: "C1", thread: "T1", path: "src/a.ts", line: 2, author: "ana", body: "troca", resolved: false, at: "2026-01-01" },
  { id: "C2", thread: "T1", path: "src/a.ts", line: 2, author: "bia", body: "feito", resolved: false, at: "2026-01-02" },
  { id: "C3", thread: "T2", path: "src/a.ts", line: null, author: "ana", body: "velho", resolved: true, at: "2026-01-01" },
];
const CHANGE = changeShape("o/r#7", PULL, FILES, THREADS);

test("a review shows each thread once, with how to resolve, open again and reply", () => {
  const nodes = reviewNodes(CHANGE, { editable: true, session: "s1" });
  localized(nodes);
  const [file] = kind(nodes, "files")[0].files;
  expect(file.comments.map((one: Any) => [one.id, one.thread])).toEqual([["C1", "T1"], ["C2", "T1"], ["C3", "T2"]]);
  expect(file.threads.map((one: Any) => [one.id, one.line, one.resolved])).toEqual([["T1", 2, false], ["T2", undefined, true]]);
  const args = { pr: "o/r#7", thread: "T1" };
  expect(file.threads[0]).toMatchObject({ resolve: { action: "code.resolve_thread", args }, reopen: { action: "code.reopen_thread", args }, reply: { action: "code.reply_thread", args, body: "body" } });
  expect(kind(nodes, "submit")[0]).toMatchObject({ actionFrom: "verdict", fields: { body: "body", lines: "lines" } });
  expect(kind(nodes, "radio")[0].options.map((one: Any) => one.value)).toEqual(["comment", "approve", "request_changes"]);
  expect(kind(nodes, "chat")).toHaveLength(1);
});

test("a review that waits for nobody is only read", () => {
  const nodes = reviewNodes(CHANGE, { editable: false });
  expect(kind(nodes, "submit")).toEqual([]);
  expect(kind(nodes, "files")[0]).toMatchObject({ commentable: false, viewable: false });
  expect(kind(nodes, "person").map((one) => one.person.name)).toEqual(["bia", "lu"]);
});

test("the change and the merge show the pull request, and the merge sends the method", () => {
  localized(changeNodes(CHANGE, "GitHub"));
  expect(kind(changeNodes(CHANGE, "GitHub"), "title")[0]).toMatchObject({ after: "#7", badge: { tone: "success" } });
  const nodes = mergeNodes(CHANGE, { ready: true, methods: ["rebase", "squash"] });
  localized(nodes);
  expect(kind(nodes, "segmented")[0]).toMatchObject({ value: "rebase" });
  expect(kind(nodes, "submit")[0]).toMatchObject({ action: "merge", fields: { method: "method" } });
  expect(kind(mergeNodes(CHANGE, { ready: false, methods: ["squash"] }), "submit")).toEqual([]);
});

test("a run is drawn as its jobs", () => {
  const run = pipelineShape("o/r!1", { pipeline: "CI", file: "ci.yml", attempt: 2, event: "push", head: "main", state: "failed", jobs: [{ key: "a", name: "lint", state: "passed", steps: [{ name: "x", state: "passed" }] }, { key: "b", name: "test", needs: ["a"], state: "skipped" }] });
  const nodes = pipelineNodes(run, "GitHub");
  localized(nodes);
  expect(kind(nodes, "graph")[0].jobs.map((one: Any) => [one.id, one.needs, one.state, one.commands.length])).toEqual([["a", [], "passed", 1], ["b", ["a"], "skipped", 0]]);
});

const FINDING = { id: "1", title: "XSS", severity: 5, kind: "static", new: true, policy: true, cwe: { id: "CWE-79", name: "XSS" }, cve: null, file: "a.ts", line: 3, component: null, version: null, fixedIn: null, description: "d", held: null, suggested: "fix", decision: null, url: null };

test("findings are decided while they wait and shown as decided after", () => {
  const asking = (findingList({ project: "P", triage: true, findings: [FINDING] }) as Any).native.nodes;
  localized(asking);
  expect(kind(asking, "rows")[0].rows[0].choice).toMatchObject({ value: "fix" });
  expect(kind(asking, "submit")[0]).toMatchObject({ action: "findings.triage", fields: { decisions: "decisions" } });
  expect(kind(asking, "submit")[0].tally.parts[0].text.pt).toBe("{n} para corrigir agora");
  const decision = { choice: "task", reason: null, task: { key: "APP-9", url: "https://x" }, pr: null };
  const done = (findingList({ project: "P", triage: false, findings: [{ ...FINDING, decision }] }) as Any).native.nodes;
  expect(kind(done, "submit")).toEqual([]);
  expect(kind(done, "rows")[0].rows[0].outcome).toMatchObject({ text: { pt: "Tarefa APP-9" }, url: "https://x" });
  expect(kind((findingList({ findings: [] }) as Any).native.nodes, "empty")).toHaveLength(1);
});

test("quality, cases, stages and tasks are drawn from what the block holds", () => {
  const report = { gate: "failed", ratings: { reliability: "D", security: "A", maintainability: "B" }, counts: { bugs: 2, vulnerabilities: 0, smells: 1, hotspots: 0, hotspotsReviewed: 0 }, coverage: 71.44, duplication: null, conditions: [{ metric: "cov", value: "71", threshold: "80", passed: false }], issues: [], total: 0 };
  const quality = (qualityReport({ project: "P", branch: "b", report }) as Any).native.nodes;
  localized(quality);
  expect(kind(quality, "banner")[0]).toMatchObject({ tone: "danger" });
  expect(kind(quality, "measures")[0].items[3].value).toBe("71.4%");
  const cases = (testCases([{ title: "Login", kind: "ui", given: ["a"], when: ["b"], then: ["c"] }], { approve: "ok", changes: "again" }) as Any).native.nodes;
  localized(cases);
  expect(kind(cases, "submit")[0]).toMatchObject({ action: "ok", actionFrom: "verdict", fields: { changes: "changes" } });
  expect(cases.at(-1).waiting).toBe(true);
  const stage = { id: "dev", label: "Dev", short: "D", icon: "x", state: "waiting_human", gate: "none", window: null, picker: false, change: null, busy: null, actions: [{ id: "promote", label: "Promover", variant: "primary", payload: { env: "dev" } }, { id: "no", label: "Não", disabled: true }] };
  expect(kind((stages([stage]) as Any).native.nodes, "submit")).toEqual([{ kind: "submit", label: "Promover", action: "promote", variant: "primary", payload: { env: "dev" } }]);
  const task = { id: "t", kind: "deploy", title: "Deploy", detail: "", owner: "x", link: null, start: "10:00", end: "10:30", files: [] };
  const listed = (locked: boolean) => (tasks([task], { kinds: [{ id: "k", kind: "other", label: "Nova", icon: "task", tone: "info" }], owners: [{ value: "x", label: "Time X" }], locked }) as Any).native.nodes;
  expect(kind(listed(true), "rows")[0].rows[0]).toMatchObject({ value: "10:00–10:30", badges: [{ text: "Time X" }] });
  expect([kind(listed(true), "submit").length, kind(listed(false), "submit")[0].payload]).toEqual([0, { template: "k" }]);
});

test("what cannot be drawn leaves the block to the page instead of breaking the step", () => {
  expect((qualityReport({ project: "P", report: null }) as Any).native).toBeUndefined();
  expect((stages([{ id: "x" }]) as Any).native).toBeUndefined();
});
