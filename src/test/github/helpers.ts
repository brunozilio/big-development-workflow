import { type Creds, FakeHttp, type Loaded, checkedCall, connector, creds as connectorCreds } from "../connector.ts";
import { sections } from "../config.ts";

export { FakeHttp, sections };

export const creds = (): Creds => connectorCreds("ght", { repos: ["acme/app"] });

export const github = (http: FakeHttp = new FakeHttp()): Promise<Loaded> => connector("github", { http, creds: creds() });

export async function call(http: FakeHttp, action: string, args: Record<string, unknown> = {}, key = "k") {
  return checkedCall(await github(http), action, args, { creds: creds(), key });
}

export const marker = (key: string) => `<!-- ${sections.connectors.marker}:${key} -->`;

export const marked = (body: string, key: string) => (key === "" ? body : `${body}\n\n${marker(key)}`);

export const carries = (body: string, key: string) => key !== "" && body.includes(marker(key));

export const bodyOf = (http: FakeHttp, index: number) => JSON.parse(http.sent[index].body ?? "null");

export const pull = (state: string, merged_at: string | null) => ({
  number: 7,
  state,
  merged_at,
  html_url: "https://github.com/acme/app/pull/7",
  title: "T",
  head: { ref: "big/x", sha: "abc", repo: { full_name: "acme/app" } },
  base: { ref: "main" },
  merge_commit_sha: "m1",
});

export const reposPage = (from: number, count: number) =>
  Array.from({ length: count }, (_, at) => {
    const n = from + at;
    return { id: n, full_name: `acme/r${n}`, name: `r${n}`, private: n % 2 === 0, html_url: `https://github.com/acme/r${n}`, default_branch: "main" };
  });

export const base64 = (text: string) => Buffer.from(text).toString("base64");
