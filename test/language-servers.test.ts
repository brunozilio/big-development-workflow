import { expect, test } from "bun:test";

import { shippedServers } from "./tool.ts";

test("the shipped servers come from content with their recipes", async () => {
  const specs = (await shippedServers()).map(({ spec }) => spec);
  expect(specs.map((spec) => spec.name)).toEqual(["clangd", "gopls", "pyright", "rust-analyzer", "typescript"]);
  for (const spec of specs) {
    expect(typeof spec.command).toBe("string");
    expect(Object.keys(spec.extensionToLanguage).length).toBeGreaterThan(0);
    expect(spec.install).toBeDefined();
  }
  const rust = specs.find((spec) => spec.name === "rust-analyzer");
  expect(rust?.extensionToLanguage[".rs"]).toBe("rust");
  const mac = (rust?.install as any)?.download?.platforms?.["macos-aarch64"];
  expect(mac.url.endsWith("/rust-analyzer-aarch64-apple-darwin.gz")).toBe(true);
  expect(mac.sha256).toHaveLength(64);
});

test("each server file exports one spec and no two share a name", async () => {
  const shipped = await shippedServers();
  for (const { file, spec } of shipped) expect(file).toBe(`${spec.name}.ts`);
  expect(new Set(shipped.map(({ spec }) => spec.name)).size).toBe(shipped.length);
});
