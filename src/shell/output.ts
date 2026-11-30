import type { ShellOutput } from "sdk/shell.ts";

export const output: ShellOutput = {
  schema_version: 1,
  plain_env: { CARGO_TERM_COLOR: "never", CARGO_TERM_PROGRESS_WHEN: "never", PY_COLORS: "0" },
  wrappers: ["npx", "bunx", "pnpm exec", "pnpm dlx", "uv run", "poetry run", "pdm run", "bundle exec", "python -m", "python3 -m"],
  filters: [
    {
      name: "cargo",
      commands: ["cargo"],
      hides: "passing tests, progress, build steps, repeated warnings",
      noise: [
        "^(Compiling |Checking |Documenting |Downloaded |Downloading |Fresh |Blocking waiting for file lock|Updating crates\\.io index|Updating git repository)",
        "^test (.* )?\\.\\.\\. ok$",
        "^PASS \\[",
      ],
      repeats: { what: "warning", heading: "^warning(: |\\[)", place: "^\\s*--> (.*)$" },
    },
    {
      name: "javascript",
      commands: ["npm", "pnpm", "yarn", "bun", "jest", "vitest"],
      hides: "passing tests, progress",
      noise: ["^(✓ |√ |✔ |PASS )", "^Progress: resolved", "^\\+{4,}$"],
    },
    {
      name: "python",
      commands: ["pytest", "py.test", "pip", "pip3", "uv pip"],
      hides: "passing tests, progress, build steps",
      noise: [
        "::.*\\sPASSED(\\s|$)",
        "(^|\\s)PASSED\\s.*::",
        "^\\S+\\.py\\s+[.s]+\\s*\\[[^\\[]*%\\]$",
        "^(Requirement already satisfied:|Collecting |Downloading |Using cached |Obtaining dependency information)",
      ],
    },
    {
      name: "go test",
      commands: ["go test"],
      hides: "passing tests, progress",
      noise: ["^(=== RUN |=== PAUSE |=== CONT |--- PASS: )"],
    },
  ],
};
