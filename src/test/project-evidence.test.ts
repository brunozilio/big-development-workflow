import { expect, test } from "bun:test";

import { SOURCES } from "../declarations/project-evidence.ts";

test("cada fonte do projeto tem rótulo próprio e um caminho dentro da pasta", () => {
  expect(new Set(SOURCES.map((source) => source.label)).size).toBe(SOURCES.length);
  expect(SOURCES.every((source) => source.label && !source.path.startsWith("/") && !source.path.split("/").includes(".."))).toBe(true);
  expect(SOURCES.find((source) => source.path === ".github/workflows")?.lines).toBe("run:");
  expect(SOURCES.map((source) => source.path)).toEqual(expect.arrayContaining(["AGENTS.md", "CLAUDE.md"]));
});

test("dos arquivos de ambiente só os nomes das variáveis são lidos", () => {
  const secret = SOURCES.filter((source) => source.path.startsWith(".env"));
  expect(secret.length).toBe(3);
  expect(secret.every((source) => source.variables === true)).toBe(true);
});
