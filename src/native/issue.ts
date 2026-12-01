import type { IssueData } from "../ui/development/types.ts";
import { commentNode, contact, linked, type Node } from "./parts.ts";
import { said } from "./words.ts";

const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

function attachments(issue: IssueData): Node[] {
  if (issue.attachments.length === 0) return [];
  const rows = issue.attachments.map((one, at) => ({ id: `${at}`, icon: IMAGE.test(one.name) ? "image" : "file", title: one.name, note: one.size, url: one.url }));
  return [{ kind: "section", title: said("blocks.issueAttachments"), nodes: [{ kind: "rows", rows }] }];
}

function subtasks(issue: IssueData): Node[] {
  if (issue.subtasks.length === 0) return [];
  const done = issue.subtasks.filter((one) => one.done).length;
  const rows = issue.subtasks.map((one) => ({
    id: one.key,
    state: one.done ? "passed" : "queued",
    struck: one.done,
    title: one.title,
    badges: [{ text: one.key }, ...(one.type ? [{ text: one.type }] : [])],
  }));
  return [{ kind: "section", title: said("blocks.issueSubtasks"), progress: { value: done, total: issue.subtasks.length }, nodes: [{ kind: "rows", rows }] }];
}

function box(key: string): Node[] {
  return [
    { kind: "field", name: "comment", label: said("blocks.issueCommentPlaceholder"), lines: 3, free: true },
    {
      kind: "submit",
      label: said("blocks.comment"),
      action: "tracker.comment",
      call: { action: "tracker.comment", args: { issue: key } },
      fields: { body: "comment" },
      needs: [{ any: ["comment"] }],
      variant: "primary",
    },
  ];
}

function line(issue: IssueData): unknown[] {
  const parts: unknown[] = [];
  if (issue.parent) parts.push({ text: `↑ ${issue.parent}`, faint: true });
  if (issue.status) parts.push({ text: issue.status });
  if (issue.status && issue.assignee) parts.push({ text: "·", faint: true });
  if (issue.assignee) parts.push({ person: contact(issue.assignee) });
  return parts;
}

export function issueNodes(issue: IssueData, name: string, comment = true): Node[] {
  return [
    { kind: "title", text: issue.title, after: issue.key, ...(issue.type ? { badge: { text: issue.type } } : {}), line: line(issue), ...linked(issue.url, name) },
    issue.description ? { kind: "markdown", text: issue.description } : { kind: "markdown", text: said("blocks.issueNoDescription"), muted: true },
    ...attachments(issue),
    ...subtasks(issue),
    { kind: "section", title: said("blocks.issueComments"), nodes: [...issue.comments.map(commentNode), ...(comment ? box(issue.key) : [])] },
  ];
}
