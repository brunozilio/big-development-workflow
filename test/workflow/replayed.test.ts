import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";

import { drive, load } from "./harness.ts";
import { type Fixtures, matches, replies } from "./replies.ts";

const FOLDER = new URL("../../fixtures/", import.meta.url);

const named = readdirSync(FOLDER).filter((file) => file.endsWith(".json")).map((file) => file.replace(/\.json$/, ""));

const fileOf = (name: string): string => name.split(".")[0];

const fixturesOf = (name: string): Fixtures => JSON.parse(readFileSync(new URL(`${name}.json`, FOLDER), "utf8"));

describe("the fixtures of big workflow run", () => {
  test("cover every shipped workflow and name only shipped ones", () => {
    const shipped = readdirSync(new URL("../../workflows/", import.meta.url)).map((file) => file.replace(/\.(ts|js)$/, ""));
    expect(shipped.filter((name) => !named.includes(name))).toEqual([]);
    expect(named.filter((name) => !shipped.includes(fileOf(name)))).toEqual([]);
  });

  for (const name of named) {
    test(`drive ${name} to completion`, async () => {
      const fixtures = fixturesOf(name);
      const workflow = await load(`workflows/${fileOf(name)}.ts`);
      const described = await workflow.describe();
      expect(described.workflows.map((one: { name: string }) => one.name)).toContain(fixtures.workflow);
      const options = { target: { workflow: fixtures.workflow }, rounds: fixtures.rounds };
      const { result } = await drive(workflow, fixtures.item, replies(fixtures), options);
      expect(result.state).toBe("completed");
      expect(result.result.outcome).toBe("passed");
    });
  }

  test("the package with a changes connection opens, updates and polls each change until done", async () => {
    const fixtures = fixturesOf("package.changes");
    const workflow = await load("workflows/package.ts");
    const options = { target: { workflow: fixtures.workflow }, rounds: fixtures.rounds };
    const { result, asked, journal } = await drive(workflow, fixtures.item, replies(fixtures), options);
    const replied = (one: any): boolean => journal.some((entry) => entry.seq === one.seq);
    const answered = (kind: string, action: string): any[] =>
      asked.filter((one) => one.kind === kind && (action === "" || (one.args?.capability === "changes" && one.args?.action === action)) && replied(one));
    expect(answered("call", "create").map((one) => one.args.args.environment)).toEqual(["hext", "prod"]);
    expect(answered("call", "create").map((one) => one.connection)).toEqual(["itsm", "itsm"]);
    expect(answered("call", "create")[0].args.args.settings).toEqual({ group: "squad-xpto", environment: "hext", risk: "moderate" });
    expect(answered("call", "update").length).toBeGreaterThan(1);
    expect(answered("call", "get").map((one) => one.args.args.change)).toEqual(["CHG0001", "CHG0001", "CHG0002"]);
    expect(answered("sleep", "").length).toBe(2);
    expect(answered("event", "").map((one) => one.args.filter.subject)).toEqual(["CHG0002"]);
    const changes = result.result.data.changes;
    expect([changes.hext.status, changes.prod.status, changes.prod.connection]).toEqual(["done", "done", "itsm"]);
    expect(changes.hext.local).toBeUndefined();
  });

  test("match part of an object and any element of a list", () => {
    const command = { seq: 1, kind: "wait.human", args: { view: [{ type: "markdown" }, { type: "review", change: "PR-7" }] } };
    expect(matches({ args: { view: [{ type: "review" }] } }, command)).toBe(true);
    expect(matches({ args: { view: [{ type: "merge" }] } }, command)).toBe(false);
    expect(matches({ step: "review" }, command)).toBe(false);
  });

  test("answer in call order, repeat the last and leave a wait open", () => {
    const reply = replies({ replies: { agent: { $replies: [{ text: "um" }, { text: "dois" }] }, event: { $unanswered: true } } });
    const said = [1, 2, 3].map((seq) => (reply({ seq, kind: "agent" }) as any).answer.ok.text);
    expect(said).toEqual(["um", "dois", "dois"]);
    expect(reply({ seq: 4, kind: "event" })).toBeUndefined();
    expect(() => reply({ seq: 5, kind: "call", args: { capability: "code", action: "merge" } })).toThrow("no fixture for `code.merge`");
  });
});
