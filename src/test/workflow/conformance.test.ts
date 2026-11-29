import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { SDK } from "./content.ts";
import { type Answer, answers, key, matches } from "./replies.ts";

type Step = { command: any; ok?: any; error?: any; unanswered?: true; fails?: string };

const vectors = JSON.parse(readFileSync(join(SDK, "sdk/conformance/replies.json"), "utf8"));

const expected = (step: Step): Answer => {
  if ("ok" in step) return { ok: step.ok };
  if ("error" in step) return { error: step.error };
  return { unanswered: true };
};

describe("the reply rules agree with the vectors the sdk ships", () => {
  test("hold vectors of every kind", () => {
    expect(vectors.schema_version).toBe(1);
    for (const name of ["keys", "matches", "cases"]) expect(vectors[name].length).toBeGreaterThan(0);
  });

  for (const vector of vectors.keys) {
    test(`the key of ${JSON.stringify(vector.command)} is ${JSON.stringify(vector.key)}`, () => {
      expect(key(vector.command)).toBe(vector.key);
    });
  }

  for (const vector of vectors.matches) {
    test(`${JSON.stringify(vector.pattern)} ${vector.matches ? "matches" : "does not match"} ${JSON.stringify(vector.actual)}`, () => {
      expect(matches(vector.pattern, vector.actual)).toBe(vector.matches);
    });
  }

  for (const vector of vectors.cases) {
    test(vector.name, () => {
      const answer = answers(vector.fixtures);
      for (const step of vector.steps as Step[]) {
        if (step.fails !== undefined) expect(() => answer(step.command)).toThrow(step.fails);
        else expect(answer(step.command)).toEqual(expected(step));
      }
    });
  }
});
