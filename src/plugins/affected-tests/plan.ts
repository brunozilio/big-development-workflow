export type Run = { command: string; folder: string; env?: Record<string, string> };

export type Look = { exists(path: string): boolean; read(path: string): string | null };

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

function pieces(path: string) {
  const folder = parent(path);
  const name = path.slice(folder.length + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? null : { folder, stem: name.slice(0, dot), extension: name.slice(dot + 1) };
}

export function packageName(manifest: string): string | null {
  let inPackage = false;
  for (const raw of manifest.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) inPackage = line === "[package]";
    else if (inPackage) {
      const name = /^name\s*=\s*["']([A-Za-z0-9_-]+)["']\s*(#.*)?$/.exec(line);
      if (name !== null) return name[1];
    }
  }
  return null;
}

function rust(folder: string, project: string, look: Look): Run | null {
  for (let at = folder; under(at, project); at = parent(at)) {
    const manifest = look.read(`${at}/Cargo.toml`);
    const name = manifest === null ? null : packageName(manifest);
    if (name !== null) {
      return { command: `cargo test -q -p ${name}`, folder: at, env: { CARGO_TARGET_DIR: `${project}/target/agent-tests` } };
    }
  }
  return null;
}

function python(path: string, folder: string, stem: string, project: string, look: Look): Run | null {
  const named = `test_${stem}.py`;
  const candidates = stem.startsWith("test_") ? [path] : [`${folder}/${named}`, `${folder}/tests/${named}`, `${project}/tests/${named}`];
  const found = candidates.find((candidate) => look.exists(candidate));
  return found === undefined ? null : { command: `python -m pytest -q ${quoted(found)}`, folder: project };
}

function javascript(path: string, folder: string, stem: string, extension: string, project: string, look: Look): Run | null {
  const isTest = stem.endsWith(".test") || stem.endsWith(".spec");
  const candidates = isTest ? [path] : [`${folder}/${stem}.test.${extension}`, `${folder}/${stem}.spec.${extension}`];
  const found = candidates.find((candidate) => look.exists(candidate));
  if (found === undefined || !look.exists(`${project}/package.json`)) return null;
  return { command: `npm test --silent -- ${quoted(found)}`, folder: project };
}

export function testsFor(path: string, project: string, look: Look): Run | null {
  const parts = under(path, project) ? pieces(path) : null;
  if (parts === null) return null;
  const { folder, stem, extension } = parts;
  switch (extension) {
    case "rs":
      return rust(folder, project, look);
    case "go":
      return { command: "go test .", folder };
    case "py":
      return python(path, folder, stem, project, look);
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
    case "mjs":
      return javascript(path, folder, stem, extension, project, look);
    default:
      return null;
  }
}
