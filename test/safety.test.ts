import { expect, test } from "bun:test";

import starting from "../safety/allowed-commands.json";

test("the starting list adds the development commands and runners as plain words", () => {
  expect(starting.schema_version).toBe(1);
  for (const listed of [starting.commands, starting.runners]) {
    expect(listed.length).toBeGreaterThan(0);
    expect(new Set(listed).size).toBe(listed.length);
    for (const entry of listed) expect(entry).toBe(entry.trim().split(/\s+/).join(" "));
  }
  expect(starting.commands).toContain("cargo test");
  expect(starting.runners).toContain("cargo");
  expect(starting.commands.some((command) => command.startsWith("git "))).toBe(false);
  expect(Object.keys(starting).sort()).toEqual(["commands", "runners", "schema_version"]);
});
