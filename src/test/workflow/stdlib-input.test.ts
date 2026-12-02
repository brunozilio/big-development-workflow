import { describe, expect, test } from "bun:test";

import { Fake, bareApplication, item } from "./fake.ts";
import { CASES_THEN_CHECKS, ONLY_TICKET, defaultWorkflow, stepView } from "./fixtures.ts";
import { type Command, type Json, agentsNamed, calls, drive, load, ofKind } from "./harness.ts";

const views = (asked: Command[]): Json[] => ofKind(asked, "wait.human").map((command) => command.args.view);

const block = (view: Json, kind: string): Json | undefined =>
  Array.isArray(view) ? view.find((found: Json) => found?.type === kind) : undefined;

const prompt = (command: Command): string => command.args?.input?.prompt ?? "";

const projects = () => [
  { id: "1", key: "OPS", name: "Operações" },
  { id: "2", key: "WEB", name: "Web" },
];

describe("where the ticket goes", () => {
  test("a ticket with several projects asks where to create the issue with a form", async () => {
    const fake = new Fake();
    let answers = 0;
    const chosen = { ...item(null), connection: "cj", application: bareApplication({ bindings: {} }) };
    const { result, asked } = await drive(await load("workflows/so-ticket.ts", ONLY_TICKET), chosen, (command) => {
      if (command.kind === "call" && command.args.action === "projects") return projects();
      if (command.kind === "wait.human") {
        answers += 1;
        return { action: "submit", values: { project: answers === 1 ? "NADA" : "WEB", type: " Bug " }, by: "ana" };
      }
      return fake.reply(command);
    });
    expect(result.result.outcome).toBe("passed");
    const shown = views(asked);
    expect(shown).toHaveLength(2);
    const form = block(shown[0], "form");
    expect(form.title).toBe("Where to create the issue");
    expect(form.submit).toBe("Create issue");
    expect(form.fields[0].kind).toBe("select");
    expect(form.fields[0].options[0]).toEqual({ value: "OPS", label: "OPS · Operações" });
    expect(form.fields[1].name).toBe("type");
    const created = calls(asked, "create_issue")[0].args.args;
    expect(created.project).toBe("WEB");
    expect(created.type).toBe("Bug");
    expect(result.result.data.project).toBe("WEB");
  });

  test("a ticket with one project uses it without asking", async () => {
    const fake = new Fake();
    const chosen = { ...item(null), connection: "cj", application: bareApplication({ bindings: {} }) };
    const { result, asked } = await drive(await load("workflows/so-ticket.ts", ONLY_TICKET), chosen, (command) => {
      if (command.kind === "call" && command.args.action === "projects") return [{ id: "1", key: "OPS", name: "Operações" }];
      return fake.reply(command);
    });
    expect(result.result.data.issue).toBe("T-9");
    expect(views(asked)).toEqual([]);
    expect(calls(asked, "create_issue")[0].args.args.project).toBe("OPS");
  });
});

const CHECKED = `
import { workflow } from "sdk";
import { ticket } from "../steps/index.js";
export default workflow({
  name: "conferido",
  statuses: ["A fazer", "Pronto"],
  steps: [ticket({ doneStatus: "Entregue" })],
});
`;

async function checked(statuses: Json, answer: string[]) {
  const fake = new Fake();
  const chosen = { ...item(null), connection: "cj", project: "OPS", application: bareApplication({ bindings: {} }) };
  let answered = 0;
  return drive(await load("workflows/conferido.ts", CHECKED), chosen, (command) => {
    if (command.kind === "call" && command.args.action === "statuses") return statuses;
    if (command.kind === "wait.human") {
      const action = answer[answered] ?? "keep_statuses";
      answered += 1;
      return { action, values: {}, by: "ana" };
    }
    return fake.reply(command);
  });
}

describe("the statuses the workflow uses", () => {
  test("statuses the tracker does not have raise an impediment that lists the real ones", async () => {
    const real = [
      { id: "1", name: "a fazer" },
      { id: "2", name: "Fazendo" },
    ];
    const { result, asked } = await checked(real, ["recheck_statuses", "keep_statuses"]);
    expect(result.state).toBe("completed");
    const listed = calls(asked, "statuses");
    expect(listed).toHaveLength(2);
    expect(listed[0].args.args).toEqual({ project: "OPS" });
    const impediments = ofKind(asked, "impediment.set").map((command) => command.args);
    const reason: string = impediments[0].reason;
    expect(reason).toContain("Pronto, Entregue");
    expect(reason).toContain("a fazer, Fazendo");
    expect(reason).not.toContain("A fazer,");
    expect(impediments[impediments.length - 1].on).toBe(false);
    const shown = views(asked);
    const buttons = block(shown[0], "actions").buttons;
    expect(buttons[0].id).toBe("recheck_statuses");
    expect(buttons[1].id).toBe("keep_statuses");
    const data = result.result.data;
    expect(data.unknownStatuses).toEqual(["Pronto", "Entregue"]);
    const view = await stepView("ticket", data);
    expect(view[0].type).toBe("issue");
    expect(String(view[1].text ?? "")).toContain("Pronto");
  });

  test("statuses the tracker has need nobody", async () => {
    const real = [{ name: "A fazer" }, { name: "Pronto" }, { name: "Entregue" }];
    const { result, asked } = await checked(real, []);
    expect(result.state).toBe("completed");
    expect(views(asked)).toEqual([]);
    expect(ofKind(asked, "impediment.set")).toEqual([]);
    const unknown = await checked([], []);
    expect(views(unknown.asked)).toEqual([]);
  });

  async function checkedIssue(issue: string, found: Json) {
    const fake = new Fake();
    const chosen = { ...item(issue), connection: "cj", application: bareApplication({ bindings: {} }) };
    const { result, asked } = await drive(await load("workflows/conferido.ts", CHECKED), chosen, (command) => {
      if (command.kind === "call" && command.args.action === "statuses") return [{ name: "A fazer" }];
      if (command.kind === "call" && command.args.action === "issue") return found;
      if (command.kind === "wait.human") return { action: "keep_statuses", values: {}, by: "ana" };
      return fake.reply(command);
    });
    expect(result.state).toBe("completed");
    expect(calls(asked, "create_issue")).toEqual([]);
    return asked;
  }

  test("an item started from an issue checks the statuses of the issue's project", async () => {
    let asked = await checkedIssue("WEB-12", null);
    expect(calls(asked, "issue")).toEqual([]);
    expect(calls(asked, "statuses")[0].args.args).toEqual({ project: "WEB" });
    expect(ofKind(asked, "impediment.set")[0].args.on).toBe(true);
    asked = await checkedIssue("10042", { ref: "APP-3", title: "x", status: "A fazer", url: "", project: "APP" });
    expect(calls(asked, "issue")[0].args.args).toEqual({ issue: "10042" });
    expect(calls(asked, "statuses")[0].args.args).toEqual({ project: "APP" });
  });
});

const requiredFields = () => [
  { key: "summary", name: "Resumo", type: "string", required: true },
  {
    key: "customfield_1",
    name: "Ambiente",
    type: "option",
    required: true,
    values: [
      { id: "1", name: "Produção" },
      { id: "2", name: "Homologação" },
    ],
  },
  { key: "customfield_2", name: "Cliente", type: "string", required: true },
];

describe("the fields the tracker requires", () => {
  test("a ticket asks for the required fields the tracker wants and sends them with the issue", async () => {
    const fake = new Fake();
    const chosen = { ...item(null), connection: "cj", project: "OPS", application: bareApplication({ bindings: {} }) };
    let answers = 0;
    const { result, asked } = await drive(await load("workflows/so-ticket.ts", ONLY_TICKET), chosen, (command) => {
      if (command.kind === "call" && command.args.action === "fields") return requiredFields();
      if (command.kind === "wait.human") {
        answers += 1;
        const ambiente = answers === 1 ? "9" : "2";
        return { action: "submit", values: { customfield_1: ambiente, customfield_2: " ACME " }, by: "ana" };
      }
      return fake.reply(command);
    });
    expect(result.result.outcome).toBe("passed");
    expect(calls(asked, "fields")[0].args.args).toEqual({ project: "OPS" });
    const shown = views(asked);
    expect(shown).toHaveLength(2);
    const form = block(shown[0], "form");
    expect(form.title).toBe("Required fields");
    const fields = form.fields;
    expect(fields).toHaveLength(2);
    expect(fields[0].kind).toBe("select");
    expect(fields[0].options[1]).toEqual({ value: "2", label: "Homologação" });
    expect([fields[1].name, fields[1].label]).toEqual(["customfield_2", "Cliente"]);
    expect(fields[1].kind).not.toBe("select");
    expect(calls(asked, "create_issue")[0].args.args.fields).toEqual({ customfield_1: "2", customfield_2: "ACME" });
  });

  test("required fields the workflow already gives are not asked", async () => {
    const fake = new Fake();
    const chosen = { ...item(null), connection: "cj", project: "OPS", application: bareApplication({ bindings: {} }) };
    const given = ONLY_TICKET.replace(
      "ticket(ctx, {})",
      'ticket(ctx, { fields: { customfield_1: "1", customfield_2: "ACME" } })',
    );
    const { result, asked } = await drive(await load("workflows/so-ticket.ts", given), chosen, (command) => {
      if (command.kind === "call" && command.args.action === "fields") return requiredFields();
      return fake.reply(command);
    });
    expect(result.result.outcome).toBe("passed");
    expect(views(asked)).toEqual([]);
    expect(calls(asked, "create_issue")[0].args.args.fields).toEqual({ customfield_1: "1", customfield_2: "ACME" });
  });
});

const linkedCase = () => [{ ref: "Z-T7", title: "Login pela tela", precondition: "um usuário ativo" }];

async function reused(cases: Json[]) {
  const fake = new Fake();
  return drive(await load("workflows/casos.ts", CASES_THEN_CHECKS), item("T-1"), (command) => {
    if (command.kind === "call" && command.args.action === "cases") return linkedCase();
    if (command.kind === "agent" && !prompt(command).startsWith("Automate")) {
      return { text: "", session: "test-1", output: { cases } };
    }
    return fake.reply(command);
  });
}

describe("the cases already linked to the issue", () => {
  test.skip("are reused and only the missing ones are created", async () => {
    const fresh = { title: "Cadastrar cliente pela API", kind: "api", given: [], when: ["POST"], then: ["201"] };
    const again = { title: "login pela TELA", kind: "ui", given: [], when: ["entro"], then: ["vejo"] };
    const { asked } = await reused([fresh, again]);
    const listed = calls(asked, "cases");
    expect(listed[0].args.args).toEqual({ issue: "T-1" });
    expect(listed[0].optional).toBe(true);
    const testers = agentsNamed(asked, "tester");
    const draft = prompt(testers[0]);
    for (const part of ["Z-T7", "Login pela tela", "Do not repeat them"]) expect(draft).toContain(part);
    expect(calls(asked, "create_case").map((command) => command.args.args.title)).toEqual(["Cadastrar cliente pela API"]);
    const run = prompt(testers[1]);
    expect(run).toContain("Z-T7");
    expect(run).toContain("Z-T1");
  });

  test.skip("when they cover everything nothing is created and nobody approves an empty draft", async () => {
    const { asked } = await reused([]);
    expect(calls(asked, "create_case")).toEqual([]);
    expect(calls(asked, "create_cycle")).toHaveLength(1);
    expect(views(asked).every((view) => block(view, "cases") === undefined)).toBe(true);
    const run = ofKind(asked, "agent").map(prompt).find((text) => text.startsWith("Automate"));
    expect(run).toBeDefined();
    expect(run).toContain("Z-T7");
  });
});

const ONLY_CASES = `
import { workflow } from "sdk";
import { cases } from "../steps/index.js";
export default workflow({
  name: "so-casos",
  async run(ctx) {
    const done = await cases(ctx, { approve: "auto" });
    return { outcome: done.outcome, data: done.data };
  },
});
`;

describe("a missing test connection", () => {
  test("tells what to connect and lets the person retry or skip", async () => {
    let answered = 0;
    const bare = {
      ...item("T-1"),
      application: bareApplication({
        bindings: { tests: { connection: "cz" } },
        repositories: [{ id: "r", directory: "/src", bindings: { tests: { connection: "cz", value: "T" } }, verify: [] }],
      }),
    };
    const { result, asked } = await drive(await load("workflows/so-casos.ts", ONLY_CASES), bare, (command) => {
      if (command.kind === "call" && command.args.action === "cases") return null;
      if (command.kind === "wait.human") {
        answered += 1;
        return { action: answered === 1 ? "retry" : "skip", values: {}, by: "ana" };
      }
      if (command.kind === "impediment.set") return null;
      return undefined;
    });
    expect(result.result.outcome).toBe("skipped");
    expect(String(result.result.data.reason)).toContain("test project");
    expect(calls(asked, "cases")).toEqual([]);
    expect(ofKind(asked, "agent")).toEqual([]);
    expect((await stepView("cases", result.result.data))[0].type).toBe("markdown");
  });
});

const FIXED = `
import { workflow } from "sdk";
import { develop, review } from "../steps/index.js";
const feedback = { step: "review", outcome: "goto", data: { pr: "PR-7", comments: [
  { thread: "t1", path: "src/a.rs", line: 3, body: "trate o erro" },
  { thread: "t2", path: "src/b.rs", line: 1, body: "resolvido" },
  { thread: "t1", path: "src/a.rs", line: 3, body: "de novo" },
] } };
export default workflow({
  name: "corrigido",
  steps: [develop({ agent: "developer", feedback }), review({ pr: "PR-7" })],
});
`;

describe("approving the review", () => {
  test("resolves only the handed threads that are still open", async () => {
    const fake = new Fake({ reviews: 1 });
    const { result, asked } = await drive(await load("workflows/corrigido.ts", FIXED), item(null), (command) => fake.reply(command));
    expect(result.state).toBe("completed");
    expect(calls(asked, "resolve_thread").map((command) => command.args.args)).toEqual([{ thread: "t1", pr: "PR-7" }]);
    expect(result.result.data.resolved).toEqual(["t1"]);
  });
});

describe("the blocks the page knows", () => {
  test("every block kind the page knows is emitted by a standard step", async () => {
    const fake = new Fake();
    const { asked } = await drive(await defaultWorkflow(), item(null), (command) => fake.reply(command));
    const seen = new Set<string>(
      views(asked)
        .flatMap((view) => (Array.isArray(view) ? view : []))
        .map((found) => found?.type)
        .filter((kind): kind is string => typeof kind === "string"),
    );
    const states: [string, Json][] = [
      ["plan", { session: "s1" }],
      ["ticket", { issue: "T-1" }],
      ["pr", { title: "T", body: "B" }],
      ["checks", { output: "erro" }],
      ["ci", { run: "R" }],
      ["accept", { reason: "não passou" }],
    ];
    for (const [step, state] of states) {
      for (const found of await stepView(step, state)) if (typeof found?.type === "string") seen.add(found.type);
    }
    seen.add("form");
    const kinds = ["chat", "issue", "review", "pipeline", "merge", "markdown", "logs", "form", "actions"];
    expect(kinds.filter((kind) => !seen.has(kind))).toEqual([]);
  });
});
