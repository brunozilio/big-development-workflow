import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export type Spec = { name: string; command: string; extensionToLanguage: Record<string, string>; install?: Record<string, unknown> } & Record<string, unknown>;

export type Reply = { answer: unknown } | { busy: string } | { failed: string };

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
  diagnostics: unknown[] | null = null;
  published: [string, unknown[]][] = [];
  missing: string | null = null;
  installs = 0;

  constructor(answers: Reply[] = []) {
    this.answers = [...answers];
  }

  request(method: string, params: unknown): Reply {
    this.asked.push([method, params]);
    return this.answers.shift() ?? { answer: null };
  }

  sync(file: string, language: string, text: string): number {
    this.synced.push([file, language, text]);
    return this.synced.length;
  }
}

export class Workspace {
  constructor(
    readonly cwd: string,
    readonly server: FakeServer | null,
    readonly specs: Spec[],
  ) {}

  resolve(path: string): string {
    return isAbsolute(path) ? path : join(this.cwd, path);
  }

  shown(path: string): string {
    const inside = relative(this.cwd, path);
    return inside.startsWith("..") || isAbsolute(inside) ? path : inside;
  }

  serverFor(file: string): { spec: Spec; language: string } | null {
    const extension = extname(file);
    const spec = this.specs.find((found) => extension !== "" && extension in found.extensionToLanguage);
    return spec === undefined ? null : { spec, language: spec.extensionToLanguage[extension] };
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

function servers(workspace: Workspace): FakeServer {
  if (workspace.server === null) throw new Error("No language servers are available in this run.");
  return workspace.server;
}

function opened(workspace: Workspace, file: string) {
  const server = servers(workspace);
  const found = workspace.serverFor(file);
  if (found === null) throw new Error("No language server handles it.");
  let installed: string | null = null;
  if (server.missing !== null) {
    server.missing = null;
    server.installs += 1;
    installed = found.spec.name;
  }
  return { server, language: found.language, installed };
}

function lines(path: string): string[] | null {
  try {
    return readFileSync(path, "utf8").split("\n");
  } catch {
    return null;
  }
}

export function lspOf(workspace: Workspace) {
  return {
    available: () => workspace.server !== null,
    pending: (_: { path: string }) => servers(workspace).missing,
    open({ path }: { path: string }) {
      const file = workspace.resolve(path);
      const named = workspace.shown(file);
      servers(workspace);
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch (error) {
        throw new Error(`Cannot read ${named}: ${error}`);
      }
      const { server, language, installed } = opened(workspace, file);
      const version = server.sync(file, language, text);
      return { file: named, uri: uriOf(file), text, version, installed };
    },
    request({ path, method, params }: { path: string; method: string; params?: unknown }) {
      const { server } = opened(workspace, workspace.resolve(path));
      const reply = server.request(method, params ?? null);
      if ("answer" in reply) return { answer: reply.answer };
      if ("busy" in reply) return { failed: reply.busy, busy: true };
      return { failed: reply.failed, busy: false };
    },
    diagnostics({ path, version }: { path: string; version: number }) {
      if (typeof version !== "number") throw new Error("version must be a number");
      const { server } = opened(workspace, workspace.resolve(path));
      return server.diagnostics === null ? null : [...server.diagnostics];
    },
    published({ path }: { path: string }) {
      const { server } = opened(workspace, workspace.resolve(path));
      return server.published.flatMap(([uri, items]) => {
        const found = pathOf(uri);
        return found === null ? [] : [{ file: workspace.shown(found), items }];
      });
    },
    where({ uri, line }: { uri: string; line?: number }) {
      const path = pathOf(uri);
      if (path === null) return null;
      const text = typeof line === "number" ? (lines(path)?.[line] ?? null) : null;
      return { shown: workspace.shown(path), text };
    },
  };
}

export const contextOf = (workspace: Workspace) => ({ cwd: workspace.cwd, lsp: lspOf(workspace) });

export const factsOf = (workspace: Workspace) => ({ cwd: workspace.cwd, services: { lsp: workspace.server !== null, deferred: false, history: false, worklog: false } });

export async function shipped(name: string) {
  const module = await import(`../tools/${name}.ts`);
  return {
    module,
    spec: module.spec,
    run: (input: unknown, workspace: Workspace) => outcome(name, () => module.execute(input, contextOf(workspace))),
    effects: (input: unknown, workspace: Workspace) => effectsOf(module.effects?.(input, { cwd: workspace.cwd }) ?? [], workspace),
    summary: (input: unknown): string => module.summary?.(input) ?? "",
    offered: (workspace: Workspace): boolean => (module.offered === undefined ? true : module.offered(factsOf(workspace)) === true),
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

function effectsOf(declared: Record<string, unknown>[], workspace: Workspace): Record<string, unknown>[] {
  return declared.flatMap((effect) => {
    if (typeof effect.installFor !== "string") return [effect];
    const file = workspace.resolve(effect.installFor);
    const found = workspace.serverFor(file);
    const what = workspace.server?.missing ?? null;
    return what === null ? [] : [{ install: { server: found?.spec.name ?? "", what } }];
  });
}
