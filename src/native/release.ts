import type { ChangeTaskView, StageView, StepState, TaskKindView, TaskOwner } from "../ui/development/types.ts";
import { type Node } from "./parts.ts";
import { said } from "./words.ts";

const STATES: Record<StepState, string> = { pending: "queued", running: "running", waiting_human: "waiting", passed: "passed", failed: "failed", skipped: "skipped" };

const CHANGE: Record<string, string> = { done: "passed", cancelled: "rejected" };

function stage(one: StageView): Node[] {
  const facts = [
    ...(one.change ? [{ label: one.change.key, text: one.change.label, state: CHANGE[one.change.status] ?? "waiting", ...(one.change.url ? { url: one.change.url } : {}) }] : []),
    ...(one.window ? [{ label: said("blocks.taskStart"), text: one.window.replace("T", " ") }] : []),
  ];
  const actions = one.actions.filter((action) => !action.disabled).map((action) => ({
    kind: "submit",
    label: action.label,
    action: action.id,
    ...(action.icon ? { icon: action.icon } : {}),
    ...(action.variant === "primary" ? { variant: "primary" } : {}),
    ...(action.payload ? { payload: action.payload } : {}),
  }));
  return [
    { kind: "title", text: one.label, small: true, state: STATES[one.state] ?? "queued", ...(one.busy ? { line: [{ text: one.busy, faint: true }] } : {}) },
    ...(facts.length > 0 ? [{ kind: "facts", card: true, rows: facts }] : []),
    ...(actions.length > 0 ? [{ kind: "group", waiting: true, nodes: actions }] : []),
  ];
}

export const stagesNodes = (stages: StageView[]): Node[] => stages.flatMap(stage);

type Options = { tasks: ChangeTaskView[]; kinds: TaskKindView[]; owners: TaskOwner[]; locked: boolean };

export function tasksNodes({ tasks, kinds, owners, locked }: Options): Node[] {
  const kindOf = (one: ChangeTaskView) => kinds.find((kind) => kind.id !== undefined && kind.id === one.template) ?? kinds.find((kind) => kind.kind === one.kind);
  const ownerOf = (one: ChangeTaskView) => owners.find((owner) => owner.value === one.owner)?.label ?? one.owner;
  const rows = tasks.map((one) => ({
    id: one.id,
    icon: kindOf(one)?.icon ?? "task",
    title: one.title,
    text: one.detail,
    badges: ownerOf(one) ? [{ text: ownerOf(one) }] : [],
    value: one.start || one.end ? `${one.start}–${one.end}` : "",
    ...(one.files.length > 0 ? { note: one.files.map((file) => file.name).join(", ") } : {}),
    ...(one.link ? { url: one.link } : {}),
  }));
  const adds = kinds.filter((kind) => kind.id && kind.label).map((kind) => ({ kind: "submit", label: kind.label, icon: "plus", action: "add_task", payload: { template: kind.id } }));
  return [...(rows.length > 0 ? [{ kind: "rows", rows }] : []), ...(locked || adds.length === 0 ? [] : [{ kind: "group", waiting: true, nodes: adds }])];
}
