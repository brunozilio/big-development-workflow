import { expect, test } from "bun:test";

import { stages } from "../blocks.js";
import { TRAIL } from "../declarations/item-trail.ts";

test("a trilha do item sai do bloco de etapas", () => {
  const block = stages([{ key: "dev" }]) as Record<string, unknown>;
  expect(TRAIL.map((shown) => [shown.block, block[shown.field]])).toEqual([[block.type, [{ key: "dev" }]]]);
});
