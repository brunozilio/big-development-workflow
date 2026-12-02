import { describe, expect, test } from "bun:test";

import { Fake, item, oneRepositoryItem, pullRequestItem } from "./fake.ts";
import {
  CASES_APPROVE,
  CASES_THEN_CHECKS,
  CUSTOM,
  ONLY_PR,
  ONLY_TICKET,
  VERIFIED_CHECKS,
  onlyCi,
  pullRequestWorkflow,
  stepView,
} from "./fixtures.ts";
import { type Command, type Json, agentsNamed, calls, drive, has, load, ofKind } from "./harness.ts";

const prompt = (command: Command): string => command.args?.input?.prompt ?? "";

describe("ci", () => {
  test("ci without any pipeline moves on and says why", async () => {
    const { result, asked } = await drive(await load("workflows/so-ci.ts", onlyCi(10)), item("T-1"), (command) =>
      command.kind === "call" ? [] : null,
    );
    const runs = calls(asked, "runs");
    expect(runs).toHaveLength(3);
    expect(has(runs[2].args.args, "ref")).toBe(false);
    expect(result.result).toEqual({ outcome: "skipped", state: "none" });
  });

  test("ci keeps waiting when the repository has pipelines", async () => {
    const { result, asked } = await drive(await load("workflows/so-ci.ts", onlyCi(4)), item("T-1"), (command) => {
      if (command.kind === "call" && !has(command.args.args, "ref")) return [{ ref: "old", state: "passed" }];
      return command.kind === "call" ? [] : null;
    });
    expect(calls(asked, "runs")).toHaveLength(5);
    expect(result.result.state).toBe("none");
  });

  test("a failed look at the repository keeps the ci waiting instead of failing", async () => {
    const { result, asked } = await drive(await load("workflows/so-ci.ts", onlyCi(3)), item("T-1"), (command) => {
      if (command.kind === "call" && !has(command.args.args, "ref")) {
        return { failed: { kind: "permanent", message: "ref is missing" } };
      }
      return command.kind === "call" ? [] : null;
    });
    expect(calls(asked, "runs")).toHaveLength(4);
    expect(result.result).toEqual({ outcome: "skipped", state: "none" });
  });

  test("ci ignores the runs the code host starts by itself", async () => {
    const dependabot = [{ ref: "D1", state: "queued", event: "dynamic", file: "dynamic/dependabot/dependabot-updates" }];
    const { result, asked } = await drive(await load("workflows/so-ci.ts", onlyCi(5)), item("T-1"), (command) =>
      command.kind === "call" ? dependabot : null,
    );
    expect(ofKind(asked, "wait.poll")).toEqual([]);
    expect(result.result).toEqual({ outcome: "skipped", state: "none" });
  });

  test("dependabot runs never count for the ci, even for an old application flag", async () => {
    for (const skip of [true, false]) {
      const chosen = { ...item("T-1"), application: { id: "app", name: "Loja", repositories: [], skipDependabot: skip } };
      const bot = [{ ref: "B1", state: "passed", event: "pull_request", actor: "dependabot[bot]" }];
      const { result, asked } = await drive(await load("workflows/so-ci.ts", onlyCi(3)), chosen, (command) => {
        if (command.kind === "call") return bot;
        if (command.kind === "wait.poll") return { ref: "B1", state: "passed", jobs: [] };
        if (command.kind === "event") return undefined;
        return null;
      });
      expect(result.result).toEqual({ outcome: "skipped", state: "none" });
      expect(ofKind(asked, "wait.poll")).toEqual([]);
    }
  });
});

describe("release", () => {
  test("a release without a deploy pipeline is skipped and still marks the item done", async () => {
    const text = `
import { workflow } from "sdk";
import { release } from "../steps/index.js";
export default workflow({
  name: "so-release",
  statuses: ["Feito"],
  steps: [release({ ref: "abc", patience: 2, doneStatus: "Feito" })],
});
`;
    const { result, asked } = await drive(await load("workflows/so-release.ts", text), item("T-1"), (command) =>
      command.kind === "call" ? [] : null,
    );
    expect(result.state).toBe("completed");
    expect(ofKind(asked, "status.set").map((command) => command.args.name)).toEqual(["Feito"]);
    expect(ofKind(asked, "agent")).toEqual([]);
  });
});

describe("checks", () => {
  test("checks without any command say so instead of an empty log", async () => {
    const text = `
import { workflow } from "sdk";
import { checks } from "../steps/index.js";
export default workflow({
  name: "so-checks",
  async run(ctx) {
    const checked = await checks(ctx, { commands: [] });
    return { outcome: checked.outcome, output: checked.data.output };
  },
});
`;
    const { result, asked } = await drive(await load("workflows/so-checks.ts", text), item("T-1"), () => undefined);
    expect(ofKind(asked, "exec")).toEqual([]);
    expect(result.result.outcome).toBe("passed");
    expect(String(result.result.output)).toContain("No verification command");
  });

  test("a verifier that fails the delivery fails the checks", async () => {
    const { result, asked } = await drive(await load("workflows/so-checks.ts", VERIFIED_CHECKS), item("T-1"), (command) =>
      command.kind === "agent" ? { text: "✗ cadastro\nVEREDITO: REPROVADO", session: "ver-1" } : undefined,
    );
    expect(ofKind(asked, "agent")[0].args.name).toBe("verifier");
    expect(result.result).toEqual({ outcome: "failed", error: "the verifier rejected the delivery" });
  });

  test("a verifier that rejects in english fails the checks", async () => {
    const { result } = await drive(await load("workflows/so-checks.ts", VERIFIED_CHECKS), item("T-1"), (command) =>
      command.kind === "agent" ? { text: "✗ sign-up\nVERDICT: REJECTED", session: "ver-1" } : undefined,
    );
    expect(result.result.outcome).toBe("failed");
  });
});

async function custom(labels: string[], event: boolean) {
  const workflow = await load("workflows/rapido.js", CUSTOM);
  const fake = new Fake();
  const given = { id: "i2", workflow: "rapido", title: "y", labels, branch: "feature/x", issue: null };
  return drive(workflow, given, (command) => {
    if (command.kind === "child") return { findings: 0 };
    if (command.kind === "event" && event) return { kind: "tracker.status.changed" };
    if (command.kind === "wait.human") return event ? undefined : { action: "ok", values: {}, by: "ana" };
    return fake.reply(command);
  });
}

describe("a custom workflow", () => {
  test("composes dev steps with conditions, branches and races", async () => {
    const { result, asked } = await custom([], false);
    expect(result.state).toBe("completed");
    expect(result.result).toEqual({ scan: { findings: 0 }, checks: "$ make test\nok\n", qa: "ok" });
    expect(ofKind(asked, "status.set").map((command) => command.args.name)).toEqual(["Backlog", "Em curso", "Pronto"]);
    expect(ofKind(asked, "agent")[0].args.name).toBe("planner");
    const forks = result.signals.filter((signal: Json) => signal.kind === "fork");
    expect(forks.map((fork: Json) => fork.mode)).toEqual(["all", "race"]);
    const child = ofKind(asked, "child")[0];
    expect(child.args).toEqual({ workflow: "varredura", input: { ref: "feature/x" } });
    expect(child.branch).toBe(forks[0].branches[1]);
    expect(ofKind(asked, "exec")[0].branch).toBe(forks[0].branches[0]);
    const qa = ofKind(asked, "wait.human")[0];
    expect([qa.step, qa.branch]).toEqual(["qa", forks[1].branches[1]]);
    expect(result.cancel).toEqual([ofKind(asked, "event")[0].seq]);

    const hotfix = await custom(["hotfix"], false);
    expect(hotfix.result.state).toBe("completed");
    expect(ofKind(hotfix.asked, "agent").every((command) => command.args.name === "developer")).toBe(true);

    const cancelled = await custom(["hotfix"], true);
    expect(cancelled.result.state).toBe("cancelled");
    expect(cancelled.result.reason).toBe("cancelado no tracker");
    expect(cancelled.result.cancel).toEqual([ofKind(cancelled.asked, "wait.human")[0].seq]);
  });
});

describe("test cases", () => {
  test("test cases are written, reviewed by a person and created linked to the issue", async () => {
    const fake = new Fake();
    let answers = 0;
    const { result, asked } = await drive(await load("workflows/casos-aprovados.ts", CASES_APPROVE), item("T-1"), (command) => {
      const offers = Array.isArray(command.args?.view) && command.args.view.some((block: Json) => block.approve === "approve_cases");
      if (command.kind === "wait.human" && offers) {
        answers += 1;
        if (answers === 1) return { action: "submit", values: { changes: "inclua o caso de tela" }, by: "ana" };
      }
      return fake.reply(command);
    });
    expect(result.state).toBe("completed");
    const testers = agentsNamed(asked, "tester");
    expect(testers.length).toBeGreaterThanOrEqual(3);
    expect(testers.some((command) => prompt(command).startsWith("Automate"))).toBe(true);
    expect(testers[0].args.mode).toBe("plan");
    expect(testers[1].args.input.session).toBe("test-1");
    expect(prompt(testers[1])).toContain("inclua o caso de tela");
    const created = calls(asked, "create_case")[0].args.args;
    expect(created.title).toBe("Cadastrar cliente pela API");
    expect(created.labels).toEqual(["e2e", "api"]);
    expect(created.issue).toBe("T-1");
    expect(created.issue_id).toBe("10009");
    expect(created.precondition).toBe("Dado nenhum cliente Ana");
    expect(created.folder).toBe("T-1");
    expect(created.steps).toEqual([
      { action: "Quando envio POST /clientes com nome=Ana", expected: "Então a resposta tem status 201\nE Ana fica gravada" },
    ]);
    expect(calls(asked, "create_cycle")[0].args.args.issue_id).toBe("10009");
    const run = prompt(testers[2]);
    expect(run).toContain("Z-T1");
    expect(run).toContain("Cadastrar cliente pela API");
    expect(testers[2].args.worktree).toBe("i1");
    expect(calls(asked, "record")[0].args.args).toEqual({
      case: "Z-T1",
      cycle: "Z-R1",
      status: "passed",
      comment: "api.spec.ts passou",
      issue_id: "10009",
    });
    expect(calls(asked, "finish_cycle")[0].args.args).toEqual({ cycle: "Z-R1", status: "done" });
    const summary = calls(asked, "comment").find((call) => call.args.args.issue === "T-1");
    const body: string = summary?.args.args.body ?? "";
    for (const part of ["Testes E2E", "Z-R1", "✅ Z-T1", "passou"]) expect(body).toContain(part);
    expect(calls(asked, "attach")).toEqual([]);
  });

  test.skip("a case the tester saw fail is recorded and fails the checks with its evidence", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await load("workflows/casos.ts", CASES_THEN_CHECKS), item("T-1"), (command) => {
      if (command.kind === "agent" && prompt(command).startsWith("Automate")) {
        const results = [{ case: "Z-T1", status: "failed", evidence: "esperava 201, veio 500" }];
        return { text: "", session: "test-2", output: { results } };
      }
      return fake.reply(command);
    });
    const views = ofKind(asked, "wait.human").map((command) => JSON.stringify(command.args));
    expect(views.filter((view) => view.includes("approve_cases"))).toEqual([]);
    expect(["failed", "cancelled"]).toContain(result.state);
    expect(calls(asked, "record")[0].args.args.status).toBe("failed");
    const text = JSON.stringify(result);
    expect(text).toContain("Z-T1");
    expect(text).toContain("esperava 201, veio 500");
  });

  async function e2eReported(reported: string) {
    const fake = new Fake();
    const told: string[] = [];
    const driven = await drive(await load("workflows/casos.ts", CASES_THEN_CHECKS), item("T-1"), (command) => {
      if (command.kind === "agent" && prompt(command).startsWith("Automate")) {
        told.push(prompt(command));
        const results = [{ case: reported, status: "passed", evidence: "api.spec.ts passou" }];
        return { text: "", session: "test-2", output: { results } };
      }
      return fake.reply(command);
    });
    expect(told.every((text) => text.includes("`case`") && text.includes("`Z-T1`"))).toBe(true);
    return driven;
  }

  test("a case reported by its key and another key in the title still counts", async () => {
    for (const reported of ["Z-T1 · DEMO-30-T1", "Z-T1", "### Z-T1 · Cadastrar cliente pela API (API)", "Cadastrar cliente pela API"]) {
      const { result, asked } = await e2eReported(reported);
      expect({ reported, state: result.state }).toEqual({ reported, state: "completed" });
      const recorded = calls(asked, "record");
      expect(recorded[0].args.args.status).toBe("passed");
      expect(recorded[0].args.args.comment).toBe("api.spec.ts passou");
    }
  });

  test.skip("a result for an unknown case key is named instead of silently not run", async () => {
    const { result, asked } = await e2eReported("Z-T12");
    expect(["failed", "cancelled"]).toContain(result.state);
    expect(calls(asked, "record")[0].args.args.status).toBe("not_run");
    const text = JSON.stringify(result);
    expect(text).toContain("unknown case key");
    expect(text).toContain("Z-T12");
  });

  test("each case keeps its terminal output and its screens as evidence", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await load("workflows/casos.ts", CASES_THEN_CHECKS), item("T-1"), (command) => {
      if (command.kind === "agent" && prompt(command).startsWith("Automate")) {
        const results = [
          {
            case: "Z-T1",
            status: "passed",
            evidence: "tela.spec.ts passou",
            output: "$ bunx playwright test\n✓ Z-T1 cadastra (2s)",
            files: ["out/z1.png", "out/z1.webm", "sumiu.png"],
          },
        ];
        return { text: "", session: "test-2", output: { results } };
      }
      if (command.kind === "exec" && Array.isArray(command.args.keep)) {
        const kept = [
          { id: "a1", name: "z1.png", size: 3, path: "out/z1.png" },
          { id: "b2", name: "z1.webm", size: 9, path: "out/z1.webm" },
        ];
        return { code: 0, output: "", stdout: "", stderr: "", kept };
      }
      return fake.reply(command);
    });
    expect(result.state).toBe("completed");
    const keeps = ofKind(asked, "exec").filter((command) => Array.isArray(command.args.keep));
    expect(keeps).toHaveLength(1);
    expect(keeps[0].args.keep).toEqual(["out/z1.png", "out/z1.webm", "sumiu.png"]);
    const comment: string = calls(asked, "record")[0].args.args.comment;
    expect(comment.startsWith("tela.spec.ts passou")).toBe(true);
    expect(comment).toContain("✓ Z-T1 cadastra");
    const text = JSON.stringify(result);
    expect(text).toContain('"id":"a1"');
    expect(text).toContain('"id":"b2"');
    expect(text).not.toContain("sumiu");
    const attach = calls(asked, "attach")[0].args;
    expect(attach.capability).toBe("tracker");
    expect(attach.args).toEqual({ issue: "T-1", files: [{ $file: "a1" }, { $file: "b2" }] });
    const summary = calls(asked, "comment").find((call) => call.args.args.issue === "T-1");
    expect(String(summary?.args.args.body ?? "")).toContain("✅ Z-T1");
    const shown = await stepView("checks", {
      e2e: {
        cases: [
          {
            case: "C-1",
            title: "Login",
            status: "failed",
            evidence: "falhou",
            output: "✗ C-1",
            files: [{ id: "a1", name: "c1.png", size: 3 }],
          },
        ],
      },
    });
    expect(shown[0].commands[0].log).toBe("falhou\n\n✗ C-1");
    expect(shown[0].commands[0].files[0].id).toBe("a1");
  });

  test("the e2e suite is what the step declares, and commands kept in a repository never run", async () => {
    const fake = new Fake();
    const chosen = {
      ...item("T-1"),
      application: {
        id: "app",
        name: "Loja",
        bindings: { tests: { connection: "z1", value: "QA" } },
        repositories: [
          { id: "web", directory: "/src/web", verify: [] },
          { id: "qa", directory: "/src/qa", e2e: ["npx cypress run"], e2eDirectory: "suites/web" },
        ],
      },
    };
    const told: string[] = [];
    const { result, asked } = await drive(await load("workflows/casos.ts", CASES_THEN_CHECKS), chosen, (command) => {
      if (command.kind === "agent" && prompt(command).startsWith("Automate")) {
        told.push(prompt(command));
        const results = [{ case: "Z-T1", status: "passed", evidence: "login.cy.ts passou" }];
        return { text: "", session: "test-2", output: { results } };
      }
      return fake.reply(command);
    });
    expect(result.state).toBe("completed");
    expect(told.length).toBeGreaterThan(0);
    expect(told.every((text) => !text.includes("npx cypress run"))).toBe(true);
    expect(ofKind(asked, "exec").some((command) => command.args.command === "npx cypress run")).toBe(false);
  });

  test("cases go to the test project chosen in the application", async () => {
    const fake = new Fake();
    const chosen = {
      ...item("T-1"),
      application: {
        id: "app",
        name: "App",
        bindings: { tests: { connection: "z1", value: "QA", capabilities: ["tests"] } },
        repositories: [{ id: "r", directory: "/src", bindings: { tests: { connection: "z1", value: "QA", capabilities: ["tests"] } }, verify: [] }],
      },
    };
    const QA_CASES = `
import { workflow } from "sdk";
import { cases, checks } from "../steps/index.js";
export default workflow({
  name: "casos-qa",
  steps: [cases({ approve: "auto" }), checks({ commands: [], tester: "tester" })],
});
`;
    const { asked } = await drive(await load("workflows/casos-qa.ts", QA_CASES), chosen, (command) => fake.reply(command));
    const created = calls(asked, "create_case")[0];
    expect(created.args.args.project).toBe("QA");
    expect(created.connection).toBe("z1");
    const cycle = calls(asked, "create_cycle")[0];
    expect(cycle.args.args.project).toBe("QA");
    expect(cycle.args.args.issue).toBe("T-1");
  });
});

describe("ticket", () => {
  test("a ticket without any tracker is skipped with a reason instead of blocking", async () => {
    const bare = { ...item(null), application: { id: "app", name: "App", repositories: [], bindings: {} } };
    const { result, asked } = await drive(await load("workflows/so-ticket.ts", ONLY_TICKET), bare, (command) =>
      command.kind === "call" && command.optional === true ? null : undefined,
    );
    const listed = calls(asked, "projects");
    expect(calls(asked, "create_issue")).toEqual([]);
    expect(result.result.outcome).toBe("skipped");
    expect(String(result.result.data.reason)).toMatch(/tracker|bound/i);
    expect((await stepView("ticket", result.result.data))[0].type).toBe("markdown");
  });

  test("a ticket with a chosen tracker still blocks when it is missing", async () => {
    const fake = new Fake();
    const chosen = { ...item(null), connection: "c9" };
    const { result, asked } = await drive(await load("workflows/so-ticket.ts", ONLY_TICKET), chosen, (command) => fake.reply(command));
    const created = calls(asked, "create_issue");
    expect(created[0].connection).toBe("c9");
    expect(has(created[0], "optional")).toBe(false);
    expect(result.result.data.issue).toBe("T-9");
  });
});

describe("pull request", () => {
  test("the pull request opens from the item's head into its base", async () => {
    const fake = new Fake();
    const chosen = { ...oneRepositoryItem(), git: { web: { base: "release/1", head: "fix/x" } } };
    const { result, asked } = await drive(await load("workflows/so-pr.ts", ONLY_PR), chosen, (command) => fake.reply(command));
    const opened = calls(asked, "open_pull_request");
    expect(opened[0].args.args.base).toBe("release/1");
    expect(opened[0].args.args.head).toBe("fix/x");
    expect(result.result.data.base).toBe("release/1");
  });

  test("a pull request with a remote default base sends no base", async () => {
    const fake = new Fake();
    const chosen = { ...oneRepositoryItem(), git: { web: { base: null, head: "fix/x" } } };
    const { asked } = await drive(await load("workflows/so-pr.ts", ONLY_PR), chosen, (command) => fake.reply(command));
    expect(has(calls(asked, "open_pull_request")[0].args.args, "base")).toBe(false);
  });

  test("an item started from a pull request reuses it instead of opening another", async () => {
    const { result, asked } = await drive(await load("workflows/so-pr.ts", ONLY_PR), pullRequestItem(), (command) =>
      command.args?.action === "pull_request"
        ? { ref: "acme/web#42", number: 42, title: "Ajusta y", body: "", url: "https://code/42", head: "feature/y", base: "main" }
        : null,
    );
    expect(calls(asked, "open_pull_request")).toEqual([]);
    const read = calls(asked, "pull_request");
    expect(read[0].args.args.pr).toBe("acme/web#42");
    expect(read[0].connection).toBe("cx");
    const data = result.result.data;
    expect([data.pr, data.number, data.reused]).toEqual(["acme/web#42", 42, true]);
  });

  test("a pull request item fixes its open comments then carries the same pull request to merge", async () => {
    const fake = new Fake();
    const { result, asked } = await drive(await pullRequestWorkflow(), pullRequestItem(), (command) => fake.reply(command));
    expect(result.state).toBe("completed");
    expect(calls(asked, "open_pull_request")).toEqual([]);
    const merged = calls(asked, "merge");
    expect([merged[0].args.args.pr, merged[0].connection]).toEqual(["acme/web#42", "cx"]);
    const prompts = agentsNamed(asked, "developer").map(prompt);
    expect(prompts[0] ?? "").toContain("trate o erro");
    expect(calls(asked, "runs").map((command) => command.args.args.ref)).toContain("feature/y");
  });

  test("a pull request without pending work skips the developer", async () => {
    const text = `
import { workflow } from "sdk";
import { develop } from "../steps/index.js";
export default workflow({
  name: "so-develop",
  async run(ctx) {
    const done = await develop(ctx, { agent: "developer", feedbackOnly: true });
    return { outcome: done.outcome, data: done.data };
  },
});
`;
    const { result, asked } = await drive(await load("workflows/so-develop.ts", text), pullRequestItem(), (command) =>
      command.kind === "call" ? [{ id: "c1", body: "ok", resolved: true }] : null,
    );
    expect(ofKind(asked, "agent")).toEqual([]);
    expect(result.result.outcome).toBe("skipped");
    expect((await stepView("develop", result.result.data))[0].type).toBe("markdown");
  });
});

describe("merge", () => {
  test("the merge waits until the review approved every pull request", async () => {
    const probe = await load("probe.js", 'import { pendingOf } from "steps/merge.js";\n');
    const prs = [{ pr: "acme/web#1" }, { pr: "acme/api#2" }];
    const pending = (reviewed: Json) => probe.run("steps/merge.js", "pendingOf", reviewed, prs);
    expect(await pending({})).toEqual([]);
    expect(await pending({ verdict: "approve", prs: ["acme/web#1", "acme/api#2"] })).toEqual([]);
    expect(await pending({ verdict: "approve", pr: "acme/web#1" })).toEqual(["acme/api#2"]);
    expect(await pending({ verdict: "request_changes", pr: "acme/web#1" })).toEqual(["acme/web#1", "acme/api#2"]);
  });
});
