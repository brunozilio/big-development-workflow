import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";

import { FakeServer, type Reply, Workspace, project as made, removeProjects, shipped, uriOf } from "./tool.ts";

afterAll(removeProjects);

const FILES = {
  "src/main.rs": `mod tools;\nfn main() {\n    tools::run("é", go);\n}\n`,
  "src/tools.rs": "/// Runs.\npub fn run(a: &str, b: u8) {}\n",
};

const project = (server: FakeServer) => made(server, FILES);

const range = (line: number, character: number) => ({ start: { line, character }, end: { line, character: character + 3 } });

const problem = (severity: number, line: number, message: string) => ({ severity, message, range: range(line, 4) });

const at = (workspace: Workspace, path: string) => uriOf(join(workspace.cwd, path));

const ok = (answer: unknown): Reply => ({ answer });

test("the tool is offered only where language servers run and asks before it installs", async () => {
  const lsp = await shipped("LSP");
  const server = new FakeServer();
  const workspace = await project(server);
  expect(lsp.offered(workspace)).toBe(true);
  expect(lsp.offered(new Workspace("/w", null, []))).toBe(false);
  expect(lsp.summary({ operation: "hover", file_path: "src/main.rs" })).toBe("hover src/main.rs");
  expect(lsp.effects({ operation: "hover", file_path: "src/main.rs" }, workspace)).toEqual([{ read: "src/main.rs" }, { readTree: "." }]);
  expect(lsp.effects(null, workspace)).toEqual([]);
});

test("a definition is asked at the position read shows and answered as a place", async () => {
  const server = new FakeServer();
  const workspace = await project(server);
  server.answers = [ok({ uri: at(workspace, "src/tools.rs"), range: range(1, 7) })];
  const input = { operation: "goToDefinition", file_path: "src/main.rs", line: 3, character: 18 };
  const outcome = (await shipped("LSP")).run(input, workspace);
  expect(outcome.isError).toBe(false);
  expect(outcome.content).toBe("src/tools.rs:2:8: pub fn run(a: &str, b: u8) {}");
  const [method, params] = server.asked[0];
  expect(method).toBe("textDocument/definition");
  expect(params.position).toEqual({ line: 2, character: 17 });
  expect(server.synced[0][1]).toBe("rust");
  expect(server.synced[0][2]).toContain("tools::run");
});

test("calls are asked in two steps", async () => {
  const item = { name: "run", kind: 12, uri: "file:///x.rs", range: range(1, 0), selectionRange: range(1, 7) };
  const server = new FakeServer([ok([item]), ok([])]);
  const workspace = await project(server);
  const input = { operation: "incomingCalls", file_path: "src/tools.rs", line: 2, character: 8 };
  expect((await shipped("LSP")).run(input, workspace).content).toBe("No callers found.");
  expect(server.asked.map(([method]) => method)).toEqual(["textDocument/prepareCallHierarchy", "callHierarchy/incomingCalls"]);
});

test("impact names what the lines declare and every other file that uses it", async () => {
  const lsp = await shipped("LSP");
  const server = new FakeServer();
  const workspace = await project(server);
  const outline = [{ name: "run", kind: 12, range: range(1, 0), selectionRange: range(1, 7) }];
  const uses = [
    { uri: at(workspace, "src/main.rs"), range: range(2, 11) },
    { uri: at(workspace, "src/tools.rs"), range: range(1, 7) },
  ];
  server.answers = [ok(outline), ok(uses)];
  const outcome = lsp.run({ operation: "impact", file_path: "src/tools.rs", line: 2 }, workspace);
  expect(outcome.isError).toBe(false);
  expect(outcome.content).toBe("function run (line 2): 1 use in 1 file\n  src/main.rs: 3");
  expect(server.asked[1][0]).toBe("textDocument/references");
  expect(server.asked[1][1].position).toEqual({ line: 1, character: 7 });
  server.answers = [ok(outline)];
  expect(lsp.run({ operation: "impact", file_path: "src/tools.rs", line: 1 }, workspace).content).toBe(
    "No function, method or type is declared on line 1 of src/tools.rs.",
  );
  expect(lsp.run({ operation: "impact", file_path: "src/tools.rs", line: 2, end_line: 1 }, workspace).isError).toBe(true);
});

test("a file's diagnostics are asked after syncing it and said compactly", async () => {
  const lsp = await shipped("LSP");
  const server = new FakeServer();
  const workspace = await project(server);
  server.diagnostics = [problem(2, 0, "unused"), problem(1, 2, "no `go`")];
  const asked = { operation: "diagnostics", file_path: "src/main.rs" };
  const outcome = lsp.run(asked, workspace);
  expect(outcome.isError).toBe(false);
  expect(outcome.content).toBe("1 error and 1 warning in 1 file\nsrc/main.rs:3:5 error: no `go`\nsrc/main.rs:1:5 warning: unused");
  expect(server.synced[0][2]).toContain("tools::run");
  expect(server.asked).toEqual([]);
  server.diagnostics = [];
  expect(lsp.run(asked, workspace).content).toBe("No errors or warnings in src/main.rs.");
  server.diagnostics = null;
  const silent = lsp.run(asked, workspace);
  expect(silent.isError).toBe(false);
  expect(silent.content).toContain("may still be checking");
});

test("the workspace's diagnostics are every file the server reported on", async () => {
  const lsp = await shipped("LSP");
  const server = new FakeServer();
  const workspace = await project(server);
  server.published = [
    [at(workspace, "src/tools.rs"), [problem(2, 1, "unused `b`")]],
    [at(workspace, "src/main.rs"), [problem(1, 2, "no `go`")]],
    ["file:///elsewhere/lib.rs", [problem(4, 0, "a hint")]],
  ];
  const asked = { operation: "workspaceDiagnostics", file_path: "src/main.rs" };
  expect(lsp.run(asked, workspace).content).toBe(
    "1 error and 1 warning in 2 files\nsrc/main.rs:3:5 error: no `go`\nsrc/tools.rs:2:5 warning: unused `b`",
  );
  server.published = [];
  expect(lsp.run(asked, workspace).content.startsWith("The language server reports no errors or warnings")).toBe(true);
});

test("asking for diagnostics installs a missing server", async () => {
  const lsp = await shipped("LSP");
  const server = new FakeServer();
  const workspace = await project(server);
  server.missing = "install rust-analyzer";
  server.diagnostics = [];
  const asked = { operation: "diagnostics", file_path: "src/main.rs" };
  const [install] = lsp.effects(asked, workspace).filter((effect) => "install" in effect);
  expect(install.install.plugin).toBe("language-servers");
  expect(install.install.name).toBe("rust-analyzer");
  expect(install.install.what).toStartWith("install the rust-analyzer language server: download https://github.com/rust-lang/rust-analyzer/releases/download/");
  expect(install.install.unless).toEqual({ commands: ["rust-analyzer"], files: ["rust-analyzer/rust-analyzer"] });
  const installed = lsp.run(asked, workspace);
  expect(installed.content.startsWith("Installed the ")).toBe(true);
  expect(installed.content.endsWith("No errors or warnings in src/main.rs.")).toBe(true);
  expect(server.installs).toBe(1);
});

test("what cannot be asked is an error that says why", async () => {
  const lsp = await shipped("LSP");
  const server = new FakeServer([{ busy: "fake: content modified" }]);
  const workspace = await project(server);
  const busy = lsp.run({ operation: "hover", file_path: "src/main.rs", line: 1, character: 1 }, workspace);
  expect(busy.isError).toBe(true);
  expect(busy.content).toContain("still indexing");
  expect(busy.content).toContain("Do not repeat this identical call right away");
  const missing = lsp.run({ operation: "documentSymbol", file_path: "src/gone.rs" }, workspace);
  expect(missing.isError).toBe(true);
  expect(missing.content).toContain("src/gone.rs");
  expect(lsp.run({ operation: "documentSymbol", file_path: "README" }, workspace).isError).toBe(true);
  const bad = lsp.run({ operation: "rename", file_path: "src/main.rs" }, workspace);
  expect(bad.isError).toBe(true);
  expect(bad.content).toContain("goToDefinition");
  expect(lsp.run({ operation: "documentSymbol", file_path: "src/main.rs" }, new Workspace("/w", null, [])).isError).toBe(true);
});
