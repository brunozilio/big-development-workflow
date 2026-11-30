import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import release, { TRAY, isGroup, loose, moveOf, movable, say } from "../ui/release.tsx";

const SOURCE = readFileSync(join(import.meta.dir, "../ui/release.tsx"), "utf8");

const item = (fields: Record<string, unknown>) => ({ id: "x", group: "delivered", archivedAt: null, links: [], groups: null, ...fields });

describe("the package board shipped as a page module", () => {
  test("imports only its own files at run time, so the app serves it and hands it everything through the host", () => {
    const imports = SOURCE.split("\n").filter((line) => /^\s*import\s/.test(line) && !/^\s*import\s+type\s/.test(line));
    expect(imports.filter((line) => !/from "\.\.?\//.test(line))).toEqual([]);
    expect(SOURCE).not.toMatch(/\bfetch\(|\/api\//);
  });

  test("registers the members block and one board extension with the host", () => {
    const blocks: string[] = [];
    const boards: unknown[] = [];
    const host = { React: {}, motion: {}, ui: {}, items: {}, block: (type: string) => blocks.push(type), board: (hook: unknown) => boards.push(hook) };
    release(host);
    expect(blocks).toEqual(["members"]);
    expect(boards).toHaveLength(1);
  });

  test("speaks the person's language and falls back to English", () => {
    expect(say("pt-BR", "build")).toBe("Montar pacote");
    expect(say("es", "build")).toBe("Armar paquete");
    expect(say("fr", "build")).toBe("Build a package");
    expect(say("en", "nothing")).toBe("nothing");
  });

  test("only a delivered, unarchived item that groups nothing can be dragged, and only while a package accepts", () => {
    expect(movable(item({}), true)).toBe(true);
    expect(movable(item({}), false)).toBe(false);
    expect(movable(item({ groups: { link: "link", unlink: "unlink" } }), true)).toBe(false);
    expect(movable(item({ group: "running" }), true)).toBe(false);
    expect(movable(item({ archivedAt: "2026-01-01T00:00:00Z" }), true)).toBe(false);
    expect(isGroup(item({ links: ["a"] }))).toBe(true);
    expect(loose(item({ id: "a" }), new Set(["a"]))).toBe(false);
  });

  test("moving between packages leaves with the source's command and joins with the target's", () => {
    const from = item({ id: "p1", groups: { link: "join", unlink: "leave" } });
    const to = item({ id: "p2", groups: { link: "attach", unlink: "detach" } });
    expect(moveOf([from, to], null, to, "p1")).toEqual({ leave: { item: "p1", action: "leave" }, join: { item: "p2", action: "attach" } });
    expect(moveOf([from, to], null, to, TRAY)).toEqual({ leave: null, join: { item: "p2", action: "attach" } });
    const bare = item({ id: "p3" });
    expect(moveOf([bare], { link: "link", unlink: "unlink" }, bare, null)).toEqual({ leave: null, join: { item: "p3", action: "link" } });
  });
});
