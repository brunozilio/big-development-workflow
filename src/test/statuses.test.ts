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
  return {
    calls,
    item,
    provided: (name: string) => provided[name] ?? null,
    async call(capability: string, action: string) {
      calls.push(`${capability}.${action}`);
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

  test("the transition asks by name or by category", () => {
    expect(transitionArgs("Feito")).toEqual({ status: "Feito" });
    expect(transitionArgs({ category: "done" })).toEqual({ category: "done" });
    expect(transitionArgs({ byType: {} })).toBeNull();
  });
});
