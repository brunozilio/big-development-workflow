import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the shell tool is told how GitHub is reached and that a mention notifies", () => {
  const note = read("tool-notes/Bash.md");
  expect(note).toContain("Use the `gh` CLI for GitHub");
  expect(note).toContain("GitHub notifies the owner of any `@name`");
});

test("the action reviewer is told how its rules read on GitHub, clearing no hard block", () => {
  const note = read("prompt-notes/auto-mode.md");
  expect(note).toContain("Nothing here clears a HARD BLOCK");
  for (const command of ["gh pr comment", "gh pr edit", "gh pr ready", "gh pr merge --auto"]) expect(note).toContain(command);
});

test("the action reviewer keeps what GitHub calls each write the PR-work clause leaves out", () => {
  const note = read("prompt-notes/auto-mode.md");
  for (const text of ["issues/comments/{id}", "--edit-last", "gh pr review --approve", "pulls/{n}/reviews", "gh pr edit --base", "--body-file", "Closes #N"]) expect(note).toContain(text);
});

test("Watch is told how a Jira issue says its status", () => {
  expect(read("tool-notes/Watch.md")).toContain("fields.statusCategory.key");
});
