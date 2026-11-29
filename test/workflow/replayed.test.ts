import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

import { drive, load } from "./harness.ts";
import { type Fixtures, matches, replies } from "./replies.ts";

const FOLDER = new URL("../../fixtures/", import.meta.url);

const named = readdirSync(FOLDER).filter((file) => file.endsWith(".json")).map((file) => file.replace(/\.json$/, ""));

const fixturesOf = (name: string): Fixtures => JSON.parse(readFileSync(new URL(`${name}.json`, FOLDER), "utf8"));

describe("the fixtures of big workflow run", () => {
  test("cover every shipped workflow", () => {
    const shipped = readdirSync(new URL("../../workflows/", import.meta.url)).map((file) => file.replace(/\.(ts|js)$/, ""));
    expect([...named].sort()).toEqual([...shipped].sort());
  });

  for (const name of named) {
    test(`drive ${name} to completion`, async () => {
      const fixtures = fixturesOf(name);
      const workflow = await load(`workflows/${name}.ts`);
      const described = await workflow.describe();
      expect(described.workflows.map((one: { name: string }) => one.name)).toContain(fixtures.workflow);
      const options = { target: { workflow: fixtures.workflow }, rounds: fixtures.rounds };
      const { result } = await drive(workflow, fixtures.item, replies(fixtures), options);
      expect(result.state).toBe("completed");
      expect(result.result.outcome).toBe("passed");
    });
  }

  test("match part of an object and any element of a list", () => {
    const command = { seq: 1, kind: "wait.human", args: { view: [{ type: "markdown" }, { type: "review", change: "PR-7" }] } };
    expect(matches({ args: { view: [{ type: "review" }] } }, command)).toBe(true);
    expect(matches({ args: { view: [{ type: "merge" }] } }, command)).toBe(false);
    expect(matches({ step: "review" }, command)).toBe(false);
  });

  test("answer in call order, repeat the last and leave a wait open", () => {
    const reply = replies({ replies: { agent: { $replies: [{ text: "um" }, { text: "dois" }] }, event: { $unanswered: true } } });
    const said = [1, 2, 3].map((seq) => reply({ seq, kind: "agent" }).text);
    expect(said).toEqual(["um", "dois", "dois"]);
    expect(reply({ seq: 4, kind: "event" })).toBeUndefined();
    expect(() => reply({ seq: 5, kind: "call", args: { capability: "code", action: "merge" } })).toThrow("no fixture for `code.merge`");
  });
});
