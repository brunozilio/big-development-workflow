import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";

import { routines } from "../routines/starters/development.ts";

test("every starter names a workflow of this folder and brings its own cron", () => {
  const all = routines({ language: "pt-BR" });
  expect(all.map((starter) => starter.id)).toEqual(["weekly-security-sweep", "daily-pull-requests"]);
  for (const starter of all) {
    expect(existsSync(join(import.meta.dir, "../workflows", `${starter.workflow}.ts`))).toBe(true);
    expect(starter.cron.split(" ")).toHaveLength(5);
  }
});

test("the texts follow the language of the person", () => {
  const title = (language: string) => routines({ language })[0].title;
  expect([title("pt-BR"), title("en"), title("es")]).toEqual(["Varredura de segurança semanal", "Weekly security sweep", "Barrido de seguridad semanal"]);
});
