import { describe, expect, test } from "bun:test";

import { type Command, type Json, drive, load, ofKind } from "./harness.ts";

const TARGET = { workflow: "factory-evals" };

const CASE = '{ "name": "login", "origin": "orig:checks:1:escape:review:1", "commit": "bad1", "command": "test login" }';

function item(autonomy: string, findings: Json): Json {
  return {
    id: "i1",
    workflow: "factory-evals",
    title: "Avaliação",
    labels: [],
    branch: "item/i1",
    issue: null,
    factory: {
      kind: "factory.gate.escaped",
      subject: "orig:checks:1:escape:review:1",
      autonomy,
      origin: "orig",
      base: "/home/u/.big/factories/acme",
      chain: ["acme"],
      dir: ".big",
      data: { workflow: "entrega", step: "develop", gate: "checks", caught_by: "review", findings },
    },
  };
}

const finding = (): Json => ({
  id: "orig:checks:1:escape:review:1",
  kind: "escape",
  gate: "checks",
  caught_by: "review",
  detail: { caught: { body: "quebrou o login" } },
});

class Host {
  constructor(
    readonly detectorCatches: boolean,
    readonly listed: string,
  ) {}

  reply(command: Command): Json {
    switch (command.kind) {
      case "agent":
        return { text: "Resumo: caso novo", session: "s1", output: { branch: "item/i1" } };
      case "exec":
        return this.exec(command.args);
      case "wait.human":
        return { action: "approve", values: {}, by: "ana" };
      case "child":
        return { tuned: true };
      default:
        return null;
    }
  }

  exec(args: Json): Json {
    const command = String(args?.command ?? "");
    const env = args?.env ?? {};
    let code = 0;
    let out = "ok";
    if (typeof env.EVALS === "string") out = this.listed;
    else if (typeof env.COMMIT === "string") {
      code = this.detectorCatches ? 1 : 0;
      out = "rodou no commit";
    } else if (command.includes("merge-base")) out = "base0\n";
    else if (typeof env.TARGET === "string") out = "evals/login.json\n";
    return { code, output: out, stdout: out, stderr: "" };
  }
}

const evals = () => load("workflows/factory-evals.ts");

const run = async (given: Json, reply: (command: Command) => Json) =>
  drive(await evals(), given, reply, { target: TARGET, seed: "i1" });

describe("the factory meta loop over the dev develop step", () => {
  test("writes a case, checks it, promotes it into the base factory and hands off the gate", async () => {
    const host = new Host(true, `.big/evals/login.json\t${CASE}\n`);
    const { result, asked } = await run(item("near", [finding()]), (command) => host.reply(command));
    expect(result.state).toBe("completed");
    const agents = ofKind(asked, "agent");
    expect(agents).toHaveLength(1);
    expect(agents[0].args.name).toBe("eval-engineer");
    const prompt = String(agents[0].args.input.prompt ?? "");
    expect(prompt).toContain("quebrou o login");
    expect(prompt).toContain(".big/evals/");
    expect(ofKind(asked, "wait.human")).toHaveLength(1);
    const execs = ofKind(asked, "exec");
    expect(execs.some((command) => command.args.env?.COMMIT === "bad1")).toBe(true);
    expect(execs.some((command) => command.args.command === "test login")).toBe(true);
    const inherit = execs.find((command) => typeof command.args.env?.TARGET === "string");
    expect(inherit?.args.env.TARGET).toBe("/home/u/.big/factories/acme");
    expect(inherit?.args.env.BASE).toBe("base0");
    const child = ofKind(asked, "child");
    expect(child).toHaveLength(1);
    expect(child[0].args.workflow).toBe("factory-tune");
    expect(child[0].args.input.factory.data.step).toBe("checks");
  });

  test("rejecting the promotion cancels the item without merging", async () => {
    const host = new Host(true, `.big/evals/login.json\t${CASE}\n`);
    const { result, asked } = await run(item("near", [finding()]), (command) =>
      command.kind === "wait.human" ? { action: "reject", values: {}, by: "ana" } : host.reply(command),
    );
    expect(result.state).toBe("cancelled");
    expect(ofKind(asked, "exec").some((command) => String(command.args.command ?? "").includes("merge --no-ff"))).toBe(false);
    expect(ofKind(asked, "child")).toEqual([]);
  });

  test("autonomy decides where the human stands", async () => {
    const host = new Host(true, `f\t${CASE}\n`);
    const out = await run(item("out", [finding()]), (command) => host.reply(command));
    expect(out.result.state).toBe("completed");
    expect(ofKind(out.asked, "wait.human")).toEqual([]);
    const inside = await run(item("in", [finding()]), (command) => host.reply(command));
    const waits = ofKind(inside.asked, "wait.human");
    expect(waits).toHaveLength(2);
    expect(JSON.stringify(waits[0].args.view)).toContain("quebrou o login");
  });
});
