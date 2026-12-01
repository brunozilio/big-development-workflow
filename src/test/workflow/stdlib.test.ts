import { describe, expect, test } from "bun:test";

import { builtin, files } from "./content.ts";
import { Fake, applicationItem, developed, item } from "./fake.ts";
import { PROVIDERS, STEPS, defaultWorkflow, pullRequestWorkflow, stepView } from "./fixtures.ts";
import { type Command, type Json, agentsNamed, calls, drive, ofKind } from "./harness.ts";

const prompt = (command: Command): string => command.args?.input?.prompt ?? "";

const viewOf = (command: Command): Json[] => (Array.isArray(command.args?.view) ? command.args.view : []);

function showsTheReviewerAndAsksForPortuguese(asked: Command[]) {
  const reviewing = ofKind(asked, "wait.human").find((command) => viewOf(command).some((block) => block.type === "review"));
  expect(reviewing).toBeDefined();
  const view = viewOf(reviewing!);
  expect(view.find((block) => block.type === "review")?.session).toBe("other");
  expect(view.every((block) => block.type !== "actions")).toBe(true);
  const prompts = ofKind(asked, "agent")
    .map((command) => command.args?.input?.prompt)
    .filter((text): text is string => typeof text === "string");
  expect(prompts.length).toBeGreaterThan(0);
  expect(prompts.filter((text) => !text.endsWith("Brazilian Portuguese."))).toEqual([]);
}

describe("the default workflow", () => {
  test("every dev step and the dev workflows are built in, typed and name no provider", () => {
    const paths = [
      ...STEPS.map((step) => `steps/${step}.js`),
      "steps/index.js",
      "steps/e2e.js",
      "workflows/default.ts",
      "workflows/pull-request.ts",
    ];
    for (const path of paths) {
      const text = builtin(path);
      const lower = text.toLowerCase();
      for (const provider of PROVIDERS) expect({ path, names: lower.includes(provider) }).toEqual({ path, names: false });
      expect({ path, comments: text.includes("//") && !text.includes("://") }).toEqual({ path, comments: false });
    }
    const shipped = paths.filter((path) => path.startsWith("steps/")).length;
    expect(files("steps/").length).toBeGreaterThanOrEqual(shipped);
    const index = builtin("steps/index.js");
    expect(STEPS.filter((step) => !index.includes(`default as ${step} `))).toEqual([]);
  });

  test("describes its statuses and its steps in order", async () => {
    const described = await (await defaultWorkflow()).describe();
    const workflow = described.workflows[0];
    expect(workflow.name).toBe("entrega");
    expect(workflow.statuses).toEqual([]);
    expect(workflow.steps[3].options.status).toEqual({ category: "doing" });
    expect(workflow.steps.map((call: Json) => call.id)).toEqual(STEPS);
    expect(workflow.steps[2].options.agent).toBe("tester");
    expect(workflow.steps[4].options.onFail).toBe("develop");
    expect(workflow.steps[4].options.agent).toBe("verifier");
    expect(workflow.steps[4].options.tester).toBe("tester");
    expect(workflow.steps[6].options.onFail).toBe("develop");
    expect(workflow.steps[7].options.onFail).toBe("develop");
    expect(workflow.steps[8].options.onChanges).toBe("develop");
    const known = [...STEPS];
    known.splice(known.indexOf("checks"), 0, "repo-checks", "e2e", "verifier");
    known.push("findings");
    expect(described.steps).toEqual(known);
  });

  test("the ticket goes to the project and connection chosen for the item", async () => {
    const fake = new Fake();
    const chosen = { ...item(null), project: "OPS", connection: "c9" };
    const { asked } = await drive(await defaultWorkflow(), chosen, (command) => fake.reply(command));
    const created = calls(asked, "create_issue");
    expect(created[0].args.args.project).toBe("OPS");
    expect(created[0].connection).toBe("c9");
  });

  test("delivers an item end to end", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await defaultWorkflow(), item(null), (command) => fake.reply(command));
    expect(result.state).toBe("completed");
    expect(result.result.outcome).toBe("passed");
    expect(ofKind(asked, "status.set").map((command) => command.args.name)).toEqual([
      "A fazer",
      "Fazendo",
      "Fazendo",
      "Fazendo",
      "Fazendo",
      "Fazendo",
      "Feito",
    ]);
    const planner = ofKind(asked, "agent")[0];
    expect(planner.args.name).toBe("planner");
    expect(planner.args.mode).toBe("plan");
    showsTheReviewerAndAsksForPortuguese(asked);
    const created = calls(asked, "create_issue");
    expect(created).toHaveLength(1);
    expect(created[0].args.args).toEqual({ project: "T", title: "Corrigir x", description: "1. mudar x" });
    const developers = agentsNamed(asked, "developer");
    expect(developers).toHaveLength(3);
    expect(prompt(developers[0])).toContain("1. mudar x");
    expect(prompt(developers[0])).toContain("T-9");
    expect(prompt(developers[1])).toContain("lint: erro em src/a.rs");
    const back = prompt(developers[2]);
    expect(back).toContain("src/a.rs:3: trate o erro");
    expect(back).toContain("faltou teste");
    expect(back).not.toContain("resolvido");
    expect(developers.slice(1).every((command) => command.args.input.session === "dev-1")).toBe(true);
    expect(developers.slice(1).every((command) => command.args.worktree === "item/i1")).toBe(true);
    const opened = calls(asked, "open_pull_request");
    expect(opened).toHaveLength(1);
    expect(opened[0].args.args.head).toBe("item/i1");
    expect(ofKind(asked, "wait.poll").map((command) => command.args.call.args.run)).toEqual([
      "CI-1",
      "CI-2",
      "REL-1",
      "REL-1",
      "REL-1",
    ]);
    expect(ofKind(asked, "event").some((command) => command.args.kind === "pipelines.run.finished")).toBe(true);
    expect(calls(asked, "submit_review").map((command) => command.args.args.verdict)).toEqual(["request_changes", "approve"]);
    expect(calls(asked, "resolve_thread").map((command) => command.args.args)).toEqual([{ thread: "t1", pr: "PR-7" }]);
    expect(calls(asked, "merge")[0].args.args).toEqual({ pr: "PR-7", method: "squash" });
    expect(calls(asked, "review_deployment")[0].args.args).toEqual({ run: "REL-1", deployments: ["D1"], decision: "approve" });
    expect(ofKind(asked, "impediment.set")).toEqual([]);
    const reviewers = agentsNamed(asked, "reviewer");
    expect(reviewers).toHaveLength(2);
    expect(reviewers.every((command) => command.args.mode === "plan" && command.args.input.pr === "PR-7")).toBe(true);
    const releases = agentsNamed(asked, "release");
    expect(releases).toHaveLength(1);
    expect(releases[0].args.mode).toBe("plan");
    expect(releases[0].args.lease).toEqual({ capability: "cloud" });
    expect(prompt(releases[0])).toContain("REL-1");
  });

  test("an english item asks in english and its english plan reaches the issue", async () => {
    const fake = new Fake();
    const english = { ...item(null), language: "en" };
    const plan =
      "# Customer sign-up\n\n## Description\nAs a clerk, I want to sign customers up so that I can serve them later.\n\n## Acceptance criteria\n- Given I am on the sign-up, when I save a customer, then it shows in the list.\n\n## Subtasks\n### Create the table\nCustomers table with name and document.";
    const { result, asked } = await drive(await defaultWorkflow(), english, (command) => {
      if (command.kind === "agent" && command.args.name === "planner") return { text: plan, session: "plan-1", output: null };
      const reply = fake.reply(command);
      if (reply === undefined) return undefined;
      if (command.kind === "agent" && command.args.name === "developer") reply.text = "Changed it.\n\nSummary: Signs customers up.";
      return reply;
    });
    expect(result.state).toBe("completed");
    const prompts = ofKind(asked, "agent")
      .map((command) => command.args?.input?.prompt)
      .filter((text): text is string => typeof text === "string");
    expect(prompts.length).toBeGreaterThan(0);
    expect(
      prompts.filter((text) => !text.includes("Reply and write everything in English.") || text.includes("Portuguese")),
    ).toEqual([]);
    expect(prompts.some((text) => text.includes("subtask 1 of 1: Create the table"))).toBe(true);
    const story: string = calls(asked, "create_issue")[0].args.args.description;
    expect(story.startsWith("**As** a clerk")).toBe(true);
    expect(story).toContain("## Acceptance criteria\n- **Given** I am");
    expect(calls(asked, "open_pull_request")[0].args.args.body).toBe("Signs customers up.\n\nIssue: T-9");
  });

  test("the merge offers first the method the repository's flow declares", async () => {
    const fake = new Fake();
    const chosen = { ...item(null), git: { "": { base: "develop", method: "rebase" } } };
    const { result, asked } = await drive(await defaultWorkflow(), chosen, (command) => fake.reply(command));
    expect(result.state).toBe("completed");
    const offered = ofKind(asked, "wait.human").find((command) => command.args.view[0].type === "merge");
    expect(offered?.args.view[0].methods).toEqual(["rebase", "squash", "merge"]);
  });

  test("a known issue is reused and a rejected deploy raises an impediment", async () => {
    const fake = new Fake({ rejectDeploy: true });
    const { result, asked } = await drive(await defaultWorkflow(), item("T-1"), (command) => fake.reply(command));
    expect(result.state).toBe("cancelled");
    expect(calls(asked, "create_issue")).toEqual([]);
    expect(agentsNamed(asked, "developer")[0].args.input.issue).toBe("T-1");
    expect(calls(asked, "review_deployment")[0].args.args.decision).toBe("reject");
    const impediments = ofKind(asked, "impediment.set").map((command) => command.args);
    expect(impediments[0]).toEqual({ on: true, reason: "the deploy to producao was rejected: janela de congelamento" });
    const askedReason = ofKind(asked, "wait.human").find((command) => viewOf(command).some((block) => block.type === "form"));
    expect(askedReason?.args.view[1].fields[0].kind).toBe("textarea");
    expect(calls(asked, "review_deployment")[0].args.args.comment).toBe("janela de congelamento");
    expect(
      impediments.some((args) => args.on === true && typeof args.reason === "string" && args.reason.startsWith("Release failed")),
    ).toBe(true);
    expect(ofKind(asked, "status.set").some((command) => command.args.name === "Feito")).toBe(false);
    expect(agentsNamed(asked, "release")).toEqual([]);
  });
});

function reviewedBy(verdicts: string[]) {
  const fake = new Fake();
  let round = 0;
  return defaultWorkflow().then((workflow) =>
    drive(workflow, item("T-1"), (command) => {
      if (command.kind === "agent" && command.args.name === "reviewer") {
        const verdict = verdicts[round] ?? verdicts[verdicts.length - 1];
        round += 1;
        const lines = [{ path: "src/app.js", line: 103, body: "1e308 vira null" }];
        return { text: "", session: "rev-1", output: { verdict, summary: `rodada ${round}`, lines } };
      }
      return fake.reply(command);
    }),
  );
}

const humanReviews = (asked: Command[]): number =>
  ofKind(asked, "wait.human").filter((command) => viewOf(command).some((block) => block.type === "review")).length;

describe("the review", () => {
  test("a reviewer that only wrote its verdict still reaches the pull request", async () => {
    const fake = new Fake();
    const written =
      "Vou revisar.Li os arquivos.\n## Veredito: `request_changes`\n\n## Comentários por linha\n1. src/a.ts:5 lê a env cedo";
    const { asked } = await drive(await defaultWorkflow(), item("T-1"), (command) => {
      if (command.kind === "agent" && command.args.name === "reviewer") return { text: written, session: "rev-1", output: null };
      return fake.reply(command);
    });
    const posted = calls(asked, "submit_review");
    const body: string = posted[0].args.args.body;
    expect(body.startsWith("## Veredito")).toBe(true);
    expect(body).toContain("src/a.ts:5");
    expect(posted[0].args.args.verdict).toBe("comment");
  });

  test("a reviewer that asks for changes sends the work back without waiting for a person", async () => {
    const { result, asked } = await reviewedBy(["request_changes", "approve"]);
    expect(result.state).toBe("completed");
    const posted = calls(asked, "submit_review");
    expect(posted[0].args.args.body).toBe("rodada 1");
    expect(posted[0].args.args.verdict).toBe("comment");
    expect(posted[0].args.args.lines[0].line).toBe(103);
    const developers = agentsNamed(asked, "developer");
    expect(developers).toHaveLength(4);
    expect(prompt(developers[2])).toContain("rodada 1");
    expect(prompt(developers[2])).toContain("trate o erro");
    expect(agentsNamed(asked, "reviewer")).toHaveLength(3);
    expect(humanReviews(asked)).toBe(2);
  });

  test("a reviewer that keeps asking for changes hands over to a person after three rounds", async () => {
    const { result, asked } = await reviewedBy(["request_changes"]);
    expect(result.state).toBe("completed");
    expect(agentsNamed(asked, "reviewer")).toHaveLength(5);
    expect(humanReviews(asked)).toBe(2);
  });
});

const WRITTEN_PLAN =
  "Vou ler o código antes.\n# Cadastro de clientes\n\n## Descrição\nComo atendente, eu quero cadastrar clientes para que eu os atenda depois.\n\n## Critérios de aceite\n- Dado que estou no cadastro, quando salvo um cliente, então ele aparece na lista.\n\n## Subtarefas\n### Criar a tabela\nTabela clientes com nome e documento.\n\n### Criar a ferramenta\nFerramenta MCP de cadastro.";

describe("the plan and the develop turns", () => {
  test("the plan gives the title, the story goes to the issue and the pull request is short", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await defaultWorkflow(), item(null), (command) => {
      const name = command.args?.name;
      if (command.kind === "agent" && name === "planner") return { text: WRITTEN_PLAN, session: "plan-1", output: null };
      const reply = fake.reply(command);
      if (reply === undefined) return undefined;
      if (command.kind === "agent" && name === "developer") {
        reply.text = "Mudei muita coisa.\n\nResumo: Cadastra clientes pela ferramenta MCP.";
      }
      return reply;
    });
    expect(result.state).toBe("completed");
    const created = calls(asked, "create_issue");
    const issue = created[0].args.args;
    expect(issue.title).toBe("Cadastro de clientes");
    const story: string = issue.description;
    expect(story.startsWith("**Como** atendente, **eu quero**")).toBe(true);
    expect(story).toContain("## Critérios de aceite\n- **Dado** que");
    expect(story).not.toContain("Criar a tabela");
    expect(created.slice(1).map((call) => [call.args.args.title, call.args.args.description, call.args.args.parent])).toEqual([
      ["Criar a tabela", "Tabela clientes com nome e documento.", "T-9"],
      ["Criar a ferramenta", "Ferramenta MCP de cadastro.", "T-9"],
    ]);
    const developer = prompt(agentsNamed(asked, "developer")[0]);
    expect(developer).toContain("**Dado** que estou no cadastro");
    expect(developer).toContain("Criar a tabela");
    const opened = calls(asked, "open_pull_request")[0].args.args;
    expect(opened.title).toBe("T-9 - Cadastro de clientes");
    expect(opened.body).toBe("Cadastra clientes pela ferramenta MCP.\n\nIssue: T-9");
  });

  test("each subtask moves to doing and to done around its own developer turn", async () => {
    const fake = new Fake();
    let made = 0;
    const { result, asked } = await drive(await defaultWorkflow(), item(null), (command) => {
      const args = command.args;
      if (command.kind === "agent" && args.name === "planner") return { text: WRITTEN_PLAN, session: "plan-1", output: null };
      if (args?.action === "create_issue" && typeof args.args?.parent === "string") {
        made += 1;
        return { ref: `T-1${made}`, title: args.args.title ?? null, status: "A fazer" };
      }
      return fake.reply(command);
    });
    expect(result.state).toBe("completed");
    const trail = asked
      .flatMap((command): string[] => {
        const args = command.args;
        if (command.kind === "agent" && args?.name === "developer") return [`dev:${args.input?.session ?? "-"}`];
        if (args?.action === "transition" && args.args?.issue !== "T-9") {
          return [`${args.args?.issue ?? ""}>${args.args?.status ?? args.args?.category ?? ""}`];
        }
        return [];
      })
      .slice(0, 6);
    expect(trail).toEqual(["T-11>doing", "dev:-", "T-11>done", "T-12>doing", "dev:dev-1", "T-12>done"]);
    const developers = agentsNamed(asked, "developer");
    expect(prompt(developers[0])).toContain("subtask 1 of 2: Criar a tabela (T-11)");
    expect(prompt(developers[0])).toContain("**Dado** que estou");
    expect(prompt(developers[1]).startsWith("Now do only subtask 2 of 2: Criar a ferramenta (T-12)")).toBe(true);
  });

  test("a developer that stops without a commit is told to go on in the same session", async () => {
    const fake = new Fake();
    let developedTimes = 0;
    const { result, asked } = await drive(await defaultWorkflow(), item("T-1"), (command) => {
      const reply = fake.reply(command);
      if (reply === undefined) return undefined;
      if (command.kind === "agent" && command.args.name === "developer") {
        developedTimes += 1;
        reply.base = "b0";
        reply.commit = developedTimes === 1 ? "b0" : "c1";
      }
      return reply;
    });
    expect(result.state).toBe("completed");
    const nudge = agentsNamed(asked, "developer")[1].args.input;
    expect(String(nudge.prompt).startsWith("You stopped without any commit")).toBe(true);
    expect(nudge.session).toBe("dev-1");
  });

  test("a develop run that left no commit fails there instead of at the pull request", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await defaultWorkflow(), item("T-1"), (command) => {
      const reply = fake.reply(command);
      if (reply === undefined) return undefined;
      if (command.kind === "agent" && command.args.name === "developer") {
        reply.commit = null;
        reply.base = null;
      }
      return reply;
    });
    expect(result.state).toBe("cancelled");
    expect(calls(asked, "open_pull_request")).toEqual([]);
    const reasons = ofKind(asked, "impediment.set")
      .map((command) => command.args.reason)
      .filter((reason): reason is string => typeof reason === "string");
    expect(reasons.some((reason) => reason.startsWith("Develop failed") && reason.includes("is not a git repository"))).toBe(true);
  });
});

const INFRA_PLAN =
  "# Fila de pedidos\n\n## Descrição\nComo loja, eu quero enfileirar pedidos para que nenhum se perca.\n\n## Critérios de aceite\n- Dado um pedido, quando ele chega, então entra na fila.\n\n## Subtarefas\n### Publicar na fila\nPublicar cada pedido na fila pedidos.\n\n## Infraestrutura\n### Criar a fila\nFila pedidos.";

const missing = () => [
  { title: "Criar a fila", details: "Fila pedidos em sa-east-1." },
  { title: "Criar o segredo", details: "Segredo pedidos-token." },
];

async function provisioned(checksFailing: number) {
  const fake = new Fake();
  let discovered = 0;
  let made = 0;
  return drive(await defaultWorkflow(), item(null), (command) => {
    const args = command.args;
    if (command.kind === "agent" && args.name === "planner") return { text: INFRA_PLAN, session: "plan-1", output: null };
    if (command.kind === "agent" && args.name === "infra-discover") {
      discovered += 1;
      const left =
        discovered === 1
          ? missing()
          : discovered <= 1 + checksFailing
            ? [{ title: "Criar a fila", details: "ainda não existe" }]
            : [];
      return { text: "", session: `disc-${discovered}`, output: { missing: left } };
    }
    if (command.kind === "agent" && args.name === "provisioner") {
      const manual = [{ title: "Criar a fila", instructions: "Abra um chamado no portal de infra pedindo a fila pedidos." }];
      return { text: "", session: "prov-1", output: { done: ["Criar o segredo"], manual } };
    }
    if (args?.action === "create_issue" && typeof args.args?.parent === "string") {
      made += 1;
      return { ref: `T-1${made}`, title: args.args.title ?? null, status: "A fazer" };
    }
    const offers = Array.isArray(args?.view?.[1]?.buttons) && args.view[1].buttons[0]?.id === "provisioned";
    if (command.kind === "wait.human" && offers) return { action: "provisioned", values: {}, by: "ana" };
    return fake.reply(command);
  });
}

const provisionWaits = (asked: Command[]): Command[] =>
  ofKind(asked, "wait.human").filter((command) => command.args?.view?.[1]?.buttons?.[0]?.id === "provisioned");

const askedToProvision = (asked: Command[]): string[] => provisionWaits(asked).map((command) => command.args.view[0].text ?? "");

describe("the provisioning", () => {
  test("infrastructure the change needs is discovered, provisioned and the rest handed to a person before the merge", async () => {
    const { result, asked } = await provisioned(0);
    expect(result.state).toBe("completed");
    const discovered = agentsNamed(asked, "infra-discover");
    expect(discovered).toHaveLength(2);
    expect(prompt(discovered[0])).toContain("## What the plan expected");
    expect(prompt(discovered[0])).toContain("### Criar a fila");
    expect(discovered[0].args.lease).toEqual({ capability: "cloud" });
    const check = prompt(discovered[1]);
    expect(check).toContain("Check only these");
    expect(check).toContain("Criar a fila (T-12)");
    expect(check).not.toContain("segredo");
    expect(agentsNamed(asked, "provisioner")[0].args.input.missing).toEqual(missing());
    const instructions = "Abra um chamado no portal de infra pedindo a fila pedidos.";
    expect(calls(asked, "create_issue").slice(1).map((call) => [call.args.args.title, call.args.args.description])).toEqual([
      ["Publicar na fila", "Publicar cada pedido na fila pedidos."],
      ["Criar a fila", instructions],
    ]);
    const texts = askedToProvision(asked);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("### Criar a fila (T-12)\nAbra um chamado");
    expect(texts[0]).not.toContain("segredo");
    const humans = ofKind(asked, "wait.human");
    const waited = humans.findIndex((command) => command.args?.view?.[1]?.buttons?.[0]?.id === "provisioned");
    const merged = humans.findIndex((command) => command.args?.view?.[0]?.type === "merge");
    expect(waited).toBeGreaterThanOrEqual(0);
    expect(merged).toBeGreaterThan(waited);
    const closed = calls(asked, "transition").some(
      (call) => JSON.stringify(call.args.args) === JSON.stringify({ issue: "T-12", category: "done" }),
    );
    expect(closed).toBe(true);
  });

  test("a resource the check still misses goes back to the person with what is missing", async () => {
    const { result, asked } = await provisioned(1);
    expect(result.state).toBe("completed");
    const texts = askedToProvision(asked);
    expect(texts).toHaveLength(2);
    expect(texts[1].startsWith("The check still misses: Criar a fila.")).toBe(true);
    expect(provisionWaits(asked)[1]?.args.view[1].buttons[1].id).toBe("skip_check");
  });

  test("a change without new infrastructure skips the provisioning without the provisioner", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await defaultWorkflow(), item(null), (command) => fake.reply(command));
    expect(result.state).toBe("completed");
    expect(askedToProvision(asked)).toEqual([]);
    const agents = ofKind(asked, "agent").map((command) => command.args.name);
    expect(agents).toContain("infra-discover");
    expect(agents).not.toContain("provisioner");
  });

  test("the provision view lists what a person creates and the agent's chats", async () => {
    const shown = await stepView("provision", {
      manual: [{ title: "Criar a fila", issue: "T-13", instructions: "Fila pedidos." }],
      session: "p1",
    });
    expect(shown[0].text ?? "").toContain("### Criar a fila (T-13)\nFila pedidos.");
    expect(shown[1]).toEqual({ type: "chat", session: "p1", composer: false });
  });
});

describe("the step views", () => {
  test("each step view is made of blocks", async () => {
    const workflow = await defaultWorkflow();
    const view = async (step: string, state: Json) => (await workflow.view(step, state)).map(({ native: _, ...block }: Json) => block);
    expect(await view("plan", { session: "s1" })).toEqual([{ type: "chat", session: "s1", composer: true }]);
    expect(await view("ticket", { issue: "T-1" })).toEqual([{ type: "issue", key: "T-1", capability: "tracker", comment: true }]);
    expect(await view("develop", { session: "s2" })).toEqual([{ type: "chat", session: "s2", composer: false }]);
    expect(await view("checks", { output: "erro" })).toEqual([{ type: "logs", text: "erro" }]);
    const ran = [
      { name: "bun run lint", state: "done", seconds: null, log: "ok" },
      { name: "bun test", state: "done", seconds: null, log: "12 pass" },
    ];
    const verified = { output: "x", ran, session: "v1", verdict: "✓ a\nVEREDITO: APROVADO", approved: true };
    let shown = await view("checks", verified);
    expect(shown[0].commands.map((command: Json) => command.name)).toEqual([
      "bun run lint",
      "bun test",
      "Verifier: acceptance criteria",
    ]);
    expect(shown[0].commands[2].state).toBe("done");
    expect(shown[0].commands[2].session).toBe("v1");
    expect(shown).toHaveLength(1);
    shown = await view("checks", { e2e: { session: "t1", cases: [{ case: "C-1", title: "Login", status: "failed" }] } });
    expect(shown[0].commands[0].session).toBe("t1");
    expect(shown[0].commands[0].state).toBe("failed");
    expect(shown).toHaveLength(1);
    expect((await view("checks", { session: "v1" }))[0].commands[0].state).toBe("running");
    expect(await view("checks", { session: "t1", state: "failed", output: "erro" })).toEqual([{ type: "logs", text: "erro" }]);
    expect(await view("pr", { title: "T", body: "B" })).toEqual([{ type: "markdown", text: "# T\n\nB" }]);
    expect(await view("ci", { run: "R" })).toEqual([{ type: "pipeline", run: "R", capability: "pipelines", gate: null }]);
    expect(await view("review", { pr: "P" })).toEqual([{ type: "review", change: "P", capability: "code" }]);
    expect(await view("review", { pr: "P", session: "r1" })).toEqual([
      { type: "review", change: "P", capability: "code", session: "r1" },
    ]);
    expect(await view("merge", { pr: "P", methods: ["squash"] })).toEqual([
      { type: "merge", change: "P", capability: "code", methods: ["squash"] },
    ]);
    expect(await view("release", { run: "R" })).toEqual([{ type: "pipeline", run: "R", capability: "pipelines", gate: null }]);
    expect(await view("plan", {})).toEqual([]);
    const prs = {
      prs: [
        { pr: "P1", name: "a/web", title: "T", body: "" },
        { pr: "P2", name: "a/api", title: "T", body: "" },
      ],
    };
    expect(await view("pr", prs)).toEqual([
      { type: "change", change: "P1", capability: "code" },
      { type: "change", change: "P2", capability: "code" },
    ]);
    const drafts = {
      prs: [
        { name: "a/web", title: "T", body: "" },
        { name: "a/api", title: "T", body: "" },
      ],
    };
    expect((await view("pr", drafts)).map((block: Json) => block.text)).toEqual(["# a/web: T\n\n", "# a/api: T\n\n"]);
    expect(await view("pr", { pr: "o/r#3", title: "T", body: "B" })).toEqual([
      { type: "change", change: "o/r#3", capability: "code" },
    ]);
    const runs = { run: "R1", runs: [{ run: "R1" }, { run: "R2" }] };
    expect(await view("ci", runs)).toEqual([
      { type: "pipeline", run: "R1", capability: "pipelines", gate: null },
      { type: "pipeline", run: "R2", capability: "pipelines", gate: null },
    ]);
    expect(await view("release", runs)).toHaveLength(2);
    expect(await view("release", { run: "R", notes: "## Notas", session: "s3" })).toEqual([
      { type: "pipeline", run: "R", capability: "pipelines", gate: null },
      { type: "markdown", text: "## Notas" },
      { type: "chat", session: "s3", composer: false },
    ]);
    expect(await view("merge", { pr: "P1", methods: ["squash"], merges: [{ pr: "P1" }, { pr: "P2" }] })).toHaveLength(2);
    expect(await view("review", { pr: "P1", prs: ["P1", "P2"] })).toHaveLength(2);
  });
});

describe("an application with several repositories", () => {
  test("two coded repositories are verified each and get a pull request per repository", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await defaultWorkflow(), applicationItem(), (command) =>
      command.kind === "agent" ? developed(command.args) : fake.reply(command),
    );
    expect(result.state).toBe("completed");
    const execs = ofKind(asked, "exec").map((command) => `${command.args.repository ?? ""}:${command.args.command ?? ""}`);
    expect(execs).toContain("web:lint");
    expect(execs).toContain("api:cargo test");
    expect(calls(asked, "open_pull_request").map((command) => [command.args.args.repo, command.connection])).toEqual([
      ["acme/web", "cw"],
      ["acme/api", "cw"],
    ]);
    const runs = calls(asked, "runs").map((command) => command.args.args.repo);
    expect(runs).toContain("acme/web");
    expect(runs).toContain("acme/api");
    expect(calls(asked, "merge")).toHaveLength(2);
    expect(calls(asked, "submit_review")).toHaveLength(3);
  });
});

function scannedItem(): Json {
  const chosen = applicationItem();
  chosen.application.repositories[0].bindings.quality = { connection: "sq", value: "acme_web" };
  chosen.application.repositories[0].bindings.security = { connection: "vc", value: "guid-web" };
  chosen.application.bindings = { tracker: { connection: "jt", value: "APP" } };
  return chosen;
}

function report(gate: string): Json {
  return {
    status: "done",
    gate,
    url: "https://sonar/dashboard?id=acme_web&pullRequest=7",
    ratings: { reliability: "C", security: "A", maintainability: "A" },
    counts: { bugs: 1, vulnerabilities: 0, smells: 0, hotspots: 0, hotspotsReviewed: 0 },
    coverage: 71.4,
    duplication: 1.2,
    conditions: [{ metric: "new_coverage", value: "71.4", threshold: "80", passed: gate === "passed" }],
    issues: [{ key: "AX1", type: "bug", severity: "major", message: "Null check", file: "src/cart.ts", line: 12 }],
    total: 1,
  };
}

describe("quality and security", () => {
  test("only the changed repositories bound to quality and security are analyzed and triaged", async () => {
    const fake = new Fake();
    let analyses = 0;
    const sinces: Json[] = [];
    const { result, asked } = await drive(await defaultWorkflow(), scannedItem(), (command) => {
      const args = command.args;
      const key = `${command.kind}:${args?.capability}.${args?.action}`;
      if (command.kind === "agent") return developed(args);
      if (key === "call:code.files_diff") return [{ path: "src/cart.ts" }];
      if (key === "call:security.status") return { status: "done", scannedAt: "2026-11-20T10:00:00Z", running: false };
      if (command.kind === "wait.poll" && args.call.capability === "security") {
        sinces.push(args.call.args.since ?? null);
        return { status: "done", scannedAt: "2026-11-25T10:00:00Z", running: false };
      }
      if (key === "call:security.findings") {
        return [
          { id: "11", title: "SQL injection", severity: 5, kind: "static", file: "cart.ts", line: 3 },
          { id: "12", title: "XSS", severity: 4, kind: "static", file: "src/other.ts", line: 9 },
        ];
      }
      if (command.kind === "wait.poll" && args.call.capability === "quality") {
        analyses += 1;
        return report(analyses === 1 ? "failed" : "passed");
      }
      if (command.kind === "wait.human" && args.view?.[0]?.type === "findings") {
        return { action: "findings.triage", values: { decisions: { "11": { choice: "task" } } }, by: "ana" };
      }
      return fake.reply(command);
    });
    expect(result.state).toBe("completed");
    expect(sinces.every((since) => since === "2026-11-20T10:00:00Z")).toBe(true);
    const polled = ofKind(asked, "wait.poll")
      .filter((command) => command.args.call.capability === "quality")
      .map((command) => command.args.call.args);
    expect(polled.length).toBeGreaterThanOrEqual(2);
    expect(polled.every((args) => args.project === "acme_web")).toBe(true);
    const prompts = agentsNamed(asked, "developer").map(prompt);
    expect(prompts.some((text) => text.includes("new_coverage") && text.includes("Null check"))).toBe(true);
    const scanned = calls(asked, "findings");
    expect(scanned.length).toBeGreaterThan(0);
    expect(scanned.every((command) => command.args.args.project === "guid-web")).toBe(true);
    const triaged = ofKind(asked, "wait.human").find((command) => command.args.view?.[0]?.type === "findings");
    const shown = triaged?.args.view[0].findings ?? null;
    expect(shown).toHaveLength(1);
    expect([shown[0].id, shown[0].suggested]).toEqual(["11", "fix"]);
    const tasks = calls(asked, "create_issue").filter((command) => String(command.args.args.title ?? "").includes("SQL injection"));
    expect(tasks).toHaveLength(1);
    expect(tasks[0].args.args.project).toBe("APP");
  });

  test("without any bound repository quality and security step aside", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await defaultWorkflow(), applicationItem(), (command) =>
      command.kind === "agent" ? developed(command.args) : fake.reply(command),
    );
    expect(result.state).toBe("completed");
    expect(calls(asked, "findings")).toEqual([]);
    expect(calls(asked, "files_diff")).toEqual([]);
    expect(ofKind(asked, "wait.poll").every((command) => command.args.call.capability !== "quality")).toBe(true);
  });

  test("a finding chosen to fix after the merge opens a security item for its repository", async () => {
    const fake = new Fake();
    const sinces: Json[] = [];
    const { result, asked } = await drive(await defaultWorkflow(), scannedItem(), (command) => {
      const args = command.args;
      const key = `${command.kind}:${args?.capability}.${args?.action}`;
      if (command.kind === "agent") return developed(args);
      if (key === "call:code.files_diff") return [{ path: "src/cart.ts" }];
      if (key === "call:security.status") return { status: "done", scannedAt: null };
      if (key === "call:security.findings") return [{ id: "11", title: "SQL injection", severity: 5, file: "src/cart.ts" }];
      if (command.kind === "wait.poll" && args.call.capability === "quality") return report("passed");
      if (command.kind === "wait.poll" && args.call.capability === "security") {
        sinces.push(args.call.args.since ?? null);
        return { status: "done", scannedAt: "2026-11-25T10:00:00Z" };
      }
      if (command.kind === "wait.human" && args.view?.[0]?.type === "findings") {
        return { action: "findings.triage", values: { decisions: { "11": { choice: "fix" } } }, by: "ana" };
      }
      if (command.kind === "child") return { state: "completed" };
      return fake.reply(command);
    });
    expect(result.state).toBe("completed");
    expect(sinces.every((since) => since === null)).toBe(true);
    const children = ofKind(asked, "child");
    expect(children).toHaveLength(1);
    const input = children[0].args.input;
    expect(children[0].args.workflow).toBe("security");
    expect(input.findings[0].id).toBe("11");
    expect(input.application.repositories.map((repository: Json) => repository.id)).toEqual(["web"]);
    const merged = asked.findIndex((command) => command.args?.action === "merge");
    const scanned = asked.findIndex((command) => command.args?.action === "findings");
    expect(merged).toBeLessThan(scanned);
  });
});

describe("the pull request workflow", () => {
  test("the workflows say which sources they accept", async () => {
    const described = await (await pullRequestWorkflow()).describe();
    const workflow = described.workflows[0];
    expect(workflow.accepts).toEqual(["pull_request"]);
    expect(workflow.steps.map((call: Json) => call.id)).toEqual(["develop", "checks", "ci", "review", "merge", "release"]);
    const defaults = await (await defaultWorkflow()).describe();
    expect(defaults.workflows[0].accepts).toEqual(["issue", "text"]);
  });
});

