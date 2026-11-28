import { describe, expect, test } from "bun:test";

import * as discover from "../agents/infra-discover.ts";
import * as fixer from "../agents/security-fixer.ts";
import * as provisioner from "../agents/provisioner.ts";

const AGENTS = [
  { module: provisioner, name: "provisioner", label: "Provisioner", shape: "cloud", color: "#14b8a6", mode: "auto" },
  { module: discover, name: "infra-discover", label: "Infra discovery", shape: "drop", color: "#0d9488", mode: "plan" },
  { module: fixer, name: "security-fixer", label: "Security fixer", mode: "auto" },
];

describe("the agents of the dev steps", () => {
  test("declare a header with their mode, avatar and observer", () => {
    for (const agent of AGENTS) {
      const spec = agent.module.spec;
      expect(spec.name).toBe(agent.name);
      expect(spec.label).toBe(agent.label);
      expect(spec.permissionMode).toBe(agent.mode);
      expect(spec.observer).toEqual(["observer"]);
      expect(spec.description.length).toBeGreaterThan(0);
      if (agent.color) expect(spec.avatar).toEqual({ shape: agent.shape, color: agent.color });
      expect(agent.module.default.startsWith("You are the {{NAME}}")).toBe(true);
    }
  });

  test("the agents a step reads a result from declare its shape and cannot edit", () => {
    for (const module of [provisioner, discover]) {
      expect(module.spec.outputSchema.type).toBe("object");
      expect(module.spec.tools).toContain("StructuredOutput");
      expect(module.spec.disallowedTools).toEqual(expect.arrayContaining(["Edit", "Write"]));
    }
  });
});
