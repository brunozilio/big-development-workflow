import { authorized, idAt, send, textAt } from "sdk/connectors/index.ts";
import { type Api, tool } from "./api.ts";
import { restBase } from "./rest.ts";

const MOST = 3;
const MOST_DATA = Math.floor((5 * 1024 * 1024 * 4) / 3);
const KINDS: [RegExp, string][] = [
  [/^iVBORw0KGgo/, "image/png"],
  [/^\/9j\//, "image/jpeg"],
  [/^R0lGOD/, "image/gif"],
  [/^UklGR/, "image/webp"],
];

const imageName = (name: string) => /\.(png|jpe?g|gif|webp)$/i.test(name);

function declared(file): boolean {
  const mime = typeof file?.mimeType === "string" ? file.mimeType.toLowerCase() : "";
  return mime === "image/png" || mime === "image/jpeg" || mime === "image/jpg" || mime === "image/gif" || mime === "image/webp" || imageName(textAt(file, "/filename"));
}

function sniffed(data: string): string | null {
  if (data === "" || data.length > MOST_DATA) return null;
  return KINDS.find(([pattern]) => pattern.test(data))?.[1] ?? null;
}

export function fileMeta(file) {
  return {
    id: idAt(file, "/id"),
    name: textAt(file, "/filename"),
    url: textAt(file, "/content"),
    mime: file?.mimeType ?? null,
    size: file?.size ?? null,
    picture: null,
  };
}

function contentUrl(api: Api, file): string {
  const given = textAt(file, "/content");
  if (given.startsWith("http://") || given.startsWith("https://")) return given;
  const id = idAt(file, "/id");
  return id === "" ? "" : `${restBase(api)}/rest/api/3/attachment/content/${encodeURIComponent(id)}`;
}

function linkOf(value, depth = 0): string {
  if (depth > 4 || value === null || typeof value !== "object") return "";
  for (const key of ["downloadUrl", "url"]) {
    const found = value[key];
    if (typeof found === "string" && /^https?:\/\//.test(found)) return found;
  }
  for (const inner of Object.values(value)) {
    const found = linkOf(inner, depth + 1);
    if (found !== "") return found;
  }
  return "";
}

function fetched(api: Api, url: string, auth: boolean): string {
  if (url === "") return "";
  const headers = auth ? { ...authorized(api.token), accept: "*/*" } : { accept: "*/*" };
  const answer = send(api.ctx, { method: "GET", url, headers, binary: true });
  return answer.status === 200 ? (answer.base64 ?? "") : "";
}

function granted(api: Api, id: string): string {
  const inputs = { attachmentId: id };
  try {
    return linkOf(tool(api, "executeRead", { name: "downloadJiraIssueAttachment", inputs }));
  } catch {
    return linkOf(tool(api, "downloadJiraIssueAttachment", inputs));
  }
}

function signed(api: Api, file): string {
  if (api.rest) return "";
  const id = idAt(file, "/id");
  if (id === "") return "";
  try {
    return fetched(api, granted(api, id), false);
  } catch {
    return "";
  }
}

function bytes(api: Api, file): string {
  const got = signed(api, file);
  if (got !== "") return got;
  try {
    return fetched(api, contentUrl(api, file), true);
  } catch {
    return "";
  }
}

export function withPictures(api: Api, files: any[]) {
  let left = MOST;
  return files.map((file) => {
    const shown = fileMeta(file);
    if (left <= 0 || !declared(file)) return shown;
    const data = bytes(api, file);
    const media = sniffed(data);
    if (media === null) return shown;
    left -= 1;
    return { ...shown, picture: { media_type: media, data } };
  });
}
