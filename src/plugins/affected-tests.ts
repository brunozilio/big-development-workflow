import type { PluginSpec } from "sdk/machine.ts";

import { type Look, testsFor } from "./affected-tests/plan.ts";

export const spec: PluginSpec = {
  name: "affected-tests",
  afterWrite: { timeoutSeconds: 2 },
};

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
  const run = testsFor(event.path, ctx.cwd, lookOf(ctx));
  return run === null ? null : { run };
}
