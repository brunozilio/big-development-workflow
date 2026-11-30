export type Source = {
  label: string;
  path: string;
  field?: string;
  lines?: string;
};

export const SOURCES: Source[] = [
  { label: "package.json scripts", path: "package.json", field: "scripts" },
  { label: "Cargo.toml", path: "Cargo.toml" },
  { label: ".cargo/config.toml", path: ".cargo/config.toml" },
  { label: "Makefile", path: "Makefile" },
  { label: "justfile", path: "justfile" },
  { label: "CI run steps", path: ".github/workflows", lines: "run:" },
];
