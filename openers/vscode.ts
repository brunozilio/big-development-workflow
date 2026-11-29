export const name = "VS Code";

const SCHEME = "vscode";

type Folder = { name: string; path: string };

export function escaped(path: string): string {
  const text = path.replace(/\\/g, "/");
  const rooted = text.startsWith("/") ? text : `/${text}`;
  const kept = /[A-Za-z0-9/\-_.~:]/;
  return [...rooted]
    .map((char) => {
      if (kept.test(char)) return char;
      const code = char.charCodeAt(0);
      return code < 128 ? `%${code.toString(16).toUpperCase().padStart(2, "0")}` : encodeURIComponent(char);
    })
    .join("");
}

const url = (path: string) => `${SCHEME}://file${escaped(path)}`;

export function file({ path, line, column }: { path: string; line: number; column: number }) {
  return { url: `${url(path)}:${Math.max(1, line)}:${Math.max(1, column)}` };
}

export function folders({ folders, workspace }: { folders: Folder[]; workspace: string }) {
  if (folders.length === 1) return { url: url(folders[0].path) };
  const listed = folders.map((folder) => ({ name: folder.name, path: folder.path }));
  const path = `${workspace}.code-workspace`;
  return { url: url(path), write: { path, text: JSON.stringify({ folders: listed, settings: {} }, null, 2) } };
}
