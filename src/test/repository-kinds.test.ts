import { expect, test } from "bun:test";

import { closing, fields, kinds, named } from "../repository-kinds.ts";

test("os tipos de repositório de desenvolvimento trabalham no worktree git e se descrevem para o agente", () => {
  const listed = kinds({ language: "en" });
  expect(listed.map((kind) => kind.key)).toEqual(["application", "library", "configuration", "infrastructure", "tests"]);
  expect(listed.every((kind) => kind.describe && !("workspace" in kind))).toBe(true);
  expect(kinds({ language: "pt-BR" })[0].label).toBe("Aplicação");
});

test("os campos de um repositório dizem tipo, rótulo e o que o agente lê de cada um", () => {
  const declared = fields({ language: "es" });
  expect(declared.map((field) => [field.key, field.type])).toEqual([
    ["remote", "remote"],
    ["run", "lines"],
    ["verify", "lines"],
    ["e2e", "lines"],
    ["e2eDirectory", "subfolder"],
  ]);
  expect(declared.find((field) => field.key === "e2e")?.within).toBe("e2eDirectory");
  expect(declared.find((field) => field.key === "remote")?.suggests).toBe("code");
  expect(declared.filter((field) => field.type === "lines").every((field) => field.brief && field.describe)).toBe(true);
  expect(closing).toContain("AddRepository");
  expect(named).toBe("code");
});
