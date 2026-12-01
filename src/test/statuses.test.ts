import { describe, expect, test } from "bun:test";

import { trackerStatus, transitionArgs } from "../statuses.js";

const SCHEMA = {
  default: "Task",
  types: [
    { name: "Bug", statuses: [{ name: "Aberto", category: "todo" }, { name: "Corrigindo", category: "doing" }] },
    { name: "Task", statuses: [{ name: "A fazer", category: "todo" }, { name: "Fazendo", category: "doing" }, { name: "Revisado", category: "done" }, { name: "Feito", category: "done" }] },
  ],
};

function scopeOf(item: Record<string, unknown>, answers: Record<string, unknown>, provided: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const sent: Record<string, unknown>[] = [];
  return {
    calls,
    item,
    provided: (name: string) => provided[name] ?? null,
    sent,
    async call(capability: string, action: string, args?: unknown, options?: unknown) {
      calls.push(`${capability}.${action}`);
      sent.push({ action, args, options });
      return answers[`${capability}.${action}`] ?? {};
    },
  };
}

describe("the tracker names the status a step asks for by category or by issue type", () => {
  test("the category of the issue's type gives the first status, and the last one when it is done", async () => {
    const scope = scopeOf({ issue: "K-1" }, { "tracker.issue": { type: "Bug" }, "tracker.schema": SCHEMA });
    expect(await trackerStatus(scope, { category: "doing" })).toBe("Corrigindo");
    const task = scopeOf({ issue: "K-2" }, { "tracker.issue": { type: "Task" }, "tracker.schema": SCHEMA });
    expect(await trackerStatus(task, { category: "done" })).toBe("Feito");
  });

  test("a status fixed for the issue's type wins and the schema is not read", async () => {
    const scope = scopeOf({ issue: "K-1" }, { "tracker.issue": { type: "bug" } });
    expect(await trackerStatus(scope, { byType: { Bug: "Triagem" }, category: "doing" })).toBe("Triagem");
    expect(scope.calls).toEqual(["tracker.issue"]);
  });

  test("the issue a step provided counts, and an application without a tracker binding names nothing", async () => {
    const provided = scopeOf({}, { "tracker.issue": { type: "Task" }, "tracker.schema": SCHEMA }, { issue: "K-9" });
    expect(await trackerStatus(provided, { category: "todo" })).toBe("A fazer");
    const unbound = scopeOf({ application: { id: "app", bindings: {} } }, {});
    expect(await trackerStatus(unbound, { category: "doing" })).toBeNull();
    expect(unbound.calls).toEqual([]);
  });

  test("the issue the item started from gives the project and the connection before any step provides it", async () => {
    const sources = [{ kind: "issue", connection: "c-jira", subject: "OPS-25" }];
    const scope = scopeOf({ sources }, { "tracker.issue": { type: "Task", project: "OPS" }, "tracker.schema": SCHEMA });
    expect(await trackerStatus(scope, { category: "todo" })).toBe("A fazer");
    expect(scope.sent).toEqual([
      { action: "issue", args: { issue: "OPS-25" }, options: { connection: "c-jira" } },
      { action: "schema", args: { project: "OPS" }, options: { connection: "c-jira" } },
    ]);
    const unread = scopeOf({ sources }, { "tracker.schema": SCHEMA });
    expect(await trackerStatus(unread, { category: "todo" })).toBe("A fazer");
    expect(unread.sent[1].args).toEqual({ project: "OPS" });
  });

  test("without an issue the application's project counts, then the only project there is", async () => {
    const application = { id: "app", bindings: { tracker: { connection: "c", value: "APP" } } };
    const bound = scopeOf({ application }, { "tracker.schema": SCHEMA });
    expect(await trackerStatus(bound, { category: "todo" })).toBe("A fazer");
    expect(bound.sent).toEqual([{ action: "schema", args: { project: "APP" }, options: { connection: "c" } }]);
    const sole = scopeOf({}, { "tracker.projects": [{ key: "ONE" }], "tracker.schema": SCHEMA });
    expect(await trackerStatus(sole, { category: "todo" })).toBe("A fazer");
    expect(sole.sent[1].args).toEqual({ project: "ONE" });
  });

  test("with no project to ask for the schema is never read, so the step is not blocked", async () => {
    const several = scopeOf({}, { "tracker.projects": [{ key: "ONE" }, { key: "TWO" }] });
    expect(await trackerStatus(several, { category: "todo" })).toBeNull();
    expect(several.calls).toEqual(["tracker.projects"]);
  });

  test("an issue already in a status of the category keeps it", async () => {
    const statuses = [{ name: "Nova Demanda", category: "todo" }, { name: "Delivery Backlog", category: "todo" }, { name: "Fazendo", category: "doing" }];
    const schema = { default: "Task", types: [{ name: "Task", statuses }] };
    const scope = () => scopeOf({ issue: "K-1" }, { "tracker.issue": { type: "Task", status: "Delivery Backlog" }, "tracker.schema": schema });
    expect(await trackerStatus(scope(), { category: "todo" })).toBe("Delivery Backlog");
    expect(await trackerStatus(scope(), { category: "doing" })).toBe("Fazendo");
  });

  test("the transition asks by name or by category", () => {
    expect(transitionArgs("Feito")).toEqual({ status: "Feito" });
    expect(transitionArgs({ category: "done" })).toEqual({ category: "done" });
    expect(transitionArgs({ byType: {} })).toBeNull();
  });
});
