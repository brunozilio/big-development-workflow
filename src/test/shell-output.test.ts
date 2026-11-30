import { expect, test } from "bun:test";

import { output } from "../shell/output.ts";

const filter = (name: string) => {
  const found = output.filters.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no filter ${name}`);
  return found;
};

const noise = (name: string, line: string) => filter(name).noise.some((pattern) => new RegExp(pattern, "u").test(line.trim()));

const CASES: Record<string, { hidden: string[]; kept: string[] }> = {
  cargo: {
    hidden: ["Compiling serde v1.0.0", "Checking domain v0.1.0", "test a::b ... ok", "PASS [   0.004s] lite::x", "Updating crates.io index"],
    kept: ["test a::b ... FAILED", "warning: unused variable", "error[E0308]: mismatched types", "test result: ok. 3 passed", "Finished `test` profile"],
  },
  javascript: {
    hidden: ["✓ src/a.test.ts (5 tests) 12ms", "PASS src/b.test.js", "Progress: resolved 12, reused 10", "++++++++"],
    kept: ["✗ adds numbers", "FAIL src/c.test.js", "Packages: +12", "added 3 packages", "+++"],
  },
  python: {
    hidden: [
      "tests/test_a.py::test_one PASSED                [ 10%]",
      "tests/test_a.py ....s...                       [ 50%]",
      "Requirement already satisfied: requests in ./venv",
      "Collecting httpx",
      "[gw0] PASSED tests/test_a.py::test_one",
    ],
    kept: [
      "tests/test_a.py::test_two FAILED                [ 20%]",
      "tests/test_b.py ..F.                            [100%]",
      "E       assert 1 == 2",
      "Successfully installed httpx-0.27.0",
      "=== 3 passed in 0.1s ===",
    ],
  },
  "go test": {
    hidden: ["=== RUN   TestA", "=== PAUSE TestA", "--- PASS: TestA (0.00s)"],
    kept: ["--- FAIL: TestB (0.01s)", "ok  \tpkg\t0.1s", "FAIL\tpkg\t0.2s", "a_test.go:12: want 1"],
  },
};

for (const [name, { hidden, kept }] of Object.entries(CASES)) {
  test(`${name}: progress and passing tests are noise, problems and results are not`, () => {
    for (const line of hidden) expect([line, noise(name, line)]).toEqual([line, true]);
    for (const line of kept) expect([line, noise(name, line)]).toEqual([line, false]);
  });
}

test("a repeated compiler warning is told by its heading and its place", () => {
  const { repeats } = filter("cargo");
  const [heading, place] = [new RegExp(repeats!.heading), new RegExp(repeats!.place)];
  expect(heading.test("warning: unused variable: `a`") && heading.test("warning[E1]: x")).toBe(true);
  expect(heading.test("error: boom") || heading.test("warnings")).toBe(false);
  expect(place.exec("  --> src/a.rs:1:9")?.[1]).toBe("src/a.rs:1:9");
});

test("wrappers and commands are plain words and the plain environment is the toolchains' own", () => {
  for (const entry of [...output.wrappers, ...output.filters.flatMap((found) => found.commands)]) {
    expect(entry).toBe(entry.trim().split(/\s+/).join(" "));
  }
  expect(output.filters.some((found) => found.commands.includes("git"))).toBe(false);
  expect(output.plain_env).toEqual({ CARGO_TERM_COLOR: "never", CARGO_TERM_PROGRESS_WHEN: "never", PY_COLORS: "0" });
});
