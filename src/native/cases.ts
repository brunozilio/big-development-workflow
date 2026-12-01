import type { TestCaseView } from "../ui/development/types.ts";
import { type Node } from "./parts.ts";
import { said } from "./words.ts";

const PARTS: ["given" | "when" | "then", string][] = [["given", "blocks.caseGiven"], ["when", "blocks.caseWhen"], ["then", "blocks.caseThen"]];

function lines(one: TestCaseView): Node {
  const rows = PARTS.flatMap(([part, key]) => (one[part] ?? []).map((text, at) => ({ label: said(at === 0 ? key : "blocks.caseAnd"), text })));
  return { kind: "facts", card: true, rows };
}

function shown(one: TestCaseView, at: number): Node {
  const label = `${at + 1}. ${one.title}`;
  const objective: Node[] = one.objective ? [{ kind: "markdown", text: one.objective, muted: true }] : [];
  const head: Node = { kind: "title", text: one.title, small: true, ...(one.ref ? { after: one.ref } : {}), badge: { text: said(one.kind === "ui" ? "blocks.caseKindUi" : "blocks.caseKindApi"), tone: one.kind === "ui" ? "accent" : "info" }, ...(one.url ? { link: { label: one.ref ?? one.title, url: one.url } } : {}) };
  return { kind: "fold", label, icon: one.kind === "ui" ? "computer" : "server", nodes: [head, ...objective, lines(one)] };
}

function finish(approve: string, changes: string | null): Node {
  const options = [
    { value: approve, label: said("blocks.casesCreate"), detail: said("blocks.casesCreateHint") },
    ...(changes ? [{ value: changes, label: said("blocks.requestChanges"), detail: said("blocks.casesChangesHint") }] : []),
  ];
  return {
    kind: "fold",
    label: said("blocks.casesFinish"),
    icon: "sReview",
    nodes: [
      { kind: "field", name: "changes", label: said("blocks.casesGeneralComment"), lines: 3 },
      { kind: "radio", name: "verdict", value: approve, options },
      { kind: "submit", label: said("blocks.send"), action: approve, actionFrom: "verdict", variant: "primary", fields: { changes: "changes" }, needs: changes ? [{ when: { name: "verdict", is: changes }, any: ["changes"] }] : [] },
    ],
  };
}

type Options = { cases: TestCaseView[]; session: string | null; approve: string | null; changes: string | null };

export function casesNodes({ cases, session, approve, changes }: Options): Node[] {
  if (cases.length === 0) return [{ kind: "markdown", text: said("blocks.casesEmpty"), muted: true }];
  const tabs = [
    { value: "cases", label: said("blocks.casesTab"), badge: `${cases.length}`, nodes: cases.map(shown) },
    ...(session ? [{ value: "chat", label: said("blocks.conversation"), nodes: [{ kind: "chat", session, composer: true }] }] : []),
  ];
  return [{ kind: "tabs", name: "view", tabs }, ...(approve ? [{ ...finish(approve, changes), waiting: true }] : [])];
}
