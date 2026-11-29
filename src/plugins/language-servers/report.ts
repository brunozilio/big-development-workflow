import { lines, pathOf, relative } from "./paths.ts";

export const MAX_PROBLEMS = 20;
export const MOST_SYMBOLS = 3;
const MOST_FILES = 8;
const MOST_PLACES_PER_FILE = 3;
const SYMBOL_KINDS = [5, 6, 9, 10, 11, 12, 14, 22, 23];

type Problem = [number, number, number, string];

function whole(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function field(value: unknown, key: string): any {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as any)[key] : undefined;
}

function order(a: unknown[], b: unknown[]): number {
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] < b[index]) return -1;
    if (a[index] > b[index]) return 1;
  }
  return 0;
}

export function installing(server: string): string {
  return `<diagnostics>\n${server} is still installing, so this file was not checked; later edits will be.\n</diagnostics>`;
}

export function problems(diagnostics: unknown[]): Problem[] {
  const found: Problem[] = [];
  for (const item of Array.isArray(diagnostics) ? diagnostics : []) {
    const severity = whole(field(item, "severity")) ?? 1;
    const start = field(field(item, "range"), "start");
    const message = field(item, "message");
    const line = whole(field(start, "line"));
    const character = whole(field(start, "character"));
    if (typeof message !== "string" || line === null || character === null || severity > 2) continue;
    found.push([severity, line, character, message.split(/\s+/).filter((word) => word !== "").join(" ")]);
  }
  return found.sort(order);
}

export function report(file: string, diagnostics: unknown[]): string | null {
  const found = problems(diagnostics);
  if (found.length === 0) return null;
  const shown = found.slice(0, MAX_PROBLEMS).map(([severity, line, character, message]) =>
    `${file}:${line + 1}:${character + 1} ${severity === 1 ? "error" : "warning"}: ${message}`);
  if (found.length > MAX_PROBLEMS) shown.push(`… and ${found.length - MAX_PROBLEMS} more`);
  return `<diagnostics>\n${shown.join("\n")}\n</diagnostics>`;
}

export type Changed = { name: string; line: number; character: number };

export function changedLines(before: string, after: string): [number, number] | null {
  const old = lines(before);
  const now = lines(after);
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) start += 1;
  if (start === old.length && start === now.length) return null;
  const room = Math.min(old.length, now.length) - start;
  let end = 0;
  while (end < room && old[old.length - 1 - end] === now[now.length - 1 - end]) end += 1;
  return [start, Math.max(now.length - end, start + 1) - 1];
}

function collect(item: unknown, edited: [number, number], found: Changed[]) {
  const range = field(item, "range") ?? field(field(item, "location"), "range");
  const start = whole(field(field(range, "start"), "line"));
  const end = whole(field(field(range, "end"), "line"));
  if (start === null || end === null || end < edited[0] || start > edited[1]) return;
  const before = found.length;
  const children = field(item, "children");
  for (const child of Array.isArray(children) ? children : []) collect(child, edited, found);
  const kind = whole(field(item, "kind")) ?? 0;
  if (found.length !== before || !SYMBOL_KINDS.includes(kind)) return;
  const at = field(field(item, "selectionRange") ?? range, "start");
  const name = field(item, "name");
  const line = whole(field(at, "line"));
  const character = whole(field(at, "character"));
  if (typeof name !== "string" || line === null || character === null) return;
  if (!found.some((known) => known.name === name)) found.push({ name, line, character });
}

export function changedSymbols(answer: unknown, edited: [number, number]): Changed[] {
  const found: Changed[] = [];
  for (const item of Array.isArray(answer) ? answer : []) collect(item, edited, found);
  return found.slice(0, MOST_SYMBOLS);
}

export const symbolsRequest = (uri: string) => ({ method: "textDocument/documentSymbol", params: { textDocument: { uri } } });

export const referencesRequest = (uri: string, symbol: Changed) => ({
  method: "textDocument/references",
  params: {
    textDocument: { uri },
    position: { line: symbol.line, character: symbol.character },
    context: { includeDeclaration: false },
  },
});

function placesOf(file: string, answer: unknown, shown: (path: string) => string): Map<string, number[]> {
  const byFile = new Map<string, number[]>();
  for (const place of Array.isArray(answer) ? answer : []) {
    const path = pathOf(field(place, "uri"));
    const at = whole(field(field(field(place, "range"), "start"), "line"));
    if (path === null || at === null || path === file) continue;
    const key = shown(path);
    byFile.set(key, [...(byFile.get(key) ?? []), at + 1]);
  }
  return byFile;
}

export function callers(file: string, cwd: string, answers: [Changed, unknown][]): string | null {
  const shown = (path: string) => relative(path, cwd);
  const found: string[] = [];
  for (const [symbol, answer] of answers) {
    const byFile = placesOf(file, answer, shown);
    if (byFile.size === 0) continue;
    const files = [...byFile.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const total = files.reduce((sum, [, at]) => sum + at.length, 0);
    const places = files.slice(0, MOST_FILES).map(([path, at]) => `${path}:${at.slice(0, MOST_PLACES_PER_FILE).join(",")}`);
    if (files.length > MOST_FILES) places.push(`and ${files.length - MOST_FILES} more files`);
    found.push(`- ${symbol.name} (${total} ${total === 1 ? "place" : "places"}): ${places.join(", ")}`);
  }
  if (found.length === 0) return null;
  return `<callers>Other files use what this edit changed in ${shown(file)}; check they still fit before you finish:\n${found.join("\n")}\n</callers>`;
}
