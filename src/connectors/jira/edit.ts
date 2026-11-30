import type { Replaced } from "sdk/connectors/contracts.ts";
import { isObject, missing, optionalText, text, textAt, timestampOf } from "sdk/connectors/index.ts";
import { type Api, jqlKey, tool } from "./api.ts";
import { overwritten } from "./overwritten.ts";
import { CHANGELOG, moved, read, summary } from "./tracker.ts";

const DEFAULT_LINK = "Relates";

type Args = Record<string, any>;

function unchanged(api: Api, issue: string, expected: string) {
  const found = read(api, issue, ["updated"], CHANGELOG);
  const updated = textAt(found, "/fields/updated");
  return timestampOf(updated) === timestampOf(expected) ? found : moved(issue, expected, updated);
}

function replacedIn(before, after, fields: Args): Replaced | null {
  const texts = Object.entries(fields).filter(([, value]) => typeof value === "string");
  const lost = texts.map(([field, sent]) => overwritten(before, after, { field, holds: [(value) => value.trim() === sent.trim()] }));
  return lost.find((found) => found !== null) ?? null;
}

export function updateIssue(api: Api, args: Args) {
  const issue = jqlKey(text(args, "issue"));
  const fields: Args = isObject(args.fields) ? { ...args.fields } : {};
  const title = optionalText(args, "title");
  if (title !== undefined) fields.summary = title;
  if (typeof args.description === "string") fields.description = args.description;
  if (Object.keys(fields).length === 0) missing("fields");
  const expected = optionalText(args, "expected");
  const before = expected === undefined ? undefined : unchanged(api, issue, expected);
  const answer = tool(api, "editJiraIssue", { issueIdOrKey: issue, fields, contentFormat: "markdown" });
  const done = { ...summary(api, answer), ref: issue, changed: true };
  return before === undefined ? done : { ...done, replaced: replacedIn(before, read(api, issue, ["updated"], CHANGELOG), fields) };
}

function linked(links, other: string): boolean {
  const lower = other.toLowerCase();
  return (Array.isArray(links) ? links : []).some(
    (link) => textAt(link, "/inwardIssue/key").toLowerCase() === lower || textAt(link, "/outwardIssue/key").toLowerCase() === lower,
  );
}

export function linkIssues(api: Api, args: Args) {
  const issue = jqlKey(text(args, "issue"));
  const to = jqlKey(text(args, "to"));
  const current = read(api, issue, ["issuelinks"]);
  if (linked(current?.fields?.issuelinks, to)) return { issue, to, already: true };
  const kind = optionalText(args, "kind") ?? DEFAULT_LINK;
  tool(api, "createIssueLink", { inwardIssue: to, outwardIssue: issue, type: kind });
  return { issue, to, already: false };
}
