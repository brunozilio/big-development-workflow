import type { ChangeData, Comment, DetailRow, MergeMethod } from "../ui/development/types.ts";
import { branch, commentNode, contact, linked, type Node } from "./parts.ts";
import { said } from "./words.ts";

const BADGE = {
  merged: { text: said("blocks.changeMerged"), tone: "accent", icon: "sMerge" },
  closed: { text: said("blocks.changeClosed"), tone: "danger", icon: "sPr" },
  open: { text: said("blocks.changeOpen"), tone: "success", icon: "sPr" },
};

const title = (change: ChangeData, more: Record<string, unknown> = {}): Node => ({ kind: "title", text: change.title, after: `#${change.number}`, ...more });

const short = (change: ChangeData) => [{ person: contact(change.author) }, branch(change.head), { text: said("blocks.changeInto") }, branch(change.base)];

export function changeNodes(change: ChangeData, name: string): Node[] {
  const added = change.files.reduce((sum, one) => sum + one.additions, 0);
  const removed = change.files.reduce((sum, one) => sum + one.deletions, 0);
  const rows = change.files.map((one) => ({ id: one.path, icon: "file", title: one.path.split("/").pop(), mono: one.path, value: `+${one.additions} −${one.deletions}` }));
  const line = [{ person: contact(change.author) }, { text: said("blocks.changeWantsMerge") }, branch(change.head), { text: said("blocks.changeInto") }, branch(change.base)];
  return [
    title(change, { badge: BADGE[change.state], line, ...linked(change.url, name) }),
    { kind: "person", person: contact(change.author), text: said("blocks.changeOpened"), nodes: change.body ? [{ kind: "markdown", text: change.body }] : [] },
    { kind: "section", title: said("blocks.reviewFiles"), note: `${change.files.length} · +${added} −${removed}`, nodes: [{ kind: "rows", rows }] },
  ];
}

function threadsOf(pr: string, comments: Comment[]) {
  const seen = new Map<string, Record<string, unknown>>();
  for (const one of comments) {
    if (!one.thread || seen.has(one.thread)) continue;
    const call = (action: string) => ({ action, args: { pr, thread: one.thread } });
    seen.set(one.thread, {
      id: one.thread,
      ...(typeof one.line === "number" ? { line: one.line } : {}),
      resolved: one.resolved === true,
      resolve: call("code.resolve_thread"),
      reopen: call("code.reopen_thread"),
      reply: { ...call("code.reply_thread"), body: "body" },
    });
  }
  return [...seen.values()];
}

function files(change: ChangeData, editable: boolean): Node {
  const listed = change.files.map((file) => {
    const comments = change.comments.filter((one) => one.file === file.path);
    return {
      ...file,
      comments: comments.map((one) => ({ id: one.id, author: contact(one.author), body: one.body, at: one.at, ...(typeof one.line === "number" ? { line: one.line } : {}), ...(one.thread ? { thread: one.thread } : {}) })),
      threads: threadsOf(change.key, comments),
    };
  });
  return { kind: "files", name: "lines", files: listed, commentable: editable, viewable: editable };
}

const VERDICTS = [
  { value: "comment", label: said("blocks.comment"), detail: said("blocks.reviewCommentHint") },
  { value: "approve", label: said("blocks.reviewApprove"), detail: said("blocks.reviewApproveHint") },
  { value: "request_changes", label: said("blocks.requestChanges"), detail: said("blocks.reviewChangesHint") },
];

const FINISH: Node = {
  kind: "fold",
  label: said("blocks.reviewFinish"),
  icon: "sReview",
  nodes: [
    { kind: "field", name: "body", label: said("blocks.reviewPlaceholder"), lines: 3 },
    { kind: "radio", name: "verdict", value: "approve", options: VERDICTS },
    {
      kind: "submit",
      label: said("blocks.reviewSend"),
      action: "approve",
      actionFrom: "verdict",
      variant: "primary",
      fields: { body: "body", lines: "lines" },
      needs: [
        { when: { name: "verdict", is: "comment" }, any: ["body"] },
        { when: { name: "verdict", is: "request_changes" }, any: ["body", "lines"] },
      ],
    },
  ],
};

export function reviewNodes(change: ChangeData, options: { editable: boolean; session?: string | null }): Node[] {
  const { editable, session } = options;
  const general = change.comments.filter((one) => !one.file && (one.kind !== "approved" || !editable)).map(commentNode);
  const tabs = [
    { value: "files", label: said("blocks.reviewFiles"), seen: "lines", nodes: [...general, files(change, editable)] },
    ...(session ? [{ value: "chat", label: said("blocks.conversation"), nodes: [{ kind: "chat", session, composer: editable }] }] : []),
  ];
  return [title(change, { small: true, line: [{ person: contact(change.author) }, branch(change.head)] }), { kind: "tabs", name: "view", tabs }, ...(editable ? [FINISH] : [])];
}

const METHODS: Record<MergeMethod, { value: string; label: unknown; submit: unknown }> = {
  squash: { value: "squash", label: said("blocks.mergeSquashShort"), submit: said("blocks.mergeSquash") },
  merge: { value: "merge", label: said("blocks.mergeMergeShort"), submit: said("blocks.mergeMerge") },
  rebase: { value: "rebase", label: said("blocks.mergeRebaseShort"), submit: said("blocks.mergeRebase") },
};

const fact = (row: DetailRow) => ({ label: row.label, text: row.text, mono: row.mono, url: row.url, note: row.note, ...(row.person ? { person: contact(row.person) } : {}) });

export function mergeNodes(change: ChangeData, options: { ready: boolean; methods: MergeMethod[]; checks?: DetailRow[]; result?: DetailRow[] | null }): Node[] {
  const head = title(change, { small: true, badge: BADGE[change.state], line: short(change) });
  if (options.result) return [head, { kind: "facts", card: true, rows: options.result.map(fact) }];
  if (change.state === "merged" || !options.ready) return [head];
  const methods = options.methods.filter((one) => METHODS[one]);
  const picked = methods[0] ?? "squash";
  const choice = { kind: "segmented", name: "method", value: picked, options: methods.map((one) => METHODS[one]) };
  const send = { kind: "submit", label: METHODS[picked].submit, action: "merge", labelFrom: "method", variant: "primary", icon: "sMerge", fields: { method: "method" } };
  const checks = options.checks ?? [];
  return [
    head,
    ...(checks.length > 0 ? [{ kind: "facts", card: true, rows: checks.map((row) => ({ ...fact(row), state: "passed" })) }] : []),
    { kind: "group", nodes: [choice, send] },
  ];
}
