import { describe, expect, test } from "bun:test";

import { admitted, baseOf, integrated } from "../release/arrival.js";
import { type Command, type Json, calls, drive, load, ofKind } from "./workflow/harness.ts";

const PROMOTE = [{ from: "develop", into: "release" }];

function member(id: string, git: Json, steps: Json[] = []): Json {
  const heads = Object.fromEntries(Object.entries(git).map(([repo, entry]: [string, Json]) => [repo, { base: entry.base ?? null, head: entry.head ?? null }]));
  return { id, title: id, issue: id, application: { id: "app" }, git: heads, input: { application: { id: "app" }, git }, steps };
}

const merged = (sha: string): Json => ({ id: "merge", state: "passed", output: { sha } });

describe("which delivered items a package takes", () => {
  const feature = member("feature", { web: { base: "develop", promote: PROMOTE } });
  const hotfix = member("hotfix", { web: { base: "main", promote: PROMOTE } });
  const trunk = member("trunk", { api: { base: "trunk", promote: [{ from: "trunk", into: "prod" }] } });

  test("an item integrates when it landed where its repository's flow promotes from", () => {
    expect([feature, hotfix, trunk].map(integrated)).toEqual([true, false, true]);
  });

  test("without a fixed base the package takes only what landed on the promotion lane", () => {
    const lane = { arrival: { integrated: true } };
    expect([feature, hotfix, trunk].filter((one) => admitted(lane, one)).map((one) => one.id)).toEqual(["feature", "trunk"]);
    expect([feature, hotfix, trunk].filter((one) => admitted({ arrival: {} }, one))).toHaveLength(3);
  });

  test("a fixed base takes what landed there, and the lane too when the arrival asks for it", () => {
    expect(admitted({ arrival: { base: "main" } }, hotfix)).toBe(true);
    expect(admitted({ arrival: { base: "main" } }, feature)).toBe(false);
    expect(admitted({ arrival: { base: "main", integrated: true } }, feature)).toBe(true);
  });

  test("the base comes from the repository first and from what a step delivered otherwise", () => {
    expect(baseOf(feature)).toBe("develop");
    const delivered = { id: "x", git: {}, input: {}, steps: [{ id: "pr", output: { prs: [{ base: "develop" }] } }, merged("s")] };
    expect(baseOf(delivered)).toBe("develop");
    expect(baseOf({ id: "y", git: {}, input: {}, steps: [] })).toBeNull();
  });
});

const APPLICATION = {
  id: "app",
  name: "Checkout",
  bindings: { tracker: { connection: "c1", value: "APP" }, changes: { connection: "c1", value: "mudancas" } },
  repositories: [{ id: "web", bindings: { code: { connection: "c1", value: "o/web" } } }],
};

const WINDOWS: Record<string, string> = { hext: "2026-11-26T22:00", prod: "2026-11-27T23:00" };

function stagesOf(view: Json[]): Json[] {
  return view.find((block) => block?.type === "stages")?.stages ?? [];
}

function person(view: Json[]): Json | undefined {
  for (const stage of stagesOf(view)) {
    if (stage.picker && !stage.window) return { action: "window", values: { env: stage.id, at: WINDOWS[stage.id] }, by: "ana" };
    const create = (stage.actions ?? []).find((action: Json) => action.id === "create_change" && !action.disabled);
    if (create) return { action: "create_change", values: { env: stage.id }, by: "ana" };
  }
  return undefined;
}

function world(stories: Json[]) {
  let offered = false;
  return (command: Command): Json | undefined => {
    if (command.kind === "event") return undefined;
    if (command.kind === "wait.human") return person(command.args?.view ?? []);
    if (command.kind !== "call") return null;
    const { capability, action, args } = command.args;
    switch (`${capability}.${action}`) {
      case "items.unclaimed":
        if (offered) return [];
        offered = true;
        return stories.map((story) => story.id);
      case "items.link":
      case "items.unlink":
        return { item: args.item };
      case "items.get":
        return stories.filter((story) => (args.items ?? []).includes(story.id));
      case "code.open_pull_request":
        return { ref: "o/web#5" };
      case "code.merge":
        return { merged: true, sha: "abc1234ff" };
      case "pipelines.runs":
        return [{ ref: "o/web/runs/9", state: "passed", head: "old9999" }];
      case "tracker.create_issue":
        return { ref: "APP-50", status: "Aberto" };
      case "changes.create":
        return { ref: `mock-${args.environment}`, key: `GMUD-${args.environment}`, status: "awaiting_approval" };
      case "changes.get":
        return { ref: args.change, status: "done" };
      case "changes.options":
        return [];
      default:
        return { ok: true };
    }
  };
}

describe("the package workflow", () => {
  test("declares that it groups, which items it admits and an arrival filter without the lane", async () => {
    const loaded = await load("workflows/package.ts");
    const described = await loaded.describe();
    const shape = described.workflows[0];
    expect(shape.groups).toEqual({ link: "link", unlink: "unlink", admits: true });
    expect(shape.triggers[0].filter.data).toEqual({ workflow: ["default", "pull-request"], step: "merge", state: "passed" });
    const host = loaded.host as Json;
    const target = { workflow: "package" };
    expect(host.admits(target, member("feature", { web: { base: "develop", promote: PROMOTE } }))).toBe(true);
    expect(host.admits(target, member("hotfix", { web: { base: "main", promote: PROMOTE } }))).toBe(false);
  });

  test("gathers a delivered story, promotes internally and needs a change for each outside environment", async () => {
    const story = member("APP-1", { web: { head: "feat/x", base: "develop", promote: PROMOTE } }, [merged("abc1234ff")]);
    const item = { id: "p1", workflow: "package", title: "Pacote", event: { kind: "item.step.finished" }, application: APPLICATION };
    const { result, asked } = await drive(await load("workflows/package.ts"), item, world([story]));
    expect(result.state).toBe("completed");
    expect(result.result.data.members).toEqual(["APP-1"]);
    expect(calls(asked, "link").map((command) => command.args.args.item)).toEqual(["APP-1"]);
    expect(calls(asked, "merge")).toHaveLength(1);
    expect(calls(asked, "create_issue")).toHaveLength(1);
    const created = calls(asked, "create").filter((command) => command.args.capability === "changes").map((command) => command.args.args);
    expect(created.map((change) => change.environment)).toEqual(["hext", "prod"]);
    expect(created[0].start).toBe("2026-11-26T22:00:00-03:00");
    expect(created[0].tasks[0].start).toBe("22:00");
    expect(created[1].tasks[0].start).toBe("23:00");
    const views = ofKind(asked, "wait.human").map((command) => command.args.view);
    const first = views[0].find((block: Json) => block.type === "members");
    expect(first).toMatchObject({ items: [{ id: "APP-1" }], removable: true, joinable: true, remove: "unlink" });
    const sealed = views[views.length - 1].find((block: Json) => block.type === "members");
    expect(sealed.joinable).toBe(false);
    expect(calls(asked, "accept").map((command) => command.args.args.on)).toEqual([false, false]);
  });

  test("a package built by hand takes nothing on its own and only what a person moves into it", async () => {
    const story = member("APP-2", { web: { base: "develop", promote: PROMOTE } }, [merged("s2")]);
    const item = { id: "p2", workflow: "package", title: "Pacote", application: APPLICATION };
    const seen: Command[] = [];
    const reply = world([story]);
    let moved = false;
    const answer = (command: Command): Json | undefined => {
      seen.push(command);
      if (command.kind !== "wait.human") return reply(command);
      if (moved) return undefined;
      moved = true;
      return { action: "link", values: { items: ["APP-2"] }, by: "ana" };
    };
    await expect(drive(await load("workflows/package.ts"), item, answer)).rejects.toThrow("answers something");
    const called = (action: string) => seen.filter((command) => command.kind === "call" && command.args.action === action);
    expect(called("unclaimed")).toHaveLength(0);
    expect(called("link").map((command) => command.args.args.item)).toContain("APP-2");
  });
});
