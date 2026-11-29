export const capabilities = ["exec"];

export const MOST_FILES = 12;
export const SYMBOLS_PER_FILE = 4;
const MOST_WORDS = 8;
const SHORTEST = 4;
const KINDS = ["fn", "function", "class", "struct", "enum", "trait", "interface", "type", "def", "func", "impl", "mod"];

const COMMON = new Set([
  "about", "after", "again", "also", "because", "before", "being", "could", "does", "doing", "done", "each", "from",
  "have", "here", "into", "just", "like", "make", "more", "much", "only", "other", "over", "should", "some", "such",
  "than", "that", "their", "them", "then", "there", "these", "they", "this", "those", "through", "very", "want",
  "what", "when", "where", "which", "while", "with", "would", "your", "please", "speed", "things", "drop", "drops",
  "why", "fix", "find", "show", "tell", "check", "file", "files", "code", "work", "works", "working",
]);

export type Hit = { path: string; line: number; kind: string; name: string };
export type Pointed = { path: string; score: number; symbols: Hit[] };
type Ran = { code: number | null; stdout: string; stderr: string };
type Ctx = { exec(command: string, options?: { timeout?: number }): Ran };

export function words(prompt: string): string[] {
  const found: string[] = [];
  for (const word of prompt.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
    const lower = word.toLowerCase();
    if (word.length < SHORTEST || COMMON.has(lower) || found.includes(lower)) continue;
    found.push(lower);
    if (found.length === MOST_WORDS) break;
  }
  return found;
}

export function command(listed: string[]): string {
  const names = listed.map((word) => word.replace(/[^a-z0-9_]/g, "")).filter((word) => word !== "");
  const pattern = `(^|[^A-Za-z0-9_])(${KINDS.join("|")})[[:space:]]+[A-Za-z0-9_]*(${names.join("|")})[A-Za-z0-9_]*`;
  return `git grep -n -I -i -E '${pattern}' -- . ':!*.lock' ':!*.min.js'`;
}

const DEFINED = new RegExp(`\\b(${KINDS.join("|")})\\s+([A-Za-z_][A-Za-z0-9_]*)`, "g");

export function parsed(stdout: string, listed: string[]): Hit[] {
  const hits: Hit[] = [];
  for (const row of stdout.split("\n")) {
    const at = /^(.+?):(\d+):(.*)$/.exec(row);
    if (!at) continue;
    for (const [, kind, name] of at[3].matchAll(DEFINED)) {
      if (listed.some((word) => name.toLowerCase().includes(word))) {
        hits.push({ path: at[1], line: Number(at[2]), kind, name });
      }
    }
  }
  return hits;
}

function scored(hit: Hit, listed: string[]): number {
  const name = hit.name.toLowerCase();
  return listed.reduce((sum, word) => sum + (name === word ? 3 : name.includes(word) ? 1 : 0), 0);
}

export function ranked(hits: Hit[], listed: string[]): Pointed[] {
  const files = new Map<string, Pointed>();
  for (const hit of hits) {
    const file = files.get(hit.path) ?? { path: hit.path, score: 0, symbols: [] };
    file.score += scored(hit, listed);
    file.symbols.push(hit);
    files.set(hit.path, file);
  }
  const best = (a: Hit, b: Hit) => scored(b, listed) - scored(a, listed) || a.line - b.line;
  return [...files.values()]
    .map((file) => ({ ...file, symbols: file.symbols.sort(best).slice(0, SYMBOLS_PER_FILE) }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, MOST_FILES);
}

export function render(files: Pointed[]): string {
  if (files.length === 0) return "";
  const lines = files.map((file) => {
    const symbols = file.symbols.map((hit) => `${hit.kind} ${hit.name} (L${hit.line})`).join(", ");
    return `- ${file.path}: ${symbols}`;
  });
  return `<code-map>\nFiles and symbols that match this prompt (open them rather than searching):\n${lines.join("\n")}\n</code-map>`;
}

export default function pointers(input: { project: string; prompt: string }, ctx: Ctx): string {
  const listed = words(input?.prompt ?? "");
  if (listed.length === 0) return "";
  const ran = ctx.exec(command(listed), { timeout: 4 });
  if (ran.code !== 0) return "";
  return render(ranked(parsed(ran.stdout, listed), listed));
}
