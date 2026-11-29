import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import pointers, { MOST_FILES, command, parsed, ranked, render, words } from "../context/pointers/symbols.ts";

const made: string[] = [];
afterAll(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function project(files: Record<string, string>, git = true): string {
  const dir = mkdtempSync(join(tmpdir(), "pointers-"));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  if (git) {
    Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
    Bun.spawnSync(["git", "add", "-A"], { cwd: dir });
  }
  return dir;
}

const shell = (cwd: string) => ({
  exec(line: string) {
    const ran = Bun.spawnSync(["sh", "-c", line], { cwd, stdout: "pipe", stderr: "pipe" });
    return { code: ran.exitCode, stdout: ran.stdout.toString(), stderr: ran.stderr.toString() };
  },
});

test("a prompt naming a function points at the file that defines it", () => {
  const dir = project({ "src/retry.rs": "pub fn merge_near_duplicates() {}\nfn caller() { merge_near_duplicates(); }\n" });
  const shown = pointers({ project: dir, prompt: "why does merge_near_duplicates drop things?" }, shell(dir));
  expect(shown).toContain("<code-map>");
  expect(shown).toContain("- src/retry.rs: fn merge_near_duplicates (L1)");
  expect(shown).not.toContain("caller");
});

test("a folder outside git or a prompt that matches nothing gets no pointers", () => {
  const plain = project({ "a.rs": "fn merge_near_duplicates() {}\n" }, false);
  const dir = project({ "lib.ts": "export function compactHistory() {}\n" });
  expect(pointers({ project: plain, prompt: "merge_near_duplicates" }, shell(plain))).toBe("");
  expect(pointers({ project: dir, prompt: "hello there" }, shell(dir))).toBe("");
  expect(pointers({ project: dir, prompt: "" }, shell(dir))).toBe("");
});

test("words keep identifiers and leave out common words", () => {
  expect(words("Why does compactHistory drop the merge_near_duplicates, compactHistory again?")).toEqual([
    "compacthistory",
    "merge_near_duplicates",
  ]);
  expect(command(["a'b;rm"])).not.toContain("'b");
});

test("files are ranked by how well their symbols match and capped", () => {
  const listed = ["retry"];
  const rows = Array.from({ length: MOST_FILES + 3 }, (_, at) => `src/f${at}.rs:${at + 1}:fn with_retry_${at}() {}`);
  rows.push("src/exact.rs:7:pub fn retry() {}", "src/exact.rs:9:struct RetryPolicy;");
  const files = ranked(parsed(rows.join("\n"), listed), listed);
  expect(files).toHaveLength(MOST_FILES);
  expect(files[0].path).toBe("src/exact.rs");
  expect(render(files.slice(0, 1))).toContain("- src/exact.rs: fn retry (L7), struct RetryPolicy (L9)");
  expect(render([])).toBe("");
});
