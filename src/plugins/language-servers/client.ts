import type { AgentMachine, AgentStart } from "sdk/machine.ts";

import { PLUGIN, type Resolved, missing } from "./catalog.ts";
import { baseName, inside, join, pathOf, relative, rootOf, serverFor, unhandled, uriOf } from "./paths.ts";

export const MOST_OPEN = 64;
export const MOST_PUBLISHED = 256;
export const STARTUP_WAIT = 60000;
export const ANSWER_WAIT = 60000;
const IDLE_SECONDS = 600;
const RETRY_SECONDS = 30;
const DIAGNOSTICS = "textDocument/publishDiagnostics";
const CONTENT_MODIFIED = -32801;
const SERVER_CANCELLED = -32802;

export type Opened = { key: string; server: Resolved; language: string; root: string };

export type Failed = { failed: string; busy: boolean };

const plain = (value: unknown): value is Record<string, any> => value !== null && typeof value === "object" && !Array.isArray(value);

const machine = (ctx): AgentMachine => ctx;

export function servers(ctx): Resolved[] {
  const given = "facts" in ctx && plain(ctx.facts) ? ctx.facts : plain(ctx.plugins) ? ctx.plugins[PLUGIN] : null;
  return plain(given) && Array.isArray(given.servers) ? given.servers : [];
}

export function dataOf(ctx): string | null {
  return typeof ctx.data === "string" && ctx.data !== "" ? ctx.data : null;
}

export function exists(ctx, path: string): boolean {
  try {
    return ctx.fs.stat({ path })?.exists === true;
  } catch {
    return false;
  }
}

export function keyOf(server: Resolved, root: string): string {
  return `lsp:${server.name}:${root}`;
}

export function placed(ctx, file: string, known: Resolved[] = servers(ctx)): Opened {
  const found = serverFor(file, known);
  if (found === null) throw new Error(unhandled(file));
  const root = rootOf(file, found.server, ctx.cwd, (path) => exists(ctx, path));
  return { key: keyOf(found.server, root), server: found.server, language: found.language, root };
}

export function capabilities() {
  return {
    textDocument: {
      synchronization: { didSave: true },
      publishDiagnostics: { versionSupport: true },
      documentSymbol: { hierarchicalDocumentSymbolSupport: true },
      hover: { contentFormat: ["markdown", "plaintext"] },
      definition: { linkSupport: true },
      implementation: { linkSupport: true },
      references: {},
      callHierarchy: {},
    },
    workspace: { symbol: {}, configuration: true, workspaceFolders: true },
    window: { workDoneProgress: true },
  };
}

export function launch(opened: Opened, program: string, waitMs: number): AgentStart {
  const rootUri = uriOf(opened.root);
  const folder = baseName(opened.root) || "root";
  const { server } = opened;
  return {
    key: opened.key,
    command: program,
    args: server.args,
    env: server.env,
    cwd: opened.root,
    shared: true,
    framing: "content-length",
    protocol: "json-rpc",
    opening: [
      { method: "initialize", params: { processId: null, rootUri, workspaceFolders: [{ uri: rootUri, name: folder }], capabilities: capabilities() } },
      { method: "initialized", params: {}, notify: true },
    ],
    closing: [{ method: "shutdown" }, { method: "exit", notify: true }],
    answers: { "workspace/configuration": { result: null, each: "items" } },
    keep: [{ method: DIAGNOSTICS, by: "uri", most: MOST_PUBLISHED }],
    idleSeconds: IDLE_SECONDS,
    retrySeconds: RETRY_SECONDS,
    waitMs,
  };
}

export function installedProgram(ctx, server: Resolved): { state: string; program?: string; reason?: string } {
  if (server.install === null) return { state: "absent" };
  return machine(ctx).install.status({ name: server.name, program: server.install.program });
}

export function programOf(ctx, server: Resolved): string | null {
  const found = machine(ctx).process.which({ command: server.command });
  if (typeof found === "string") return found;
  const status = installedProgram(ctx, server);
  return status.state === "installed" ? status.program : null;
}

export function install(ctx, server: Resolved): { program: string; installed: boolean } {
  const found = machine(ctx).process.which({ command: server.command });
  if (typeof found === "string") return { program: found, installed: false };
  if (server.install === null) throw new Error(missing(server));
  const before = installedProgram(ctx, server);
  if (before.state === "installed") return { program: before.program, installed: false };
  const done = machine(ctx).install.run({ name: server.name, program: server.install.program, steps: server.install.steps });
  if (done.state === "installed") return { program: done.program, installed: true };
  if (done.state === "installing") throw new Error(`${server.name} is installing in the background; ask again shortly.`);
  throw new Error(done.reason ?? `Could not install ${server.name}.`);
}

export function started(ctx, opened: Opened, program: string, waitMs: number): boolean {
  const answer = machine(ctx).process.start(launch(opened, program, waitMs));
  return answer?.state === "running";
}

export function start(ctx, opened: Opened, program: string) {
  if (!started(ctx, opened, program, STARTUP_WAIT)) {
    throw new Error(`${opened.server.name} is still starting; ask again shortly.`);
  }
}

type Documents = { uses: number; open: Record<string, { version: number; used: number }> };

function documents(ctx, key: string): Documents {
  const kept = machine(ctx).process.state({ key });
  return kept !== null && typeof kept === "object" && typeof kept.open === "object" ? kept : { uses: 0, open: {} };
}

export function sync(ctx, opened: Opened, file: string, text: string): number {
  const { key, language } = opened;
  const uri = uriOf(file);
  const docs = documents(ctx, key);
  ctx.process.forget({ key, method: DIAGNOSTICS, value: uri });
  const known = docs.open[uri];
  let version = 1;
  if (known !== undefined) {
    version = known.version + 1;
    ctx.process.notify({ key, method: "textDocument/didChange", params: { textDocument: { uri, version }, contentChanges: [{ text }] } });
  } else {
    while (Object.keys(docs.open).length >= MOST_OPEN) {
      const [stalest] = Object.entries(docs.open).sort(([, a], [, b]) => a.used - b.used)[0];
      delete docs.open[stalest];
      ctx.process.forget({ key, method: DIAGNOSTICS, value: stalest });
      ctx.process.notify({ key, method: "textDocument/didClose", params: { textDocument: { uri: stalest } } });
    }
    ctx.process.notify({ key, method: "textDocument/didOpen", params: { textDocument: { uri, languageId: language, version: 1, text } } });
  }
  docs.uses += 1;
  docs.open[uri] = { version, used: docs.uses };
  ctx.process.setState({ key, value: docs });
  return version;
}

export function request(ctx, opened: Opened, method: string, params: unknown, waitMs = ANSWER_WAIT): { result: unknown } | Failed {
  const name = opened.server.name;
  const reply = machine(ctx).process.request({ key: opened.key, method, params, waitMs });
  if (reply !== null && typeof reply === "object" && "result" in reply) return { result: reply.result };
  if (reply?.error !== undefined) {
    const code = reply.error?.code;
    const text = `${name}: ${reply.error?.message ?? "failed"}`;
    return { failed: text, busy: code === CONTENT_MODIFIED || code === SERVER_CANCELLED };
  }
  const failed = typeof reply?.failed === "string" ? reply.failed.split(opened.key).join(name) : `${name} stopped`;
  return { failed, busy: reply?.busy === true };
}

export function diagnostics(ctx, opened: Opened, file: string, version: number, waitMs: number): unknown[] | null {
  const found = machine(ctx).process.waitFor({ key: opened.key, method: DIAGNOSTICS, match: { uri: uriOf(file) }, atLeast: { version }, waitMs });
  if (found === null || found === undefined) return null;
  return Array.isArray(found.diagnostics) ? found.diagnostics : [];
}

export function published(ctx, opened: Opened): { file: string; items: unknown[] }[] {
  const kept = machine(ctx).process.kept({ key: opened.key, method: DIAGNOSTICS }) ?? [];
  return kept.flatMap((params) => {
    const path = pathOf(params?.uri);
    return path === null ? [] : [{ file: relative(path, ctx.cwd) || path, items: Array.isArray(params.diagnostics) ? params.diagnostics : [] }];
  });
}

export function shown(ctx, file: string): string {
  return inside(file, ctx.cwd) ? relative(file, ctx.cwd) || file : file;
}

export function resolve(ctx, path: string): string {
  return join(ctx.cwd, path);
}
