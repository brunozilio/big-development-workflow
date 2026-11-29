import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as plugin from "../plugins/language-servers.ts";

export type Spec = { name: string; command: string; extensionToLanguage: Record<string, string>; install?: Record<string, unknown> } & Record<string, unknown>;

export type Reply = { answer: unknown } | { busy: string } | { failed: string } | { error: { code: number; message: string } };

export type Outcome = { content: string; isError: boolean };

const SERVERS = join(import.meta.dir, "..", "language-servers");

export async function shippedServers(): Promise<{ file: string; spec: Spec }[]> {
  const files = readdirSync(SERVERS).filter((file) => file.endsWith(".ts")).sort();
  return Promise.all(files.map(async (file) => ({ file, spec: (await import(join(SERVERS, file))).spec as Spec })));
}

export const uriOf = (path: string) => pathToFileURL(path).href;

const pathOf = (uri: string): string | null => {
  if (!uri.startsWith("file:")) return null;
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
};

export class FakeServer {
  answers: Reply[];
  readonly asked: [string, any][] = [];
  readonly synced: [string, string, string][] = [];
  readonly notified: [string, any][] = [];
  readonly launches: any[] = [];
  diagnostics: unknown[] | null = null;
  published: [string, unknown[]][] = [];
  missing: string | null = null;
  installing = false;
  failing: string | null = null;
  installs = 0;
  readonly kept = new Map<string, any>();
  readonly states = new Map<string, unknown>();
  readonly counters = new Map<string, number>();
  readonly running = new Set<string>();

  constructor(answers: Reply[] = []) {
    this.answers = [...answers];
  }

  request(method: string, params: unknown): Reply {
    this.asked.push([method, params]);
    return this.answers.shift() ?? { answer: null };
  }

  heard(method: string, params: any) {
    this.notified.push([method, params]);
    const document = params?.textDocument;
    if (method === "textDocument/didOpen") this.opened(document.uri, document.languageId, document.text, document.version);
    if (method === "textDocument/didChange") this.opened(document.uri, this.languages.get(document.uri) ?? "", params.contentChanges[0].text, document.version);
  }

  private readonly languages = new Map<string, string>();

  private opened(uri: string, language: string, text: string, version: number) {
    this.languages.set(uri, language);
    this.synced.push([pathOf(uri) ?? uri, language, text]);
    if (this.diagnostics !== null) this.kept.set(uri, { uri, version, diagnostics: [...this.diagnostics] });
  }
}

export class Workspace {
  settings: Record<string, { value: unknown; owners: boolean }[]> = {};
  readonly data: string;

  constructor(
    readonly cwd: string,
    readonly server: FakeServer | null,
    readonly specs: Spec[],
  ) {
    this.data = join(cwd, ".data");
  }

  resolve(path: string): string {
    return isAbsolute(path) ? path : join(this.cwd, path);
  }

  shown(path: string): string {
    const inside = relative(this.cwd, path);
    return inside.startsWith("..") || isAbsolute(inside) ? path : inside;
  }
}

const made: string[] = [];

export function removeProjects() {
  for (const cwd of made.splice(0)) rmSync(cwd, { recursive: true, force: true });
}

export async function project(server: FakeServer | null, files: Record<string, string>): Promise<Workspace> {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "lsp-")));
  made.push(cwd);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return new Workspace(cwd, server, (await shippedServers()).map(({ spec }) => spec));
}

function fenced(workspace: Workspace, path: string): string {
  const file = workspace.resolve(path);
  if (relative(workspace.cwd, file).startsWith("..")) throw new Error(`${file} is outside what this call declared it reads`);
  return file;
}

function walked(workspace: Workspace, dir: string, depth: number, found: { path: string }[]) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (depth < 6 && name !== ".git") walked(workspace, path, depth + 1, found);
    } else found.push({ path: relative(workspace.cwd, path) });
  }
}

export function fsOf(workspace: Workspace) {
  return {
    read({ path }: { path: string }) {
      return { text: readFileSync(fenced(workspace, path), "utf8") };
    },
    stat({ path }: { path: string }) {
      const file = fenced(workspace, path);
      return existsSync(file) ? { exists: true, dir: statSync(file).isDirectory() } : { exists: false };
    },
    walk() {
      const found: { path: string }[] = [];
      walked(workspace, workspace.cwd, 1, found);
      return found;
    },
  };
}

function served(workspace: Workspace): FakeServer {
  if (workspace.server === null) throw new Error("no process");
  return workspace.server;
}

export function processOf(workspace: Workspace) {
  return {
    which({ command }: { command: string }) {
      if (workspace.server === null) return null;
      if (command === "npm" || command === "go") return `/bin/${command}`;
      return workspace.server.missing === null ? `/bin/${command}` : null;
    },
    start(options: any) {
      const server = served(workspace);
      if (server.failing !== null) throw new Error(server.failing);
      server.launches.push(options);
      const started = !server.running.has(options.key);
      server.running.add(options.key);
      return { state: "running", started, opened: [{ capabilities: {} }] };
    },
    request({ method, params }: { key: string; method: string; params?: unknown }) {
      const reply = served(workspace).request(method, params ?? null);
      if ("answer" in reply) return { result: reply.answer };
      if ("busy" in reply) return { failed: reply.busy, busy: true };
      if ("error" in reply) return { error: reply.error };
      return { failed: reply.failed, busy: false };
    },
    notify({ method, params }: { key: string; method: string; params?: unknown }) {
      served(workspace).heard(method, params);
      return null;
    },
    waitFor({ match, atLeast }: { key: string; method: string; match: { uri: string }; atLeast: { version: number } }) {
      const found = served(workspace).kept.get(match.uri);
      return found !== undefined && (found.version === undefined || found.version >= atLeast.version) ? found : null;
    },
    kept() {
      const server = served(workspace);
      const listed = [...server.published.map(([uri, diagnostics]) => ({ uri, diagnostics })), ...server.kept.values()];
      return listed.sort((a, b) => (a.uri < b.uri ? -1 : 1));
    },
    forget({ value }: { key: string; method: string; value: string }) {
      served(workspace).kept.delete(value);
      return null;
    },
    state: ({ key }: { key: string }) => served(workspace).states.get(key) ?? null,
    setState({ key, value }: { key: string; value: unknown }) {
      served(workspace).states.set(key, JSON.parse(JSON.stringify(value)));
      return null;
    },
    next({ key, name }: { key: string; name: string }) {
      const counters = served(workspace).counters;
      const value = (counters.get(`${key}/${name}`) ?? 0) + 1;
      counters.set(`${key}/${name}`, value);
      return value;
    },
  };
}

export function installOf(workspace: Workspace) {
  const program = (plugin: string, name: string, path: string) => join(workspace.data, plugin, name, path);
  return {
    status({ plugin, name, program: path }: { plugin: string; name: string; program: string }) {
      const server = workspace.server;
      if (server?.installing) return { state: "installing", program: program(plugin, name, path) };
      return { state: server === null || server.missing !== null ? "absent" : "installed", program: program(plugin, name, path) };
    },
    run({ plugin, name, program: path }: { plugin: string; name: string; program: string }) {
      const server = served(workspace);
      server.installs += 1;
      server.missing = null;
      return { state: "installed", program: program(plugin, name, path) };
    },
  };
}

export function hostOf(workspace: Workspace) {
  return {
    cwd: workspace.cwd,
    os: "macos",
    arch: "aarch64",
    data: workspace.server === null ? null : workspace.data,
    settings: workspace.settings,
    fs: fsOf(workspace),
    process: processOf(workspace),
    install: installOf(workspace),
    content: { declared: () => workspace.specs.map((spec) => ({ path: `language-servers/${spec.name}.ts`, value: spec })) },
  };
}

const space = (name: string): any =>
  new Proxy(() => {
    throw new Error(`ctx.${name} is not a function`);
  }, { get: (_, key) => space(`${name}.${String(key)}`) });

export const likeTheHost = <T extends object>(data: T): T =>
  new Proxy(data, { get: (target, key) => (key in target ? target[key] : space(String(key))) });

export function started(workspace: Workspace) {
  const host = likeTheHost(hostOf(workspace));
  const session = workspace.server === null ? { facts: { servers: [] } } : plugin.sessionStart(host);
  return { host, session, facts: session?.facts ?? { servers: [] } };
}

export const contextOf = (workspace: Workspace) => {
  const { facts } = started(workspace);
  return likeTheHost({ ...hostOf(workspace), plugins: { "language-servers": facts } });
};

export function afterWrite(workspace: Workspace, path: string, before: string, after: string): string | null {
  const { facts } = started(workspace);
  const file = workspace.resolve(path);
  return plugin.afterWrite({ path: file, file: workspace.shown(file), before, after }, likeTheHost({ ...hostOf(workspace), facts }));
}

export async function shipped(name: string) {
  const module = await import(`../tools/${name}.ts`);
  return {
    module,
    spec: module.spec,
    run: (input: unknown, workspace: Workspace) => outcome(name, () => module.execute(input, contextOf(workspace))),
    effects: (input: unknown, workspace: Workspace) => module.effects?.(input, contextOf(workspace)) ?? [],
    summary: (input: unknown): string => module.summary?.(input) ?? "",
    offered: (workspace: Workspace): boolean => (module.offered === undefined ? true : module.offered(contextOf(workspace)) === true),
  };
}

function outcome(name: string, run: () => unknown): Outcome {
  try {
    const value = run();
    if (value !== null && typeof value === "object" && "content" in value) {
      const answered = value as { content: unknown; isError?: boolean };
      return { content: typeof answered.content === "string" ? answered.content : JSON.stringify(answered.content), isError: answered.isError === true };
    }
    return { content: typeof value === "string" ? value : JSON.stringify(value), isError: false };
  } catch (error) {
    return { content: `${name} failed: ${error instanceof Error ? error.message : error}`, isError: true };
  }
}
