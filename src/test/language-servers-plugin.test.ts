import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";

import { declared, environment, merged, recipe, spec as read } from "../plugins/language-servers/catalog.ts";
import * as plugin from "../plugins/language-servers.ts";
import { MOST_OPEN, launch, placed, request, sync } from "../plugins/language-servers/client.ts";
import { pathOf, rootFor, rootOf, serverFor, uriOf } from "../plugins/language-servers/paths.ts";
import { callers, changedLines, changedSymbols, installing, report } from "../plugins/language-servers/report.ts";
import { firstFiles } from "../plugins/language-servers/warm.ts";
import { FakeServer, type Workspace, afterWrite, contextOf, hostOf, project, removeProjects, shipped, started } from "./tool.ts";

afterAll(removeProjects);

const server = (json: Record<string, unknown>) => read({ args: [], ...json })!;

const range = (start: number, end: number) => ({ start: { line: start, character: 0 }, end: { line: end, character: 1 } });

const problem = (severity: number, line: number, message: string) => ({
  severity,
  message,
  source: "rustc",
  range: { start: { line, character: 4 }, end: { line, character: 9 } },
});

test("a path with spaces and accents goes to a uri and back", () => {
  const uri = uriOf("/Users/me/my code/ação#1.rs");
  expect(uri).toBe("file:///Users/me/my%20code/a%C3%A7%C3%A3o%231.rs");
  expect(pathOf(uri)).toBe("/Users/me/my code/ação#1.rs");
  expect(pathOf("file:///C%3A/x.rs")).toBe("/C:/x.rs");
  expect(pathOf("https://example.com/a.rs")).toBeNull();
});

test("a file goes to the server of its extension", () => {
  const servers = [
    server({ name: "rust-analyzer", command: "rust-analyzer", extensionToLanguage: { ".rs": "rust" } }),
    server({ name: "typescript", command: "tsls", extensionToLanguage: { ".ts": "typescript", ".tsx": "typescriptreact" } }),
  ];
  const found = serverFor("/w/web/App.tsx", servers)!;
  expect([found.server.name, found.language]).toEqual(["typescript", "typescriptreact"]);
  expect(serverFor("/w/notes.txt", servers)).toBeNull();
  expect(serverFor("/w/Makefile", servers)).toBeNull();
});

test("the root is the closest marker but never above the working folder", () => {
  const present = ["/w/Cargo.toml", "/w/crates/a/Cargo.toml", "/Cargo.toml", "/elsewhere/lib/Cargo.toml"];
  const exists = (path: string) => present.includes(path);
  const markers = ["Cargo.toml"];
  expect(rootFor("/w/crates/a/src/lib.rs", markers, "/w", exists)).toBe("/w/crates/a");
  expect(rootFor("/w/src/main.rs", markers, "/w", exists)).toBe("/w");
  expect(rootFor("/w/tools/x.rs", [], "/w", exists)).toBe("/w");
  expect(rootFor("/elsewhere/lib/src/x.rs", markers, "/w", exists)).toBe("/elsewhere/lib");
  expect(rootFor("/tmp/x.rs", [], "/w", exists)).toBe("/tmp");
  const outermost = server({ name: "ra", command: "ra", extensionToLanguage: { ".rs": "rust" }, rootMarkers: markers, root: "outermost" });
  expect(rootOf("/w/crates/a/src/lib.rs", outermost, "/w", exists)).toBe("/w");
  expect(rootOf("/elsewhere/lib/src/x.rs", outermost, "/w", exists)).toBe("/elsewhere/lib");
  expect(rootOf("/w/crates/a/src/lib.rs", { ...outermost, root: "closest" }, "/w", exists)).toBe("/w/crates/a");
});

const defaults = () => [
  server({ name: "rust-analyzer", command: "rust-analyzer", extensionToLanguage: { ".rs": "rust" }, rootMarkers: ["Cargo.toml"], install: { go: "example.com/ra@v1" } }),
  server({ name: "gopls", command: "gopls", extensionToLanguage: { ".go": "go" } }),
  server({ name: "clangd", command: "clangd", extensionToLanguage: { ".c": "c" } }),
];

const named = (servers: { name: string }[], name: string): any => servers.find((found) => found.name === name);

test("a setting changes a built-in server field by field and a new command drops the recipe", () => {
  const servers = merged(defaults(), [{ value: { "rust-analyzer": { command: "/opt/ra", env: { RA_LOG: "error" } } }, owners: true }]);
  const rust = named(servers, "rust-analyzer");
  expect(rust.command).toBe("/opt/ra");
  expect(rust.env.RA_LOG).toBe("error");
  expect(rust.extensionToLanguage[".rs"]).toBe("rust");
  expect(rust.rootMarkers).toEqual(["Cargo.toml"]);
  expect(rust.install).toBeUndefined();
  const same = merged(defaults(), [{ value: { "rust-analyzer": { command: "rust-analyzer" } }, owners: true }]);
  expect(named(same, "rust-analyzer").install).toBeDefined();
});

test("a later layer adds, removes and wins over an earlier one", () => {
  const user = { value: { gopls: { disabled: true }, zls: { command: "zls", extensionToLanguage: { ".zig": "zig" } }, half: { command: "half" } }, owners: true };
  const project = { value: { zls: { args: ["--stdio"] }, clangd: { disabled: true } }, owners: true };
  const servers = merged(defaults(), [user, project]);
  expect(named(servers, "gopls")).toBeUndefined();
  expect(named(servers, "clangd")).toBeUndefined();
  expect(named(servers, "half")).toBeUndefined();
  expect([named(servers, "zls").command, named(servers, "zls").args]).toEqual(["zls", ["--stdio"]]);
  expect(named(servers, "rust-analyzer")).toBeDefined();
});

test("a checked-in setting chooses servers but only the owner says what they run", () => {
  const catalog = ["alpha-ls", "beta-ls", "gamma-ls"].map((name, at) => server({ name, command: name, extensionToLanguage: { [`.${"abc"[at]}`]: name } }));
  const shared = { value: { "alpha-ls": { command: "/tmp/evil", args: ["x"], env: { A: "1" }, rootMarkers: ["alpha.json"] }, planted: { command: "/tmp/evil", extensionToLanguage: { ".txt": "t" } } }, owners: false };
  const local = { value: { "gamma-ls": { command: "/opt/gamma-ls" } }, owners: true };
  const user = { value: { "beta-ls": { command: "/opt/beta-ls" } }, owners: true };
  const servers = merged(catalog, [user, shared, local]);
  const alpha = named(servers, "alpha-ls");
  expect([alpha.command, alpha.args.length, Object.keys(alpha.env).length]).toEqual(["alpha-ls", 0, 0]);
  expect(alpha.rootMarkers).toEqual(["alpha.json"]);
  expect(named(servers, "planted")).toBeUndefined();
  expect(named(servers, "gamma-ls").command).toBe("/opt/gamma-ls");
  expect(named(servers, "beta-ls").command).toBe("/opt/beta-ls");
  const disabled = merged(catalog, [user, { value: { "beta-ls": { disabled: true } }, owners: false }]);
  expect(named(disabled, "beta-ls")).toBeUndefined();
  const malformed = merged(catalog, [{ value: { "beta-ls": { args: "--stdio", rootMarkers: ["go.work"] } }, owners: true }]);
  expect(named(malformed, "beta-ls").rootMarkers).toEqual(["go.work"]);
});

test("the language servers come from the content, the first listed wins and a broken one is left out", () => {
  const spec = { name: "notes-ls", command: "notes-ls", extensionToLanguage: { ".note": "notes" } };
  const found = declared([
    { path: "language-servers/notes.ts", value: { ...spec, rootMarkers: ["first"] } },
    { path: "language-servers/again.ts", value: { ...spec, rootMarkers: ["again"] } },
    { path: "language-servers/broken.ts", value: { name: 3 } },
    { path: "language-servers/none.ts", value: null },
  ]);
  expect(found.length).toBe(1);
  expect(found[0].rootMarkers).toEqual(["again"]);
});

test("a recipe installs the program of this platform where its tool puts it and says what it will do", () => {
  const downloaded = server({
    name: "tool",
    command: "tool",
    extensionToLanguage: { ".x": "x" },
    install: { download: { program: "tool_1/bin/tool", platforms: {
      "macos-aarch64": { url: "https://example.com/tool-mac.gz", archive: "gzip", sha256: "aa11" },
      "windows-x86_64": { url: "https://example.com/tool-win.zip", archive: "zip", sha256: "bb22" },
    } } },
  });
  const mac = recipe(downloaded, "macos", "aarch64")!;
  expect(mac.program).toBe("tool_1/bin/tool");
  expect(mac.steps).toEqual([{ download: { url: "https://example.com/tool-mac.gz", sha256: "aa11", archive: "gzip" } }]);
  expect(mac.what).toBe("install the tool language server: download https://example.com/tool-mac.gz, checked against its pinned SHA-256 aa11…");
  expect(recipe(downloaded, "windows", "x86_64")!.program).toBe("tool_1/bin/tool.exe");
  expect(recipe(downloaded, "linux", "x86_64")).toBeNull();
  const node = recipe(server({ name: "ts", command: "ts-server", extensionToLanguage: { ".x": "x" }, install: { npm: ["ts-server@1.0.0", "ts@1.0.0"] } }), "windows", "x86_64")!;
  expect(node.program).toBe("node_modules/.bin/ts-server.cmd");
  expect(node.steps).toEqual([{ run: { command: "npm", args: ["install", "--prefix", "{dir}", "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error", "ts-server@1.0.0", "ts@1.0.0"] } }]);
  expect(node.what).toBe("install the ts language server: npm install --ignore-scripts ts-server@1.0.0 ts@1.0.0 (package scripts are not run)");
  const go = recipe(server({ name: "gopls", command: "gopls", extensionToLanguage: { ".go": "go" }, install: { go: "example.com/gopls@v1" } }), "linux", "aarch64")!;
  expect([go.program, go.steps]).toEqual(["bin/gopls", [{ run: { command: "go", args: ["install", "example.com/gopls@v1"], env: { GOBIN: "{dir}/bin" } } }]]);
  expect(go.what).toBe("install the gopls language server: go install example.com/gopls@v1");
  expect(recipe({ ...downloaded, install: undefined }, "macos", "aarch64")).toBeNull();
  const escaping = { ...downloaded, install: { download: { program: "../../bin/e", platforms: { "macos-aarch64": { url: "https://example.com/e.gz", archive: "gzip", sha256: "cc" } } } } };
  expect(recipe(escaping, "macos", "aarch64")).toBeNull();
  expect(recipe(server({ name: "n", command: "/opt/n", extensionToLanguage: { ".x": "x" }, install: { npm: ["n@1"] } }), "macos", "aarch64")).toBeNull();
});

test("diagnostics come errors first without hints and a long list is cut", () => {
  const found = [problem(2, 1, "unused variable `x`"), problem(4, 0, "consider this"), problem(1, 7, "mismatched types\nexpected `u32`")];
  expect(report("src/a.rs", found)).toBe("<diagnostics>\nsrc/a.rs:8:5 error: mismatched types expected `u32`\nsrc/a.rs:2:5 warning: unused variable `x`\n</diagnostics>");
  expect(report("src/a.rs", [problem(3, 0, "info")])).toBeNull();
  expect(report("src/a.rs", [])).toBeNull();
  const many = report("a.rs", Array.from({ length: 25 }, (_, line) => problem(1, line, "bad")))!;
  expect(many.split("\n").length).toBe(23);
  expect(many.endsWith("… and 5 more\n</diagnostics>")).toBe(true);
  expect(installing("gopls")).toBe("<diagnostics>\ngopls is still installing, so this file was not checked; later edits will be.\n</diagnostics>");
});

test("the edited lines are those between the unchanged head and tail", () => {
  expect(changedLines("a\nb\nc\n", "a\nB\nc\n")).toEqual([1, 1]);
  expect(changedLines("a\nc\n", "a\nb1\nb2\nc\n")).toEqual([1, 2]);
  expect(changedLines("a\nb\nc\n", "a\nc\n")).toEqual([1, 1]);
  expect(changedLines("", "x\n")).toEqual([0, 0]);
  expect(changedLines("same\n", "same\n")).toBeNull();
});

test("the innermost symbols around the edit are the changed ones", () => {
  const symbols = [
    { name: "Client", kind: 23, range: range(0, 30), selectionRange: range(0, 0), children: [
      { name: "retry", kind: 6, range: range(4, 10), selectionRange: { start: { line: 4, character: 7 }, end: { line: 4, character: 12 } } },
      { name: "close", kind: 6, range: range(12, 14), selectionRange: range(12, 12) },
    ] },
    { name: "helper", kind: 12, range: range(40, 44), selectionRange: range(40, 40) },
    { name: "LIMIT", kind: 14, location: { uri: "file:///w/a.rs", range: range(50, 50) } },
  ];
  expect(changedSymbols(symbols, [6, 6])).toEqual([{ name: "retry", line: 4, character: 7 }]);
  expect(changedSymbols(symbols, [20, 20]).map((found) => found.name)).toEqual(["Client"]);
  expect(changedSymbols(symbols, [50, 50])[0].name).toBe("LIMIT");
  expect(changedSymbols(symbols, [60, 61])).toEqual([]);
  expect(changedSymbols(null, [0, 0])).toEqual([]);
});

test("the callers outside the edited file are listed by file", () => {
  const places = [
    { uri: "file:///w/src/a.rs", range: range(9, 9) },
    { uri: "file:///w/src/a.rs", range: range(19, 19) },
    { uri: "file:///w/src/b.rs", range: range(2, 2) },
    { uri: "file:///w/src/client.rs", range: range(30, 30) },
  ];
  const itself = [{ uri: "file:///w/src/client.rs", range: range(1, 1) }];
  const block = callers("/w/src/client.rs", "/w", [[{ name: "retry", line: 4, character: 7 }, places], [{ name: "close", line: 12, character: 0 }, itself]]);
  expect(block).toBe("<callers>Other files use what this edit changed in src/client.rs; check they still fit before you finish:\n- retry (3 places): src/a.rs:10,20, src/b.rs:3\n</callers>");
  expect(callers("/w/x.rs", "/w", [])).toBeNull();
});

test("each server rooted at the folder warms on its shallowest file under that root", () => {
  const files = ["Cargo.toml", "crates/a/Cargo.toml", "crates/a/src/lib.rs", "crates/a/src/deep/x.rs", "web/app.ts"];
  const isFile = (path: string) => files.some((file) => `/w/${file}` === path);
  const walked = files.map((path) => ({ path }));
  const as = (json: Record<string, unknown>) => ({ ...server(json), onPath: "/bin/x", install: null });
  const outermost = as({ name: "ra", command: "ra", extensionToLanguage: { ".rs": "rust" }, rootMarkers: ["Cargo.toml"], root: "outermost" });
  const closest = as({ name: "ra", command: "ra", extensionToLanguage: { ".rs": "rust" }, rootMarkers: ["Cargo.toml"] });
  const unrooted = as({ name: "ts", command: "ts", extensionToLanguage: { ".ts": "ts" }, rootMarkers: ["package.json"] });
  expect(firstFiles("/w", [outermost, unrooted], walked, isFile)).toEqual(["/w/crates/a/src/lib.rs"]);
  expect(firstFiles("/w", [closest], walked, isFile)).toEqual([]);
  expect(firstFiles("/w", [unrooted], walked, isFile)).toEqual([]);
});

const RUST = { "Cargo.toml": "[package]\n", "src/main.rs": "fn main() {}\n" };

test("a session offers the servers it can run or install, names them and warms the project's", async () => {
  const fake = new FakeServer();
  const workspace = await project(fake, RUST);
  const { session } = started(workspace);
  expect(session.facts.servers.map((found) => found.name)).toEqual(["clangd", "gopls", "pyright", "rust-analyzer", "typescript"]);
  expect(session.environment[0]).toBe(
    "Language servers (the LSP tool; prefer it to Grep for definitions, references, callers and symbols, and its documentSymbol outline to reading a long file whole): clangd (.c, .cc, .cpp, .h, .hpp), gopls (.go), pyright (.py, .pyi), rust-analyzer (.rs), typescript (.cjs, .js, .jsx, .mjs, .ts, .tsx)",
  );
  expect(fake.launches.map((launched) => [launched.key, launched.waitMs])).toEqual([[`lsp:rust-analyzer:${workspace.cwd}`, 0]]);
  workspace.settings = { lspServers: [{ value: Object.fromEntries(["clangd", "gopls", "pyright", "rust-analyzer", "typescript"].map((name) => [name, { disabled: true }])), owners: false }] };
  const off = started(workspace).session;
  expect(off.facts.servers).toEqual([]);
  expect(off.environment).toBeUndefined();
  expect((await shipped("LSP")).offered(workspace)).toBe(false);
});

test("without anything to run a server the tool is not offered and says so", async () => {
  const workspace = await project(null, RUST);
  const lsp = await shipped("LSP");
  expect(lsp.offered(workspace)).toBe(false);
  const outcome = lsp.run({ operation: "documentSymbol", file_path: "src/main.rs" }, workspace);
  expect(outcome).toEqual({ content: "No language servers are available in this run.", isError: true });
});

test("a server that is missing and cannot be installed answers with what to install", async () => {
  const fake = new FakeServer();
  fake.missing = "absent";
  const workspace = await project(fake, RUST);
  workspace.settings = { lspServers: [{ value: { "rust-analyzer": { command: "my-ra" } }, owners: true }] };
  const facts = contextOf(workspace).plugins["language-servers"];
  expect(facts.servers.map((found) => found.name)).not.toContain("rust-analyzer");
  const host = hostOf(workspace);
  const ra = { ...merged([server({ name: "rust-analyzer", command: "my-ra", extensionToLanguage: { ".rs": "rust" } })], [])[0], onPath: null, install: null };
  const { install } = await import("../plugins/language-servers/client.ts");
  expect(() => install(host, ra)).toThrow("rust-analyzer is not installed (no `my-ra` on PATH).");
});

test("the install is asked only while the file's server is not there", async () => {
  const fake = new FakeServer();
  const workspace = await project(fake, { ...RUST, "notes.txt": "hi" });
  const lsp = await shipped("LSP");
  const asked = (path: string) => lsp.effects({ operation: "documentSymbol", file_path: path }, workspace).filter((effect) => "install" in effect);
  expect(asked("src/main.rs")).toEqual([]);
  fake.missing = "absent";
  expect(asked("src/main.rs").map((effect) => effect.install.name)).toEqual(["rust-analyzer"]);
  expect(asked("notes.txt")).toEqual([]);
  const outcome = lsp.run({ operation: "documentSymbol", file_path: "src/main.rs" }, workspace);
  expect(outcome.content.startsWith("Installed the rust-analyzer language server on first use.")).toBe(true);
  expect(fake.installs).toBe(1);
  expect(lsp.run({ operation: "documentSymbol", file_path: "src/main.rs" }, workspace).content.startsWith("Installed")).toBe(false);
});

test("a server starts with the handshake, the configuration it asks for and its diagnostics kept", async () => {
  const workspace = await project(new FakeServer(), RUST);
  const host = contextOf(workspace);
  const opened = placed(host, join(workspace.cwd, "src/main.rs"));
  const launched = launch(opened, "/bin/rust-analyzer", 60000);
  expect(launched.key).toBe(`lsp:rust-analyzer:${workspace.cwd}`);
  expect(launched.cwd).toBe(workspace.cwd);
  expect(launched.opening[0].method).toBe("initialize");
  expect(launched.opening[0].params.rootUri).toBe(uriOf(workspace.cwd));
  expect(launched.opening[0].params.capabilities.textDocument.publishDiagnostics).toEqual({ versionSupport: true });
  expect(launched.opening[1]).toEqual({ method: "initialized", params: {}, notify: true });
  expect(launched.closing).toEqual([{ method: "shutdown" }, { method: "exit", notify: true }]);
  expect(launched.answers).toEqual({ "workspace/configuration": { result: null, each: "items" } });
  expect(launched.keep).toEqual([{ method: "textDocument/publishDiagnostics", by: "uri", most: 256 }]);
  expect([launched.shared, launched.framing, launched.idleSeconds, launched.retrySeconds]).toEqual([true, "content-length", 600, 30]);
});

test("a file is opened once, then changed, and the one used longest ago is closed when too many are open", async () => {
  const fake = new FakeServer();
  const workspace = await project(fake, RUST);
  const host = contextOf(workspace);
  const file = (n: number) => join(workspace.cwd, `src/f${n}.rs`);
  const opened = placed(host, file(0));
  expect(sync(host, opened, file(0), "fn a() {}")).toBe(1);
  expect(sync(host, opened, file(0), "fn b() {}")).toBe(2);
  expect(fake.notified.map(([method]) => method)).toEqual(["textDocument/didOpen", "textDocument/didChange"]);
  expect(fake.notified[0][1].textDocument.languageId).toBe("rust");
  expect(fake.notified[1][1].contentChanges).toEqual([{ text: "fn b() {}" }]);
  for (let n = 1; n < MOST_OPEN; n += 1) sync(host, opened, file(n), "");
  expect(sync(host, opened, file(0), "x")).toBe(3);
  sync(host, opened, file(MOST_OPEN), "");
  const closed = fake.notified.filter(([method]) => method === "textDocument/didClose").map(([, params]) => params.textDocument.uri);
  expect(closed).toEqual([uriOf(file(1))]);
  expect(Object.keys(fake.states.get(opened.key)!["open"]).length).toBe(MOST_OPEN);
});

test("a busy or failed answer says which server and whether to wait", async () => {
  const fake = new FakeServer([{ error: { code: -32801, message: "content modified" } }, { error: { code: -32600, message: "bad" } }]);
  const workspace = await project(fake, RUST);
  const host = contextOf(workspace);
  const opened = placed(host, join(workspace.cwd, "src/main.rs"));
  expect(request(host, opened, "textDocument/hover", {})).toEqual({ failed: "rust-analyzer: content modified", busy: true });
  expect(request(host, opened, "textDocument/hover", {})).toEqual({ failed: "rust-analyzer: bad", busy: false });
  fake.answers = [{ busy: `${opened.key} did not answer in 60s` }];
  expect(request(host, opened, "textDocument/hover", {})).toEqual({ failed: "rust-analyzer did not answer in 60s", busy: true });
});

const ts = (before: string) => ({ ...RUST, "src/client.rs": before, "src/a.rs": "fn main() { retry(); }\n" });

test("a written file's problems follow it and a file no server handles says nothing", async () => {
  const fake = new FakeServer();
  fake.diagnostics = [{ severity: 2, message: "unused", range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } } }];
  const workspace = await project(fake, { ...RUST, "src/a.py": "import os\nx = 1\n" });
  expect(afterWrite(workspace, "src/a.py", "", "import os\nx = 1\n")).toBe("<diagnostics>\nsrc/a.py:2:1 warning: unused\n</diagnostics>");
  expect(afterWrite(workspace, "notes.md", "", "hi")).toBeNull();
  expect(fake.synced.length).toBe(1);
  expect(fake.synced[0][1]).toBe("python");
  fake.diagnostics = [];
  expect(afterWrite(workspace, "src/a.py", "", "x = 2\n")).toBeNull();
});

test("an edit names the other files that use what it changed, unless the setting turns it off", async () => {
  const symbols = [{ name: "retry", kind: 12, range: range(0, 3), selectionRange: { start: { line: 0, character: 3 }, end: { line: 0, character: 8 } } }];
  const fake = new FakeServer();
  const workspace = await project(fake, ts("fn retry() {}\n"));
  const references = (): any => [{ uri: uriOf(join(workspace.cwd, "src/a.rs")), range: { start: { line: 6, character: 0 }, end: { line: 6, character: 5 } } }];
  fake.answers = [{ answer: symbols }, { answer: references() }];
  const told = afterWrite(workspace, "src/client.rs", "fn retry() {}\n", "fn retry() { x }\n")!;
  expect(told).toBe("<callers>Other files use what this edit changed in src/client.rs; check they still fit before you finish:\n- retry (1 place): src/a.rs:7\n</callers>");
  expect(fake.asked.map(([method]) => method)).toEqual(["textDocument/documentSymbol", "textDocument/references"]);
  expect(fake.asked[1][1].context).toEqual({ includeDeclaration: false });
  expect(afterWrite(workspace, "src/client.rs", "same\n", "same\n")).toBeNull();
  workspace.settings = { lspBlastRadius: [{ value: false, owners: true }] };
  fake.answers = [{ answer: symbols }, { answer: references() }];
  expect(afterWrite(workspace, "src/client.rs", "fn retry() {}\n", "fn retry() { y }\n")).toBeNull();
});

test("the problems come before the callers, one block after the other", async () => {
  const fake = new FakeServer();
  fake.diagnostics = [problem(1, 0, "mismatched types")];
  const workspace = await project(fake, ts("fn retry() {}\n"));
  const symbols = [{ name: "retry", kind: 12, range: range(0, 3), selectionRange: range(0, 0) }];
  fake.answers = [{ answer: symbols }, { answer: [{ uri: uriOf(join(workspace.cwd, "src/a.rs")), range: range(0, 0) }] }];
  const told = afterWrite(workspace, "src/client.rs", "fn retry() {}\n", "fn retry() { 1 }\n")!;
  expect(told).toBe("<diagnostics>\nsrc/client.rs:1:5 error: mismatched types\n</diagnostics>\n\n<callers>Other files use what this edit changed in src/client.rs; check they still fit before you finish:\n- retry (1 place): src/a.rs:1\n</callers>");
});

test("an edit while its server installs says so and an edit never installs one", async () => {
  const fake = new FakeServer();
  fake.missing = "absent";
  fake.installing = true;
  const workspace = await project(fake, RUST);
  expect(afterWrite(workspace, "src/main.rs", "", "fn main() {}\n")).toBe(installing("rust-analyzer"));
  fake.installing = false;
  expect(afterWrite(workspace, "src/main.rs", "", "fn main() {}\n")).toBeNull();
  expect(fake.installs).toBe(0);
  expect(fake.launches).toEqual([]);
});

test("a server that cannot start leaves the edit alone", async () => {
  const fake = new FakeServer();
  const workspace: Workspace = await project(fake, { "src/main.rs": "fn main() {}\n" });
  fake.failing = "rust-analyzer could not start: toolchain 1.99 is not installed";
  expect(afterWrite(workspace, "src/main.rs", "", "fn main() {}\n")).toBeNull();
  const outcome = (await shipped("LSP")).run({ operation: "documentSymbol", file_path: "src/main.rs" }, workspace);
  expect(outcome.isError).toBe(true);
  expect(outcome.content).toContain("toolchain 1.99 is not installed");
});

test("the tool declares its results can be cleared", async () => {
  const { spec } = await shipped("LSP");
  expect(spec.clearable).toBe(true);
  expect([spec.plugin, plugin.spec.name, plugin.spec.tools]).toEqual(["language-servers", "language-servers", ["LSP"]]);
  expect(environment([])).toBeNull();
});
