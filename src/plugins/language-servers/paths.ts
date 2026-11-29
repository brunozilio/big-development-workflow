export type Server = {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  extensionToLanguage: Record<string, string>;
  rootMarkers: string[];
  root: "closest" | "outermost";
  install?: unknown;
};

const SAFE = /[A-Za-z0-9\/\-._~:]/;

function utf8(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
  }
  return bytes;
}

function decoded(bytes: number[]): string | null {
  let text = "";
  for (let at = 0; at < bytes.length; ) {
    const first = bytes[at];
    const size = first < 0x80 ? 1 : first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 0;
    if (size === 0 || at + size > bytes.length) return null;
    let code = size === 1 ? first : first & (0xff >> (size + 1));
    for (let next = 1; next < size; next += 1) {
      if ((bytes[at + next] & 0xc0) !== 0x80) return null;
      code = (code << 6) | (bytes[at + next] & 63);
    }
    text += String.fromCodePoint(code);
    at += size;
  }
  return text;
}

export function uriOf(path: string): string {
  const text = path.replace(/\\/g, "/");
  let uri = text.startsWith("/") ? "file://" : "file:///";
  for (const byte of utf8(text)) {
    const char = String.fromCharCode(byte);
    uri += byte < 128 && SAFE.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return uri;
}

export function pathOf(uri: string): string | null {
  if (typeof uri !== "string" || !uri.startsWith("file://")) return null;
  const encoded = utf8(uri.slice("file://".length));
  const bytes: number[] = [];
  for (let at = 0; at < encoded.length; ) {
    const hex = String.fromCharCode(...encoded.slice(at + 1, at + 3));
    if (encoded[at] === 37 && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(parseInt(hex, 16));
      at += 3;
    } else {
      bytes.push(encoded[at]);
      at += 1;
    }
  }
  return decoded(bytes);
}

export function isAbsolute(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
}

export function join(base: string, path: string): string {
  if (isAbsolute(path)) return path;
  const trimmed = base.replace(/[\\/]+$/, "");
  return `${trimmed}/${path.replace(/^\.\//, "")}`;
}

export function parent(path: string): string | null {
  const trimmed = path.replace(/[\\/]+$/, "");
  const at = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (at < 0) return null;
  if (at === 0) return trimmed === "/" ? null : "/";
  return trimmed.slice(0, at);
}

export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const at = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return trimmed.slice(at + 1);
}

export function ancestors(path: string): string[] {
  const found: string[] = [];
  for (let at: string | null = path; at !== null; at = parent(at)) found.push(at);
  return found;
}

export function inside(path: string, folder: string): boolean {
  const base = folder.replace(/[\\/]+$/, "");
  return path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}\\`) || base === "";
}

export function relative(path: string, cwd: string): string {
  if (!inside(path, cwd)) return path;
  const base = cwd.replace(/[\\/]+$/, "");
  return path === base ? "" : path.slice(base.length + 1);
}

export function extension(path: string): string | null {
  const name = baseName(path);
  const at = name.lastIndexOf(".");
  return at <= 0 ? null : name.slice(at);
}

export function serverFor<T extends Pick<Server, "extensionToLanguage">>(file: string, servers: T[]): { server: T; language: string } | null {
  const found = extension(file);
  if (found === null) return null;
  for (const server of servers) {
    const language = server.extensionToLanguage[found];
    if (typeof language === "string") return { server, language };
  }
  return null;
}

export function unhandled(file: string): string {
  const found = extension(file);
  const kind = found === null ? baseName(file) : `${found} files`;
  return `No language server handles ${kind}.`;
}

export function rootFor(file: string, markers: string[], cwd: string, exists: (path: string) => boolean): string {
  const within = inside(file, cwd);
  const folder = parent(file) ?? file;
  for (const dir of ancestors(folder)) {
    if (within && !inside(dir, cwd)) break;
    if (markers.some((marker) => exists(join(dir, marker)))) return dir;
  }
  return within ? cwd : folder;
}

export function rootOf(file: string, server: Pick<Server, "root" | "rootMarkers">, cwd: string, exists: (path: string) => boolean): string {
  if (server.root === "outermost" && inside(file, cwd)) {
    const marked = ancestors(parent(file) ?? file)
      .filter((dir) => inside(dir, cwd))
      .filter((dir) => server.rootMarkers.some((marker) => exists(join(dir, marker))));
    if (marked.length > 0) return marked[marked.length - 1];
  }
  return rootFor(file, server.rootMarkers, cwd, exists);
}

export function lines(text: string): string[] {
  const split = text.split("\n");
  if (split.length > 0 && split[split.length - 1] === "") split.pop();
  return split.map((line) => line.replace(/\r$/, ""));
}
