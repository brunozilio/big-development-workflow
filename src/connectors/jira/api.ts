import { type Creds, type Language, NO_PROJECT, blocked, fail, messages as sdkMessages, optionalText, pick, setting } from "sdk/connectors/index.ts";
import { restTool } from "./rest.ts";

export const NO_SITE = "Reconnect Jira and choose the site.";
export const NO_TENANT = "No Jira site was found at this address. Use the address of the site, for example https://acme.atlassian.net.";

export const messages = ({ language }: { language: Language }): Record<string, string> => ({
  ...sdkMessages({ language }),
  [NO_SITE]: pick(language, NO_SITE, "Vuelve a conectar Jira y elige el sitio.", "Reconecte o Jira e escolha o site."),
  [NO_TENANT]: pick(
    language,
    NO_TENANT,
    "No se encontró el sitio de Jira en esta dirección. Usa la dirección del sitio, por ejemplo https://acme.atlassian.net.",
    "O site do Jira não foi encontrado nesse endereço. Use o endereço do site, por exemplo https://acme.atlassian.net.",
  ),
});

export const DEFAULT_FLAG_FIELD = "customfield_10021";

export type Api = {
  ctx: any;
  token: string;
  cloud: string;
  site: string;
  flagField: string;
  project?: string;
};

export const siteUrl = (site: string) => site.trim().replace(/\/+$/, "");

export function apiOf(ctx, creds: Creds): Api {
  const cloud = setting(creds, "cloud_id") ?? blocked(NO_SITE);
  return {
    ctx,
    token: creds.token,
    cloud,
    site: siteUrl(setting(creds, "site_url") ?? ""),
    flagField: setting(creds, "flag_field") ?? DEFAULT_FLAG_FIELD,
    project: setting(creds, "project"),
  };
}

export function siteApi(ctx, token: string, cloud: string, site = ""): Api {
  return { ctx, token, cloud, site: siteUrl(site), flagField: DEFAULT_FLAG_FIELD };
}

export function raw(api: Api, name: string, args: Record<string, unknown>) {
  return restTool(api, name, args);
}

export function tool(api: Api, name: string, args: Record<string, unknown>) {
  return raw(api, name, { ...args, cloudId: api.cloud });
}

export function search(api: Api, jql: string, fields: string[], token?: string) {
  const args: Record<string, unknown> = { jql, fields, maxResults: 100, view: "full", responseContentFormat: "markdown" };
  if (token !== undefined) args.nextPageToken = token;
  return tool(api, "searchJiraIssuesUsingJql", args);
}

export function jqlText(text: string): string {
  return [...text]
    .map((c) => (/[\p{L}\p{N}]/u.test(c) || c === " " ? c : " "))
    .join("")
    .split(/\s+/)
    .filter((word) => word !== "")
    .join(" ");
}

export function jqlKey(key: string): string {
  const valid = key !== "" && /^[A-Za-z0-9_-]+$/.test(key);
  return valid ? key : fail("permanent", `${JSON.stringify(key)} is not a project or issue key`);
}

export function projectOf(api: Api, args: Record<string, unknown>): string {
  const project = optionalText(args, "project") ?? api.project;
  return jqlKey(project ?? blocked(NO_PROJECT));
}

export const browse = (api: Api, key: string) => (api.site === "" ? "" : `${api.site}/browse/${key}`);