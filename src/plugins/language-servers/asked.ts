import { PLUGIN } from "./catalog.ts";
import { servers } from "./client.ts";
import { join, serverFor } from "./paths.ts";

export function installAsked(path: string, ctx) {
  const found = serverFor(join(ctx.cwd ?? "", path), servers(ctx));
  if (found === null) return null;
  const { server } = found;
  if (server.onPath !== null || server.install === null || server.install === undefined) return null;
  const unless = { commands: [server.command], files: [`${server.name}/${server.install.program}`] };
  return { install: { plugin: PLUGIN, name: server.name, what: server.install.what, unless } };
}
