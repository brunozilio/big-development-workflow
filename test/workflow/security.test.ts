import { describe, expect, test } from "bun:test";

import { builtin } from "./content.ts";
import { type Command, type Json, calls, drive, load } from "./harness.ts";

const PATHS = ["workflows/security.ts", "packages/dev/steps/findings.js", "agents/security-fixer.ts"];

const PROVIDERS = ["veracode", "snyk", "sonar", "github", "jira"];

const workflow = () => load("workflows/security.ts");

function finding(id: number, severity: number): Json {
  return {
    id: String(id),
    title: "SQL Injection",
    severity,
    kind: "static",
    status: "open",
    new: true,
    policy: true,
    cwe: { id: "89", name: "SQL Injection" },
    cve: null,
    file: "src/db.rs",
    line: 42,
    module: null,
    component: null,
    version: null,
    description: "Unsanitized input reaches a query.",
    found: null,
    url: null,
  };
}

function item(): Json {
  return {
    id: "i1",
    workflow: "security",
    title: "Vulnerabilidades · Loja · 2026-11-24",
    labels: [],
    language: "pt-BR",
    schedule: { day: "2026-11-24" },
    application: {
      id: "app",
      name: "Loja",
      bindings: { tracker: { connection: "trk", value: "LOJA" } },
      repositories: [
        {
          id: "r1",
          directory: "/src/loja",
          bindings: {
            code: { connection: "code", value: "acme/loja" },
            security: { connection: "sec", value: "guid-1" },
          },
        },
      ],
    },
  };
}

class Fake {
  constructor(
    readonly found: Json,
    readonly openBody: string,
  ) {}

  reply(command: Command): Json {
    const args = command.args;
    switch (command.kind) {
      case "agent":
        return { text: "Summary: corrigido", session: "s1", output: { branch: "item/i1" } };
      case "wait.human": {
        const offered = (Array.isArray(args?.view) ? args.view : []).flatMap((block: Json) =>
          Array.isArray(block?.buttons) ? block.buttons : [],
        );
        const action = offered.some((button: Json) => button?.id === "cancel") ? "cancel" : "approve";
        return { action, values: {}, by: "ana" };
      }
      case "call":
        return this.call(args);
      default:
        return null;
    }
  }

  call(args: Json): Json {
    const inner = args?.args ?? {};
    switch (`${args?.capability}.${args?.action}`) {
      case "security.findings":
        return this.found;
      case "code.pull_requests":
        return [{ ref: "acme/loja#3", body: this.openBody }];
      case "tracker.projects":
        return [{ id: "1", key: "LOJA", name: "Loja" }];
      case "tracker.create_issue":
        return { ref: `LOJA-${String(inner.title ?? "").length}`, status: "A fazer" };
      case "tracker.statuses":
        return ["A fazer", "Fazendo", "Feito"];
      case "code.open_pull_request":
        return { ref: "acme/loja#9", number: 9, body: inner.body ?? null, head: inner.head ?? null };
      case "code.review_comments":
        return [];
      default:
        return { ok: true };
    }
  }
}

async function run(given: Json, fake: Fake) {
  return drive(await workflow(), given, (command) => fake.reply(command), { seed: "i1" });
}

describe("the security workflow", () => {
  test("is built in, never scheduled and names no provider", async () => {
    for (const path of PATHS) {
      const lower = builtin(path).toLowerCase();
      expect({ path, names: PROVIDERS.filter((provider) => lower.includes(provider)) }).toEqual({ path, names: [] });
    }
    const described = await (await workflow()).describe();
    const shape = described.workflows[0];
    expect(shape.name).toBe("security");
    expect(shape.triggers).toEqual([]);
    expect(shape.steps.map((step: Json) => step.id)).toEqual(["plan", "ticket", "develop", "checks", "pr", "review"]);
  });

  test("new findings become an issue with subtasks, a fix and a pull request that marks them", async () => {
    const fake = new Fake([finding(11, 5), finding(12, 4), finding(13, 3)], "Antigo\n\n<!-- security-findings: 12 -->");
    const { result, asked } = await run(item(), fake);
    expect(result.state).toBe("completed");
    const read = calls(asked, "findings");
    expect(read[0].connection).toBe("sec");
    expect(read[0].args.args.project).toBe("guid-1");
    expect(read[0].args.args.minSeverity).toBe(3);
    expect(calls(asked, "pull_requests")[0].connection).toBe("code");
    const issues = calls(asked, "create_issue");
    expect(issues[0].args.args.title).toBe("Corrigir vulnerabilidades · 2026-11-24");
    expect(issues).toHaveLength(3);
    const fixing = asked.find((command) => command.kind === "agent" && command.args.name === "security-fixer");
    expect(fixing).toBeDefined();
    expect(String(fixing?.args.input.prompt ?? "")).toContain("src/db.rs:42");
    const body = String(calls(asked, "open_pull_request")[0].args.args.body ?? "");
    expect(body).toContain("<!-- security-findings: 11,13 -->");
    expect(body).not.toContain("| 12 |");
  });

  test("a day without new findings ends right after reading them", async () => {
    const { result, asked } = await run(item(), new Fake([finding(12, 4)], "<!-- security-findings: 12 -->"));
    expect(result.state).toBe("completed");
    expect(result.result.findings).toEqual([]);
    expect(result.result.held).toEqual(["12"]);
    expect(calls(asked, "create_issue")).toEqual([]);
    expect(asked.every((command) => command.kind !== "agent")).toBe(true);
  });

  test("an application without a security project fails with what to do", async () => {
    const unset = item();
    unset.application.repositories[0].bindings.security = null;
    const { asked } = await run(unset, new Fake([], ""));
    const shown = asked.find((command) => command.kind === "wait.human");
    expect(shown).toBeDefined();
    expect(String(shown?.args.view[0].text ?? "")).toContain("Configurações → Aplicações");
  });
});
