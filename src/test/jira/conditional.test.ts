import { expect, test } from "bun:test";

import { overwritten } from "../../connectors/jira/overwritten.ts";
import { failure } from "../connector.ts";
import { session } from "./fake.ts";
import { call, jira } from "./setup.ts";

type Move = [string, string, string];

const history = (moves: Move[], field = "status") => ({
  histories: moves.map(([id, from, to]) => ({
    id,
    created: `2024-01-02T03:00:0${id}.000+0000`,
    author: { displayName: id === "2" ? "Ana" : "Bot" },
    items: [{ field, fieldId: field, fromString: from, toString: to }],
  })),
});

const at = (status: string, moves: Move[] = []) => ({ key: "BIG-1", fields: { status: { name: status } }, changelog: history(moves) });

const DONE = { transitions: [{ id: "31", to: { name: "Feito" } }] };
const ASKED = { issue: "BIG-1", status: "Feito", expected: "A fazer" };

test("a status that is not the one read is a conflict and nothing is moved", async () => {
  const fake = session([at("Bloqueado")]);
  const refused = await failure(call(fake, "tracker.transition", ASKED, "k"));
  expect([refused.kind, refused.message.includes("Bloqueado")]).toEqual(["conflict", true]);
  expect(fake.calls.map((sent) => sent.tool)).toEqual(["getJiraIssue"]);
  expect(fake.calls[0].args.expand).toBe("changelog");
});

test("a status already where it should be needs no write, whoever moved it", async () => {
  const answer = await call(session([at("Feito")]), "tracker.transition", ASKED, "k");
  expect(answer).toEqual({ ref: "BIG-1", status: "Feito", changed: false });
});

test("a transition that is gone because the status changed is a conflict", async () => {
  const gone = session([at("A fazer"), { transitions: [] }, at("Bloqueado")]);
  expect((await failure(call(gone, "tracker.transition", ASKED, "k"))).kind).toBe("conflict");
  const still = session([at("A fazer"), { transitions: [] }, at("A fazer")]);
  expect((await failure(call(still, "tracker.transition", ASKED, "k"))).kind).toBe("permanent");
});

test("an edit made during the transition is found in the history and told", async () => {
  const after = at("Feito", [["1", "Novo", "A fazer"], ["2", "A fazer", "Bloqueado"], ["3", "Bloqueado", "Feito"]]);
  const fake = session([at("A fazer", [["1", "Novo", "A fazer"]]), DONE, { status: { name: "Feito" } }, after]);
  const answer = await call(fake, "tracker.transition", ASKED, "k");
  expect(answer.replaced).toEqual({ field: "status", from: "A fazer", to: "Bloqueado", author: "Ana", at: "2024-01-02T03:00:02.000+0000" });
  expect(answer.changed).toBe(true);
});

test("a transition nobody crossed replaces nothing", async () => {
  const after = at("Feito", [["1", "Novo", "A fazer"], ["3", "A fazer", "Feito"]]);
  const fake = session([at("A fazer", [["1", "Novo", "A fazer"]]), DONE, { status: { name: "Feito" } }, after]);
  expect((await call(fake, "tracker.transition", ASKED, "k")).replaced).toBeNull();
});

test("only what came before the write was overwritten", () => {
  const held = (moves: Move[], hops = ["Feito"]) =>
    overwritten(at("A fazer"), at("x", moves), { field: "status", holds: hops.map((hop) => (value) => value === hop), start: "A fazer" })?.to ?? null;
  expect(held([["1", "A fazer", "Feito"], ["2", "Feito", "Bloqueado"]])).toBeNull();
  expect(held([["1", "A fazer", "Bloqueado"], ["2", "Bloqueado", "A fazer"], ["3", "A fazer", "Feito"]])).toBeNull();
  expect(held([["1", "A fazer", "Fazendo"], ["2", "Fazendo", "Bloqueado"], ["3", "Bloqueado", "Feito"]], ["Fazendo", "Feito"])).toBe("Bloqueado");
  expect(held([["1", "A fazer", "Bloqueado"]])).toBeNull();
});

test("an issue that changed after it was read is not edited, and an edit during the write is told", async () => {
  const seen = "2024-01-02T03:00:00.000+0000";
  const issue = (updated: string, moves: Move[] = []) => ({ key: "BIG-1", fields: { updated }, changelog: history(moves, "summary") });
  const stale = session([issue("2024-01-02T04:00:00.000+0000")]);
  const refused = await failure(call(stale, "tracker.update_issue", { issue: "BIG-1", title: "Novo", expected: seen }, "k"));
  expect(refused.kind).toBe("conflict");
  expect(stale.calls).toHaveLength(1);
  const after = issue(seen, [["2", "Velho", "Dela"], ["3", "Dela", "Novo"]]);
  const fake = session([issue("2024-01-02T03:00:00Z"), { key: "BIG-1" }, after]);
  const answer = await call(fake, "tracker.update_issue", { issue: "BIG-1", title: "Novo", expected: seen }, "k");
  expect(answer.replaced).toMatchObject({ field: "summary", from: "Velho", to: "Dela", author: "Ana" });
});

test("a write that says no expectation costs no extra read", async () => {
  const fake = session([at("A fazer"), DONE, { status: { name: "Feito" } }]);
  expect(await call(fake, "tracker.transition", { issue: "BIG-1", status: "Feito" }, "k")).toEqual({ ref: "BIG-1", status: "Feito", changed: true });
  expect(fake.calls[0].args.expand).toBeUndefined();
});

test("the writes say what they honour and the events say which read shows them", async () => {
  const loaded = await jira(session([]));
  const conditions = Object.fromEntries(loaded.provider().actions.filter((action: any) => action.condition).map((action: any) => [action.name, action.condition]));
  expect(Object.keys(conditions)).toEqual(["tracker.transition", "tracker.update_issue"]);
  expect(conditions["tracker.transition"]).toEqual({ arg: "expected", from: { "tracker.issue": "/result/status" }, replaced: "/result/replaced" });
  const anchored = loaded.module.events({ language: "en" }).filter((spec: any) => spec.after);
  expect(anchored.map((spec: any) => spec.name)).toEqual(["jira.comment.added", "jira.status.changed", "jira.impediment.changed"]);
  expect(anchored[0].after).toEqual([{ action: "tracker.issue", same: { "/subject": "/result/ref" }, version: { event: "/at", read: "/result/updated" } }]);
});
