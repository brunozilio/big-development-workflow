import type { PluginSpec } from "sdk/machine.ts";

import { type Look, testsFor } from "./affected-tests/plan.ts";

const KEY = "affectedTests";

const DESCRIPTION = "After an edit, runs the tests of what it changed in the background (true unless set to false).";

export const spec: PluginSpec = {
  name: "affected-tests",
  settings: [{ key: KEY, description: DESCRIPTION, schema: { type: "boolean", description: DESCRIPTION } }],
  afterWrite: { timeoutSeconds: 2 },
};

function on(ctx): boolean {
  const layers = ctx.settings?.[KEY];
  let found = true;
  for (const layer of Array.isArray(layers) ? layers : []) {
    if (typeof layer?.value === "boolean") found = layer.value;
  }
  return found;
}

function lookOf(ctx): Look {
  return {
    exists(path) {
      try {
        return ctx.fs.stat({ path })?.exists === true;
      } catch {
        return false;
      }
    },
    read(path) {
      try {
        return ctx.fs.read({ path })?.text ?? null;
      } catch {
        return null;
      }
    },
  };
}

export function afterWrite(event: { path: string }, ctx) {
  if (!on(ctx)) return null;
  const run = testsFor(event.path, ctx.cwd, lookOf(ctx));
  return run === null ? null : { run };
}
