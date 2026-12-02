import { describe, expect, test } from "bun:test";

import { branches } from "../branches.ts";

const item = (type: string) => ({ id: "0f3a9c2e", title: "Corrigir o login do App!", type, origin: { kind: "issue", subject: "OPS-7" } });
const repository = (kind: string) => ({ id: "r", kind, repo: "acme/web", directory: "/web" });

describe("the branch rule of the development workflows", () => {
  test("an application repository follows gitflow and names the branch after the issue", () => {
    const found = branches({ item: item("Bug"), repository: repository("application") });
    expect(found).toEqual({
      head: "OPS-7",
      base: "develop",
      method: "squash",
      promote: [
        { from: "develop", into: "release", method: "merge" },
        { from: "release", into: "main", method: "merge" },
      ],
    });
  });

  test("a configuration repository goes straight to its own default branch", () => {
    const found = branches({ item: item("Bug"), repository: repository("configuration") });
    expect(found).toEqual({ head: "OPS-7", method: "squash" });
  });

  test("the issue type picks its own rule", () => {
    const found = branches({ item: item("Hotfix"), repository: repository("application") });
    expect([found.head, found.base, found.method]).toEqual(["OPS-7", "main", "merge"]);
  });

  test("an item without an origin still gets a branch from its title", () => {
    const found = branches({ item: { id: "x", title: "Nova tela", issue: "APP-9" }, repository: repository("application") });
    expect(found.head).toBe("APP-9");
  });
});
