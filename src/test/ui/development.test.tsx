import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fakeHost } from "./host.tsx";

const UI = join(import.meta.dir, "../../ui");
const fake = fakeHost();
const keep = { fetch: globalThis.fetch, Request: globalThis.Request, Response: globalThis.Response, Headers: globalThis.Headers };

let shapes: typeof import("../../ui/development/shapes.ts");
let review: typeof import("../../ui/development/review.tsx");
let cases: typeof import("../../ui/development/cases.tsx");
let security: typeof import("../../ui/development/security.tsx");

const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dir, `${name}.json`), "utf8"));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, keep);

const React = await import("react");
const lib = await import("@testing-library/react");

beforeAll(async () => {
  const plugin = await import("../../ui/development.tsx");
  await plugin.default(fake.host);
  shapes = await import("../../ui/development/shapes.ts");
  review = await import("../../ui/development/review.tsx");
  cases = await import("../../ui/development/cases.tsx");
  security = await import("../../ui/development/security.tsx");
});

afterEach(() => {
  lib.cleanup();
  fake.calls.length = 0;
  fake.sent.length = 0;
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const wait = { timeout: 3000 };

function show(type: string, block: Record<string, unknown>) {
  const found = fake.blocks.get(type);
  if (!found) throw new Error(`no block ${type}`);
  const View = found.view;
  return lib.render(<View block={{ type, ...block }} />);
}

describe("the development page modules", () => {
  test("import only their own files, so the app serves them and hands them everything through the host", () => {
    const sources = files(UI).filter((path) => /\.(tsx?|jsx?)$/.test(path));
    for (const path of sources) {
      const text = readFileSync(path, "utf8");
      const imports = text.split("\n").filter((line) => /^\s*import\s/.test(line) && !/^\s*import\s+type\s/.test(line));
      expect(imports.filter((line) => !/from "\.\.?\//.test(line))).toEqual([]);
      expect(text).not.toMatch(/\bfetch\(|["'`]\/api\//);
    }
  });

  test("register the development blocks, the ones that fill the panel and the security screen", () => {
    expect([...fake.blocks.keys()].sort()).toEqual(["cases", "change", "findings", "issue", "merge", "pipeline", "quality", "review", "stages", "tasks"]);
    expect([...fake.blocks].filter(([, found]) => found.options?.fills).map(([type]) => type).sort()).toEqual(["cases", "review"]);
    expect(fake.screens.map((screen) => [screen.id, screen.icon, screen.label("pt-BR"), screen.label("en")])).toEqual([["security", "hSecurityCheck", "Segurança", "Security"]]);
  });
});

describe("the sections of a plan", () => {
  const of = (heading: string) => fake.planSections.find((section) => section.matches(heading));

  test("are recognised by their heading in the three languages and named in the person's", () => {
    const ids = (headings: string[]) => headings.map((heading) => of(heading)?.id);
    expect(ids(["Descrição", "Critérios de aceite", "Subtarefas", "Contexto", "Abordagem", "Arquivos críticos", "Riscos", "Verificação"])).toEqual(["story", "criteria", "subtasks", "context", "steps", "files", "risks", "checks"]);
    expect(ids(["Description", "Acceptance criteria", "Subtasks", "Critical files", "How to verify"])).toEqual(["story", "criteria", "subtasks", "files", "checks"]);
    expect(ids(["Descripción", "Criterios de aceptación", "Subtareas", "Riesgos", "Anything"])).toEqual(["story", "criteria", "subtasks", "risks", undefined]);
    expect(of("Subtasks").nested).toBe(true);
    expect([of("Risks").icon, of("Risks").label("pt-BR"), of("Risks").label("es"), of("Risks").label("en")]).toEqual(["alert", "Riscos", "Riesgos", "Risks"]);
  });

  test("show subtasks with their details, files with their notes and criteria with the stressed words", () => {
    const shown = (heading: string, body: string, items: string[] = []) => {
      const { view: View } = of(heading);
      return lib.render(<View section={{ heading, body, items }} />).container.textContent ?? "";
    };
    expect(shown("Subtarefas", "### Criar endpoint\nGET /busca.\n\n### Tela\nCampo de busca.")).toBe("1Criar endpointGET /busca.2TelaCampo de busca.");
    expect(shown("Arquivos", "", ["`crates/a.rs` — rota nova"])).toBe("crates/a.rsrota nova");
    expect(shown("Critérios de aceite", "", ["Dado que estou na busca, quando filtro, então vejo"])).toBe("**Dado que** estou na busca, **Quando** filtro, **Então** vejo");
    expect(shown("Descrição", "Como cliente, eu quero buscar para que eu ache.")).toBe("**Como** cliente, **Eu quero** buscar **Para que** eu ache.");
    expect(shown("Riscos", "Nenhum.")).toBe("Nenhum.");
  });

  test("keep the words of the story, the criteria, the subtasks and the files in the other languages", async () => {
    const { fileEntry, storied, stressed, subtasksOf } = await import("../../ui/development/plan.tsx");
    expect(stressed("Given a user, when they log in, then they see the board")).toBe("**Given** a user, **When** they log in, **Then** they see the board");
    expect(storied("As a user, I want SSO so that I log in once")).toBe("**As a** user, **I want** SSO **So that** I log in once");
    expect(stressed("Dado un usuario, cuando entra, entonces ve el tablero")).toBe("**Dado** un usuario, **Cuando** entra, **Entonces** ve el tablero");
    expect(storied("Como usuario, quiero SSO para que entre una vez")).toBe("**Como** usuario, **Quiero** SSO **Para que** entre una vez");
    expect(storied("Como pessoa da API, eu quero gerenciar produtos para manter o catálogo.")).toBe("**Como** pessoa da API, **Eu quero** gerenciar produtos **Para** manter o catálogo.");
    expect(subtasksOf("- Crear la ruta")).toEqual([{ title: "Crear la ruta", details: "" }]);
    expect(fileEntry("web/b.tsx")).toEqual({ path: "web/b.tsx", note: "" });
  });
});

describe("what the page reads from a connector", () => {
  test("an issue, a change and a run take the page's shape", () => {
    const issue = shapes.issueShape(fixture("call-issue"));
    expect(issue.key).toBe("K-1");
    expect(issue.title).toBe("Corrigir");
    const raw = fixture("call-change");
    const change = shapes.changeShape("o/r#3", raw.pull, raw.files, raw.threads);
    expect(change.files.every((f) => typeof f.diff === "string" && typeof f.firstLine === "number")).toBe(true);
    const pull = { ref: "o/r#3", number: 3, title: "PR", state: "open", head: "h", base: "main", author: "bia", reviews: [{ id: "1", author: "bia", verdict: "approve", body: "", at: "x" }] };
    const threads = [{ id: "d", path: "a.rs", line: 4, author: "bia", agent: "reviewer", body: "!", at: "x" }];
    const shaped = shapes.changeShape("o/r#3", pull, [{ path: "a.rs", additions: 1, deletions: 0, patch: "@@ -1,2 +4,3 @@\n+x" }], threads);
    expect(shaped.files[0].firstLine).toBe(4);
    expect(shaped.comments[0].kind).toBe("approved");
    expect(shaped.comments[1].author).toMatchObject({ name: "reviewer", agent: true });
    const run = shapes.pipelineShape("r9", { pipeline: "CI", state: "failed", head: "h", jobs: [
      { key: "build", name: "build", state: "passed", needs: [], steps: [] },
      { key: "test", name: "test", state: "cancelled", needs: ["build"], steps: [{ name: "x", state: "running" }] },
    ] });
    expect([run.state, run.ref, run.jobs[1].stage, run.jobs[1].state, run.jobs[1].steps[0].state]).toEqual(["failed", "h", 1, "failed", "running"]);
  });

  test("a change asks the connector three things, an issue asks by its name and the rest passes as it came", async () => {
    const asked: [string, Record<string, unknown>][] = [];
    const call = async (action: string, args: Record<string, unknown>) => {
      asked.push([action, args]);
      return action === "code.files_diff" || action === "code.review_comments" ? [] : { ref: "x", state: "merged" };
    };
    const change = await shapes.composed(call, "code.change", { change: "o/r#3" });
    expect(asked.map(([action]) => action)).toEqual(["code.pull_request", "code.files_diff", "code.review_comments"]);
    expect((change as { state: string }).state).toBe("merged");
    expect(await shapes.composed(call, "desk.anything", { a: 1 })).toEqual({ ref: "x", state: "merged" });
    await shapes.composed(call, "tracker.issue", { key: "K-1" });
    expect(asked.at(-1)).toEqual(["tracker.issue", { issue: "K-1" }]);
    const projects = (await shapes.composed(async () => fixture("call-projects"), "tracker.projects", {})) as { key: string }[];
    expect(projects.map((p) => p.key)).toContain("OPS");
  });

  test("a declared block is read with what waiting means for it", () => {
    expect(shapes.shaped({ type: "merge", pr: "o/r#1", waiting: true })).toMatchObject({ change: "o/r#1", ready: true, action: "merge", methods: [] });
    expect(shapes.shaped({ type: "findings", findings: [], triage: true, waiting: true })).toMatchObject({ triage: "findings.triage" });
    expect(shapes.shaped({ type: "tasks", tasks: [], kinds: [], waiting: false })).toMatchObject({ locked: true });
    expect(shapes.shaped({ type: "cases", cases: [{ title: "c", kind: "ui", given: ["a", " "] }], approve: "ok", waiting: true })).toMatchObject({ editable: true, cases: [{ kind: "ui", given: ["a"] }] });
  });

  test("a diff numbers each hunk from its own header and anchors only lines of the new file", () => {
    const diff = ["@@ -48,2 +48,3 @@ function a() {", " um", "+dois", " tres", "@@ -80,2 +97,2 @@ function b() {", "-velho", "+novo", " fim"].join("\n");
    expect(review.diffRows({ diff, firstLine: 1 }).map((r) => [r.sign, r.n, r.at])).toEqual([
      ["@", null, null], [" ", 48, 48], ["+", 49, 49], [" ", 50, 50], ["@", null, null], ["-", 80, null], ["+", 97, 97], [" ", 98, 98],
    ]);
    expect(review.diffRows({ diff: " a\n+b", firstLine: 41 }).map((r) => r.at)).toEqual([41, 42]);
  });

  test("comments on test case steps become the change request for the tester", () => {
    const listed = [{ title: "Criar cliente", kind: "api" as const, objective: "Persiste", ref: null, url: null, given: ["nenhum cliente"], when: ["envio POST"], then: ["201", "grava"] }];
    const text = cases.feedback(listed, "Faltou tela", [{ id: "n", file: "0", line: 3, body: "checar Location" }, { id: "m", file: "0", line: -1, body: "mais claro" }]);
    expect(text).toBe("Faltou tela\n\n### 1. Criar cliente\n- E grava: checar Location\n- Objetivo: mais claro");
  });
});

describe("the development blocks on a step", () => {
  test("an issue shows what the tracker answered and a comment goes back by the issue's name", async () => {
    fake.answer = (_, action) => (action === "tracker.issue" ? fixture("call-issue") : { id: "c9" });
    const view = show("issue", { connection: "c1", key: "K-1" });
    await lib.waitFor(() => expect(view.getByText("Corrigir")).toBeTruthy(), wait);
    lib.fireEvent.input(view.getByLabelText("Comentário"), { target: { value: "pronto" } });
    await lib.act(async () => void lib.fireEvent.click(view.getByRole("button", { name: "Comentar" })));
    expect(fake.calls.map(([, action, args]) => [action, args])).toContainEqual(["tracker.comment", { issue: "K-1", body: "pronto" }]);
  });

  test("an image attachment is shown and a document stays a name", async () => {
    const issue = {
      ...fixture("call-issue"),
      attachments: [
        { name: "tela.png", size: 8, picture: { media_type: "image/png", data: "iVBORw0KGgo=" } },
        { name: "notas.pdf", size: 4 },
      ],
    };
    fake.answer = () => issue;
    const view = show("issue", { connection: "c1", key: "K-1" });
    const img = await lib.waitFor(() => view.getByRole("img", { name: "tela.png" }), wait);
    expect(img.getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(view.getByText("notas.pdf")).toBeTruthy();
    expect(view.queryByRole("img", { name: "notas.pdf" })).toBeNull();
  });

  test("a merge shows the change that goes in and sends the chosen method", async () => {
    fake.answer = () => ({ ref: "o/r#3", number: 3, title: "Loja virtual", state: "open", head: "big/x", base: "main", author: "dev" });
    const view = show("merge", { connection: "c1", change: "o/r#3", waiting: true, methods: ["squash", "merge"], action: "merge" });
    expect(view.getByText("Fazer merge com squash")).toBeTruthy();
    await lib.waitFor(() => expect(view.getByText("Loja virtual")).toBeTruthy(), wait);
    await lib.act(async () => void lib.fireEvent.click(view.getByRole("button", { name: "Fazer merge com squash" })));
    expect(fake.sent).toEqual([["merge", { method: "squash" }]]);
  });

  test("findings waiting for triage send one decision per finding", async () => {
    const findings = [security.findingOf({ id: "1", title: "SQL Injection", severity: 5, file: "src/a.ts" }), security.findingOf({ id: "2", title: "Log", severity: 2, file: "src/log.ts" })];
    const view = show("findings", { connection: "v", project: "guid", findings, triage: true, waiting: true });
    expect(view.getByText("SQL Injection")).toBeTruthy();
    await lib.act(async () => void lib.fireEvent.click(view.getByRole("button", { name: "Confirmar" })));
    expect(fake.sent[0]?.[0]).toBe("findings.triage");
    expect(Object.keys((fake.sent[0]?.[1] as { decisions: object }).decisions).sort()).toEqual(["1", "2"]);
  });
});

describe("every declared block opens", () => {
  const stage = { id: "prd", label: "Produção", short: "PRD", icon: "sCode", state: "running", gate: "change", window: null, picker: true, change: { key: "CHG-1", status: "open", label: "Aberta", url: null }, busy: null, actions: [{ id: "deploy", label: "Implantar" }] };
  const task = { id: "t1", kind: "manual", title: "Rodar script", detail: "", owner: null, link: null, start: "", end: "", files: [] };
  const pull = { ref: "o/r#3", number: 3, title: "Loja virtual", state: "open", head: "big/x", base: "main", author: "dev", body: "corpo" };
  const run = { pipeline: "CI", state: "failed", head: "h", jobs: [{ key: "build", name: "build", state: "passed", needs: [], steps: [{ name: "compila", state: "passed" }] }] };
  const quality = { gate: "failed", ratings: { reliability: "A", security: "B", maintainability: "C" }, counts: { bugs: 1, vulnerabilities: 0, smells: 2, hotspots: 1, hotspotsReviewed: 0 }, coverage: 71.4, duplication: null, conditions: [{ metric: "m", label: "Cobertura", value: "71%", threshold: "80%", passed: false }], issues: [{ key: "k", type: "bug", message: "nulo", file: "a.ts", line: 1, url: null }], total: 1 };
  const answer = (action: string) => (action === "pipelines.run" ? run : action === "code.files_diff" ? [{ path: "a.rs", additions: 1, deletions: 0, patch: "@@ -1 +1 @@\n+x" }] : action === "code.review_comments" ? [] : pull);
  const shown: [string, Record<string, unknown>, string][] = [
    ["change", { connection: "c", change: "o/r#3" }, "Loja virtual"],
    ["review", { connection: "c", change: "o/r#3", waiting: true }, "a.rs"],
    ["pipeline", { connection: "c", run: "9" }, "compila"],
    ["quality", { connection: "c", project: "p", report: quality }, "nulo"],
    ["cases", { cases: [{ title: "Cria", kind: "api", given: ["x"], when: ["y"], then: ["z"] }], approve: "ok", waiting: true }, "Cria"],
    ["stages", { stages: [stage], waiting: true }, "CHG-1"],
    ["tasks", { tasks: [task], kinds: [{ kind: "manual", icon: "task", tone: "info" }], waiting: false }, "Rodar script"],
  ];
  for (const [type, block, expected] of shown) {
    test(type, async () => {
      fake.answer = (_, action) => answer(action);
      const view = show(type, block);
      await lib.waitFor(() => expect(view.queryAllByText(expected).length).toBeGreaterThan(0), wait);
    });
  }
});

describe("the security screen", () => {
  const application = {
    id: "a",
    name: "Loja",
    repositories: [
      { id: "r1", directory: "/code/loja", bindings: { quality: { connection: "q", value: "acme_loja" }, security: { connection: "v", value: "guid" } } },
      { id: "r2", directory: "/code/infra", bindings: { code: { connection: "g", value: "acme/infra" } } },
    ],
  };

  test("only what is bound to a report enters, and the filters cut by severity and text", () => {
    expect(security.targetsOf([application]).map((t) => t.key)).toEqual(["a/r1/quality", "a/r1/security"]);
    const findings = [security.findingOf({ id: "1", title: "SQL Injection", severity: 5, file: "src/a.ts" }), security.findingOf({ id: "2", title: "Log", severity: 2, file: "src/log.ts" })];
    expect(findings[0].suggested).toBe("fix");
    const block = { type: "findings" as const, connection: "v", project: "guid", scannedAt: null, url: null, triage: null, findings };
    const base = { application: "all", source: "all", severity: 0, search: "" };
    const ids = (shown: any) => shown?.findings.map((f: { id: string }) => f.id);
    expect(ids(security.filtered(block, { ...base, severity: 4 }))).toEqual(["1"]);
    expect(ids(security.filtered(block, { ...base, search: "log.ts" }))).toEqual(["2"]);
    expect(security.filtered(block, { ...base, search: "nada" })).toBeNull();
  });

  test("each bound repository shows its quality and security reports, read from the bound connections", async () => {
    fake.state = { ...fake.state, applications: [application] };
    fake.answer = (_, action) => {
      if (action === "quality.report") return { status: "done", gate: "passed", conditions: [], issues: [] };
      if (action === "security.status") return { status: "done", scannedAt: "2026-11-20T09:30:00Z" };
      return [{ id: "1", title: "SQL Injection", severity: 5, kind: "static" }];
    };
    const Screen = fake.screens[0].view;
    const view = lib.render(<Screen />);
    await lib.waitFor(() => expect(view.getByTestId("report-a/r1/security")).toBeTruthy(), wait);
    await lib.waitFor(() => expect(view.getByTestId("report-a/r1/quality")).toBeTruthy(), wait);
    expect(fake.calls.map(([connection, action]) => `${connection} ${action}`).sort()).toEqual(["q quality.report", "v security.findings", "v security.status"]);
  });

  test("with nothing bound it explains where to choose the project", () => {
    fake.state = { ...fake.state, applications: [] };
    const Screen = fake.screens[0].view;
    const view = lib.render(<Screen />);
    expect(view.getByText("Nada para mostrar ainda")).toBeTruthy();
    lib.fireEvent.click(view.getByRole("button", { name: "Abrir aplicações" }));
    expect(fake.navigated).toEqual(["/settings/applications"]);
  });
});
