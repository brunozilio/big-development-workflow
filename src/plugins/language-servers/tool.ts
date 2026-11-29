import { type Opened, diagnostics, install, placed, published, request, resolve, servers, shown, start, sync } from "./client.ts";
import { inside, pathOf, relative, uriOf } from "./paths.ts";

function read(ctx, path: string): string | null {
  try {
    const found = ctx.fs.read({ path });
    return typeof found?.text === "string" ? found.text : null;
  } catch {
    return null;
  }
}

export function languageServers(ctx) {
  const opened = new Map<string, Opened>();
  const texts = new Map<string, string[] | null>();
  const ready = (path: string): Opened => {
    const file = resolve(ctx, path);
    const known = opened.get(file);
    if (known !== undefined) return known;
    const found = placed(ctx, file);
    opened.set(file, found);
    return found;
  };
  const lineOf = (path: string, line: number): string | null => {
    if (!texts.has(path)) texts.set(path, read(ctx, path)?.split("\n") ?? null);
    return texts.get(path)?.[line] ?? null;
  };
  return {
    available: () => servers(ctx).length > 0,
    open({ path }: { path: string }) {
      const file = resolve(ctx, path);
      const named = shown(ctx, file);
      let text: string;
      try {
        const found = ctx.fs.read({ path: file });
        if (typeof found?.text !== "string") throw new Error("it is not text");
        text = found.text;
      } catch (error) {
        throw new Error(`Cannot read ${named}: ${error instanceof Error ? error.message : error}`);
      }
      const at = ready(path);
      const { program, installed } = install(ctx, at.server);
      start(ctx, at, program);
      const version = sync(ctx, at, file, text);
      return { file: named, uri: uriOf(file), text, version, installed: installed ? at.server.name : null };
    },
    request({ path, method, params }: { path: string; method: string; params?: unknown }) {
      const answered = request(ctx, ready(path), method, params ?? null);
      return "result" in answered ? { answer: answered.result } : answered;
    },
    diagnostics({ path, version, waitSeconds }: { path: string; version: number; waitSeconds?: number }) {
      if (typeof version !== "number") throw new Error("version must be a number");
      return diagnostics(ctx, ready(path), resolve(ctx, path), version, (waitSeconds ?? 10) * 1000);
    },
    published({ path }: { path: string }) {
      return published(ctx, ready(path));
    },
    where({ uri, line }: { uri: string; line?: number }) {
      const path = pathOf(uri);
      if (path === null) return null;
      const named = inside(path, ctx.cwd) ? relative(path, ctx.cwd) || path : path;
      return { shown: named, text: typeof line === "number" ? lineOf(path, line) : null };
    },
  };
}
