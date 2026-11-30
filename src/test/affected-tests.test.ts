import { afterAll, expect, test } from "bun:test";

import { afterWrite, spec } from "../plugins/affected-tests.ts";
import { packageName, testsFor } from "../plugins/affected-tests/plan.ts";
import { fsOf, project, removeProjects } from "./tool.ts";

afterAll(removeProjects);

function planned(files: Record<string, string>, path: string) {
  return testsFor(path, "/repo", { exists: (at) => at in files, read: (at) => files[at] ?? null });
}

test("a Rust file runs its crate's tests in a target of their own", () => {
  const files = {
    "/repo/Cargo.toml": '[workspace]\nmembers = ["crates/*"]\n',
    "/repo/crates/core/Cargo.toml": '[package]\nname = "core-lib"\nversion = "1.0.0"\n[dependencies]\nname = "x"\n',
  };
  expect(planned(files, "/repo/crates/core/src/parse/mod.rs")).toEqual({
    command: "cargo test -q -p core-lib",
    folder: "/repo/crates/core",
    env: { CARGO_TARGET_DIR: "/repo/target/agent-tests" },
  });
  expect(planned({ "/Cargo.toml": '[package]\nname = "above"\n' }, "/repo/src/a.rs")).toBeNull();
  expect(planned({ "/repo/Cargo.toml": '[workspace]\n' }, "/repo/src/a.rs")).toBeNull();
});

test("a package name that is not a plain name is not put in a command", () => {
  expect(packageName('[package]\nname = "a; rm -rf /"\n')).toBeNull();
  expect(packageName('[package]\nname="a-b_c"')).toBe("a-b_c");
  expect(packageName('[lib]\nname = "x"\n[package]\nversion = "1"\n')).toBeNull();
});

test("Python and JavaScript files run the test file beside them", () => {
  const files = { "/repo/tests/test_parser.py": "", "/repo/package.json": "{}", "/repo/src/cart.test.ts": "" };
  const command = (path: string) => planned(files, path)?.command;
  expect(command("/repo/app/parser.py")).toBe("python -m pytest -q '/repo/tests/test_parser.py'");
  expect(command("/repo/tests/test_parser.py")).toBe("python -m pytest -q '/repo/tests/test_parser.py'");
  expect(command("/repo/src/cart.ts")).toBe("npm test --silent -- '/repo/src/cart.test.ts'");
  expect(command("/repo/src/cart.test.ts")).toBe("npm test --silent -- '/repo/src/cart.test.ts'");
  expect(planned(files, "/repo/app/other.py")).toBeNull();
  expect(planned(files, "/repo/README.md")).toBeNull();
  expect(planned({ "/repo/src/cart.test.ts": "" }, "/repo/src/cart.ts")).toBeNull();
});

test("a quote in a path stays inside the command's argument", () => {
  const files = { "/repo/it's/a.test.js": "", "/repo/package.json": "{}" };
  expect(planned(files, "/repo/it's/a.js")?.command).toBe(`npm test --silent -- '/repo/it'\\''s/a.test.js'`);
});

test("a Go file tests its package and a file outside the project runs nothing", () => {
  expect(planned({}, "/repo/pkg/store/db.go")).toEqual({ command: "go test .", folder: "/repo/pkg/store" });
  expect(planned({}, "/repository/db.go")).toBeNull();
  expect(planned({}, "/elsewhere/x.go")).toBeNull();
});

test("after a write the plugin asks for the run, unless the setting is off", async () => {
  const workspace = await project(null, { "pkg/db.go": "package pkg\n" });
  const ctx = (settings: Record<string, unknown>) => ({ cwd: workspace.cwd, fs: fsOf(workspace), settings });
  const event = { path: `${workspace.cwd}/pkg/db.go` };
  expect(afterWrite(event, ctx({}))).toEqual({ run: { command: "go test .", folder: `${workspace.cwd}/pkg` } });
  expect(afterWrite(event, ctx({ affectedTests: [{ value: true, owners: true }, { value: false, owners: false }] }))).toBeNull();
  expect(afterWrite({ path: `${workspace.cwd}/README.md` }, ctx({}))).toBeNull();
  expect(spec.settings?.map((section) => section.key)).toEqual(["affectedTests"]);
});
