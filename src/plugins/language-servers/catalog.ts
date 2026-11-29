import type { Server } from "./paths.ts";

export const PLUGIN = "language-servers";

export const NPM_FLAGS = ["--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"];

export type Layer = { value: unknown; owners: boolean };

export type Step = { download: { url: string; sha256: string; archive: string } } | { run: { command: string; args: string[]; env?: Record<string, string> } };

export type Install = { program: string; steps: Step[]; what: string; needs: string | null; runtime: string | null };

export type Resolved = Omit<Server, "install"> & { onPath: string | null; install: Install | null };

type Config = Partial<{ command: string; args: string[]; extensionToLanguage: Record<string, string>; rootMarkers: string[]; env: Record<string, string>; root: string; disabled: boolean }>;

const text = (value: unknown) => typeof value === "string";
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every(text);
const record = (value: unknown): value is Record<string, string> =>
  value !== null && typeof value === "object" && !Array.isArray(value) && Object.values(value).every(text);

export function spec(value: unknown): Server | null {
  const given = value as any;
  if (given === null || typeof given !== "object") return null;
  if (!text(given.name) || !text(given.command) || !record(given.extensionToLanguage)) return null;
  if (given.args !== undefined && !texts(given.args)) return null;
  if (given.rootMarkers !== undefined && !texts(given.rootMarkers)) return null;
  if (given.env !== undefined && !record(given.env)) return null;
  if (given.root !== undefined && given.root !== "closest" && given.root !== "outermost") return null;
  return {
    name: given.name,
    command: given.command,
    args: given.args ?? [],
    env: given.env ?? {},
    extensionToLanguage: given.extensionToLanguage,
    rootMarkers: given.rootMarkers ?? [],
    root: given.root ?? "closest",
    install: given.install,
  };
}

function config(value: unknown, owners: boolean): Config {
  const given = (value ?? {}) as any;
  const found: Config = {};
  if (owners && text(given.command)) found.command = given.command;
  if (owners && texts(given.args)) found.args = given.args;
  if (owners && record(given.env)) found.env = given.env;
  if (record(given.extensionToLanguage)) found.extensionToLanguage = given.extensionToLanguage;
  if (texts(given.rootMarkers)) found.rootMarkers = given.rootMarkers;
  if (given.root === "closest" || given.root === "outermost") found.root = given.root;
  if (given.disabled === true) found.disabled = true;
  return found;
}

function apply(server: Server, config: Config): Server {
  const changed = { ...server, env: { ...server.env } };
  if (config.command !== undefined && config.command !== server.command) {
    changed.command = config.command;
    changed.install = undefined;
  }
  if (config.args !== undefined) changed.args = config.args;
  if (config.extensionToLanguage !== undefined) changed.extensionToLanguage = config.extensionToLanguage;
  if (config.rootMarkers !== undefined) changed.rootMarkers = config.rootMarkers;
  if (config.env !== undefined) Object.assign(changed.env, config.env);
  if (config.root !== undefined) changed.root = config.root as Server["root"];
  return changed;
}

function added(name: string, config: Config): Server | null {
  if (config.command === undefined || config.extensionToLanguage === undefined || Object.keys(config.extensionToLanguage).length === 0) {
    return null;
  }
  const empty: Server = { name, command: config.command, args: [], env: {}, extensionToLanguage: {}, rootMarkers: [], root: "closest" };
  return apply(empty, config);
}

export function merged(defaults: Server[], layers: Layer[]): Server[] {
  let servers = [...defaults];
  for (const layer of layers) {
    const value = layer.value;
    if (value === null || typeof value !== "object" || Array.isArray(value)) continue;
    for (const name of Object.keys(value).sort()) {
      const settings = config((value as any)[name], layer.owners);
      const at = servers.findIndex((server) => server.name === name);
      if (settings.disabled) {
        if (at >= 0) servers = servers.filter((_, index) => index !== at);
        continue;
      }
      if (at >= 0) servers[at] = apply(servers[at], settings);
      else {
        const made = added(name, settings);
        if (made !== null) servers.push(made);
      }
    }
  }
  return servers;
}

export function declared(found: { path: string; value: unknown }[]): Server[] {
  const servers: Server[] = [];
  for (const { value } of [...found].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const read = spec(value);
    if (read !== null && !servers.some((known) => known.name === read.name)) servers.push(read);
  }
  return servers;
}

function plainPath(program: string, suffix: string): string | null {
  const parts = program.split("/");
  if (!parts.every((part) => part !== "" && part !== "." && part !== ".." && !/[\\:]/.test(part))) return null;
  parts[parts.length - 1] = `${parts[parts.length - 1]}${suffix}`;
  return parts.join("/");
}

function bare(command: string, suffix: string): string | null {
  const found = plainPath(command, suffix);
  return found !== null && !found.includes("/") ? found : null;
}

function npm(server: Server, packages: string[], os: string): Install | null {
  const program = bare(server.command, os === "windows" ? ".cmd" : "");
  if (program === null || !texts(packages)) return null;
  const run = { command: "npm", args: ["install", "--prefix", "{dir}", ...NPM_FLAGS, ...packages] };
  const what = `npm install --ignore-scripts ${packages.join(" ")} (package scripts are not run)`;
  return { program: `node_modules/.bin/${program}`, steps: [{ run }], what, needs: "npm", runtime: "Node.js" };
}

function go(server: Server, module: string, os: string): Install | null {
  const program = bare(server.command, os === "windows" ? ".exe" : "");
  if (program === null || !text(module)) return null;
  const run = { command: "go", args: ["install", module], env: { GOBIN: "{dir}/bin" } };
  return { program: `bin/${program}`, steps: [{ run }], what: `go install ${module}`, needs: "go", runtime: "Go" };
}

function download(given: any, os: string, arch: string): Install | null {
  const asset = given?.platforms?.[`${os}-${arch}`];
  if (!text(given?.program) || !text(asset?.url) || !text(asset?.sha256) || !["gzip", "zip"].includes(asset?.archive)) return null;
  const program = plainPath(given.program, os === "windows" ? ".exe" : "");
  if (program === null) return null;
  const what = `download ${asset.url}, checked against its pinned SHA-256 ${[...asset.sha256].slice(0, 16).join("")}…`;
  return { program, steps: [{ download: { url: asset.url, sha256: asset.sha256, archive: asset.archive } }], what, needs: null, runtime: null };
}

export function recipe(server: Server, os: string, arch: string): Install | null {
  const given = server.install as any;
  if (given === null || typeof given !== "object") return null;
  const made = "npm" in given ? npm(server, given.npm, os) : "go" in given ? go(server, given.go, os) : "download" in given ? download(given.download, os, arch) : null;
  return made === null ? null : { ...made, what: `install the ${server.name} language server: ${made.what}` };
}

export function missing(server: Server): string {
  return `${server.name} is not installed (no \`${server.command}\` on PATH).`;
}

export function environment(servers: Server[]): string | null {
  if (servers.length === 0) return null;
  const named = servers.map((server) => `${server.name} (${Object.keys(server.extensionToLanguage).sort().join(", ")})`);
  return `Language servers (the LSP tool; prefer it to Grep for definitions, references, callers and symbols, and its documentSymbol outline to reading a long file whole): ${named.join(", ")}`;
}
