import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export const DEV = resolve(import.meta.dir, "../..");
export const SDK = join(DEV, "../node_modules/@brunozilio/sdk/content");
export const RUNTIME = "sdk/index.js";

const OUTSIDE = ["node_modules/", "test/", ".git/"];

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

export function origin(path: string): string | null {
  if (!OUTSIDE.some((prefix) => path.startsWith(prefix)) && isFile(join(DEV, path))) return join(DEV, path);
  if (isFile(join(SDK, path))) return join(SDK, path);
  return null;
}

export function text(path: string): string | null {
  const found = origin(path);
  return found === null ? null : readFileSync(found, "utf8");
}

export function builtin(path: string): string {
  const found = text(path);
  if (found === null) throw new Error(`${path} is not built in`);
  return found;
}

function walk(root: string, prefix: string): string[] {
  const folder = join(root, prefix);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return [];
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => `${prefix}${name}`)
    .filter((path) => isFile(join(root, path)));
}

export function files(prefix: string): string[] {
  const dev = OUTSIDE.some((outside) => prefix.startsWith(outside)) ? [] : walk(DEV, prefix);
  return [...new Set([...dev, ...walk(SDK, prefix)])].sort();
}

function relative(from: string, spec: string): string {
  const parts = from.split("/");
  parts.pop();
  for (const part of spec.split("/")) {
    if (part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

export function resolveSpec(from: string, spec: string): string {
  if (spec.startsWith("./") || spec.startsWith("../")) return relative(from, spec);
  return spec.endsWith(".js") ? spec : `${spec}/index.js`;
}

type Pair = [string, string];

function braced(line: string, keyword: string): { pairs: Pair[]; spec: string } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith(keyword)) return null;
  const after = trimmed.slice(keyword.length).trimStart();
  if (!after.startsWith("{")) return null;
  const close = after.indexOf("}");
  if (close === -1) return null;
  const names = after.slice(1, close);
  const rest = after.slice(close + 1).trim();
  if (!rest.startsWith("from")) return null;
  const spec = rest.slice(4).trim().replace(/;+$/, "").replace(/^"+|"+$/g, "");
  const pairs = names
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "" && !name.startsWith("type "))
    .map((name): Pair => {
      const at = name.indexOf(" as ");
      return at === -1 ? [name, name] : [name.slice(0, at), name.slice(at + 4)];
    });
  return { pairs, spec };
}

function defaulted(line: string): { name: string; spec: string } | null {
  const found = /^import\s+([\p{L}_$][\p{L}\p{N}_$]*)\s+from\s+"([^"]+)";?\s*$/u.exec(line.trim());
  return found === null ? null : { name: found[1], spec: found[2] };
}

function declared(rest: string): string | null {
  const body = rest.startsWith("async ") ? rest.slice(6) : rest;
  const word = ["const ", "function ", "class ", "let "].find((start) => body.startsWith(start));
  if (word === undefined) return null;
  const tail = body.slice(word.length);
  const end = tail.search(/[^\p{L}\p{N}_$]/u);
  return end === -1 ? tail : tail.slice(0, end);
}

class Bundle {
  loaded: string[] = [RUNTIME];
  out = "";

  load(path: string): void {
    if (this.loaded.includes(path)) return;
    this.loaded.push(path);
    this.module(path, builtin(path));
  }

  module(path: string, source: string): void {
    let body = "";
    const names: string[] = [];
    for (const line of source.split(/\r?\n/)) {
      if (line.startsWith("import type ")) continue;
      const imported = braced(line, "import");
      const reexported = imported === null ? braced(line, "export") : null;
      const whole = imported === null && reexported === null ? defaulted(line) : null;
      if (whole !== null) {
        const target = resolveSpec(path, whole.spec);
        this.load(target);
        body += `const ${whole.name} = __m[${JSON.stringify(target)}].default;\n`;
      } else if (imported !== null) {
        const target = resolveSpec(path, imported.spec);
        this.load(target);
        const bindings = imported.pairs.map(([name, alias]) => `${name}: ${alias}`).join(", ");
        body += `const { ${bindings} } = __m[${JSON.stringify(target)}];\n`;
      } else if (reexported !== null) {
        const target = resolveSpec(path, reexported.spec);
        this.load(target);
        for (const [name, alias] of reexported.pairs) body += `__e.${alias} = __m[${JSON.stringify(target)}].${name};\n`;
      } else if (line.startsWith("export default ")) {
        body += `__e.default = ${line.slice("export default ".length)}\n`;
      } else if (line.startsWith("export ")) {
        const rest = line.slice("export ".length);
        const name = declared(rest);
        if (name !== null) names.push(name);
        body += `${rest}\n`;
      } else {
        body += `${line}\n`;
      }
    }
    const exported = names.map((name) => `__e.${name} = ${name};\n`).join("");
    this.out += `__m[${JSON.stringify(path)}] = (() => {\nconst __e = {};\n${body}${exported}return __e;\n})();\n`;
  }
}

export function bundle(path: string, source: string): string {
  const runtime = builtin(RUNTIME);
  const names = runtime
    .split(/\r?\n/)
    .filter((line) => line.startsWith("export "))
    .map((line) => declared(line.slice("export ".length)))
    .filter((name): name is string => name !== null);
  const built = new Bundle();
  built.module(path, source);
  return `${runtime}\nconst __m = {};\n__m[${JSON.stringify(RUNTIME)}] = { ${names.join(", ")} };\n${built.out}`;
}
