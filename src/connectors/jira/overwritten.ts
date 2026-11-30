import type { Replaced } from "sdk/connectors/contracts.ts";
import { isObject, textAt, timestampOf } from "sdk/connectors/index.ts";

export type Written = { field: string; holds: ((value: string) => boolean)[]; start?: string };

type Change = { from: string; to: string; author: string; at: string };

const histories = (issue): any[] => (Array.isArray(issue?.changelog?.histories) ? issue.changelog.histories : []);

const idOf = (history): string => String(history?.id ?? "");

function since(before, after): any[] {
  const known = new Set(histories(before).map(idOf));
  const at = (history) => timestampOf(textAt(history, "/created")) ?? 0;
  return histories(after)
    .filter((history) => !known.has(idOf(history)))
    .sort((left, right) => at(left) - at(right) || Number(idOf(left)) - Number(idOf(right)));
}

const owned = (item, name: string): string => (Object.prototype.hasOwnProperty.call(item, name) ? String(item[name] ?? "") : "");

function changes(fresh: any[], field: string): Change[] {
  const same = (item) => isObject(item) && [item.field, item.fieldId].some((name) => String(name ?? "").toLowerCase() === field.toLowerCase());
  return fresh.flatMap((history) =>
    (Array.isArray(history?.items) ? history.items : [])
      .filter(same)
      .map((item) => ({ from: owned(item, "fromString"), to: owned(item, "toString"), author: textAt(history, "/author/displayName"), at: textAt(history, "/created") })),
  );
}

export function overwritten(before, after, written: Written): Replaced | null {
  let at = 0;
  let other: Change | null = null;
  let lost: Change | null = null;
  for (const change of changes(since(before, after), written.field)) {
    if (at < written.holds.length && written.holds[at](change.to)) {
      at += 1;
      lost = other ?? lost;
      other = null;
    } else {
      other = change;
    }
  }
  if (lost === null || lost.to === written.start) return null;
  return { field: written.field, ...lost };
}
