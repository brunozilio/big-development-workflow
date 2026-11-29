import { expect, test } from "bun:test";

import * as vscode from "../openers/vscode.ts";

test("a file opens at its escaped path and position", () => {
  const opened = vscode.file({ path: "/Users/me/Application Support/a b.rs", line: 91, column: 0 });
  expect(opened).toEqual({ url: "vscode://file/Users/me/Application%20Support/a%20b.rs:91:1" });
  expect(vscode.escaped("/w/ação.rs")).toBe("/w/a%C3%A7%C3%A3o.rs");
});

test("one folder opens by itself", () => {
  const opened = vscode.folders({ folders: [{ name: "api", path: "/w/api" }], workspace: "/d/item" });
  expect(opened).toEqual({ url: "vscode://file/w/api" });
});

test("several folders open as a named workspace written beside the item", () => {
  const both = [
    { name: "api", path: "/w/api" },
    { name: "web", path: "/w/web" },
  ];
  const opened = vscode.folders({ folders: both, workspace: "/d/spaces/item" }) as { url: string; write: { path: string; text: string } };
  expect(opened.url).toBe("vscode://file/d/spaces/item.code-workspace");
  expect(opened.write.path).toBe("/d/spaces/item.code-workspace");
  expect(JSON.parse(opened.write.text)).toEqual({ folders: both, settings: {} });
});

test("the opener has a name to show", () => {
  expect(vscode.name).toBe("VS Code");
});
