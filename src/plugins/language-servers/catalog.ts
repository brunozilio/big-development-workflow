import type { InstallStep } from "sdk/machine.ts";

import type { Server } from "./paths.ts";

export const PLUGIN = "language-servers";

export const NPM_FLAGS = ["--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"];

export type Install = { program: string; steps: InstallStep[]; what: string; needs: string | null; runtime: string | null };

export type Resolved = Omit<Server, "install"> & { onPath: string | null; install: Install | null };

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
