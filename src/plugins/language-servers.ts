import type { PluginSpec } from "sdk/machine.ts";

import { PLUGIN, type Layer, type Resolved, declared, environment, merged, recipe } from "./language-servers/catalog.ts";
import { type Opened, dataOf, diagnostics, installedProgram, placed, servers as known, programOf, request, shown, started, sync } from "./language-servers/client.ts";
import { inside, serverFor, uriOf as uriOfFile } from "./language-servers/paths.ts";
import { callers, changedLines, changedSymbols, installing, referencesRequest, report, symbolsRequest } from "./language-servers/report.ts";
import { DEPTH, WALKED, firstFiles } from "./language-servers/warm.ts";

const text = { type: "string" };

const server = {
  type: "object",
  properties: {
    command: { type: ["string", "null"], description: "Program to start." },
    args: { type: ["array", "null"], items: text },
    extensionToLanguage: { type: ["object", "null"], additionalProperties: text },
    rootMarkers: { type: ["array", "null"], items: text },
    env: { type: ["object", "null"], additionalProperties: text },
    root: {
      type: ["string", "null"],
      enum: ["closest", "outermost", null],
      description: "The marked folder that is the server's root: the closest to the file, or the outermost inside the working folder.",
    },
    disabled: { type: "boolean", description: "true removes the server." },
  },
  additionalProperties: false,
};

export const spec: PluginSpec = {
  name: PLUGIN,
  tools: ["LSP"],
  settings: [
    {
      key: "lspServers",
      description: "Adds, changes or disables language servers, by name.",
      schema: { type: "object", additionalProperties: server, description: "Adds, changes or disables language servers, by name." },
    },
    {
      key: "lspBlastRadius",
      description: "After an edit, names the other files that use what it changed (true unless set to false).",
      schema: { type: "boolean", description: "After an edit, names the other files that use what it changed (true unless set to false)." },
    },
  ],
  afterWrite: { timeoutSeconds: 8 },
};

const DIAGNOSTICS_WAIT = 3000;
const CALLERS_WAIT = 2000;
const AFTER_START_WAIT = 8000;

function layers(ctx, key: string): Layer[] {
  const settings = ctx.settings;
  const found = settings !== null && typeof settings === "object" ? settings[key] : null;
  return Array.isArray(found) ? found : [];
}

function stat(ctx, path: string) {
  try {
    return ctx.fs.stat({ path });
  } catch {
    return { exists: false };
  }
}

function resolved(ctx): Resolved[] {
  const catalog = declared(ctx.content.declared({ folder: "language-servers/", export: "spec" }) ?? []);
  const servers = merged(catalog, layers(ctx, "lspServers"));
  const found: Resolved[] = [];
  for (const server of servers) {
    const onPath = ctx.process.which({ command: server.command });
    const install = dataOf(ctx) !== null ? recipe(server, ctx.os, ctx.arch) : null;
    const entry: Resolved = { ...server, onPath: typeof onPath === "string" ? onPath : null, install };
    if (entry.onPath !== null || installable(ctx, entry)) found.push(entry);
  }
  return found;
}

function installable(ctx, server: Resolved): boolean {
  if (server.install === null) return false;
  const status = installedProgram(ctx, server);
  if (status.state === "installed" || status.state === "installing") return true;
  if (status.state === "failed") return false;
  return server.install.needs === null || typeof ctx.process.which({ command: server.install.needs }) === "string";
}

function warm(ctx, servers: Resolved[]) {
  const isFile = (path: string) => {
    const found = stat(ctx, path);
    return found?.exists === true && found?.dir !== true;
  };
  let walked = [];
  try {
    walked = ctx.fs.walk({ root: ".", glob: "**/*", maxDepth: DEPTH, most: WALKED });
  } catch {
    return;
  }
  for (const file of firstFiles(ctx.cwd, servers, walked, isFile)) {
    try {
      const opened = placed(ctx, file, servers);
      const program = programOf(ctx, opened.server);
      if (program !== null) started(ctx, opened, program, 0);
    } catch {
      continue;
    }
  }
}

export function sessionStart(ctx) {
  const servers = resolved(ctx);
  if (servers.length === 0) return { facts: { servers } };
  warm(ctx, servers);
  return { facts: { servers }, environment: [environment(servers)] };
}

function checked(ctx, opened: Opened, file: string, text: string): string | null {
  const version = sync(ctx, opened, file, text);
  const found = diagnostics(ctx, opened, file, version, DIAGNOSTICS_WAIT);
  return found === null ? null : report(shown(ctx, file), found);
}

function reached(ctx, opened: Opened, file: string, before: string, after: string): string | null {
  const edited = changedLines(before, after);
  if (edited === null) return null;
  const { method, params } = symbolsRequest(uriOfFile(file));
  const symbols = request(ctx, opened, method, params, CALLERS_WAIT);
  if (!("result" in symbols)) return null;
  const answers: [ReturnType<typeof changedSymbols>[number], unknown][] = [];
  for (const symbol of changedSymbols(symbols.result, edited)) {
    const asked = referencesRequest(uriOfFile(file), symbol);
    const found = request(ctx, opened, asked.method, asked.params, CALLERS_WAIT);
    if ("result" in found) answers.push([symbol, found.result]);
  }
  return callers(file, ctx.cwd, answers);
}

function blastOn(ctx): boolean {
  let on = true;
  for (const layer of layers(ctx, "lspBlastRadius")) {
    if (typeof layer?.value === "boolean") on = layer.value;
  }
  return on;
}

export function afterWrite(event: { path: string; file: string; before: string; after: string }, ctx) {
  try {
    return noted(event, ctx);
  } catch {
    return null;
  }
}

function noted(event: { path: string; before: string; after: string }, ctx): string | null {
  if (serverFor(event.path, known(ctx)) === null) return null;
  const opened = placed(ctx, event.path);
  const program = programOf(ctx, opened.server);
  if (program === null) {
    return installedProgram(ctx, opened.server).state === "installing" ? installing(opened.server.name) : null;
  }
  if (!started(ctx, opened, program, AFTER_START_WAIT)) return null;
  const notes = [checked(ctx, opened, event.path, event.after)];
  if (blastOn(ctx) && inside(event.path, ctx.cwd)) notes.push(reached(ctx, opened, event.path, event.before, event.after));
  const found = notes.filter((note) => note !== null);
  return found.length === 0 ? null : found.join("\n\n");
}
