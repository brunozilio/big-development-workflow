import type { Resolved } from "./catalog.ts";
import { join, rootOf, serverFor } from "./paths.ts";

export const DEPTH = 6;
export const WALKED = 5000;

export type Walked = { path: string };

export function firstFiles(cwd: string, servers: Resolved[], walked: Walked[], isFile: (path: string) => boolean): string[] {
  const rooted = servers.filter((server) => server.rootMarkers.some((marker) => isFile(join(cwd, marker))));
  if (rooted.length === 0) return [];
  const first = new Map<string, [number, string]>();
  for (const { path } of walked.slice(0, WALKED)) {
    const file = join(cwd, path);
    const depth = path.split(/[\\/]/).filter((part) => part !== "").length;
    if (depth > DEPTH) continue;
    const found = serverFor(file, rooted);
    if (found === null || rootOf(file, found.server, cwd, isFile) !== cwd) continue;
    const known = first.get(found.server.name);
    if (known === undefined || known[0] > depth) first.set(found.server.name, [depth, file]);
  }
  return [...first.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, [, file]]) => file);
}
