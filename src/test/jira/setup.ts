import { idempotencyLabel } from "sdk/connectors/index.ts";

import { type Creds, type Loaded, checkedCall, connector, creds } from "../connector.ts";
import { AtlassianV2 } from "./fake.ts";

export const SERVER = "https://mcp.atlassian.com/v2/mcp";
export const NO_SITE = "Reconnect Jira and choose the site.";
export const NO_PROJECT = "Choose the project.";
export const NO_SITES =
  "No Jira site was found in this Atlassian account. Check that the account has access to Jira and connect again.";
export const DEFAULT_FLAG_FIELD = "customfield_10021";

export const CREDS: Creds = creds("at", { cloud_id: "cloud1", site_url: "https://acme.atlassian.net/", project: "BIG" });

export const realSites = () => [
  {
    id: "0aeb9d87-1111",
    url: "https://minhaempresa.atlassian.net",
    name: "minhaempresa",
    scopes: ["read:jira-work", "write:jira-work"],
    avatarUrl: "https://a/x.png",
  },
];

export const jira = (fake: AtlassianV2 = new AtlassianV2([])): Promise<Loaded> => connector("jira", { mcp: fake.mcp, creds: CREDS });

export async function call(fake: AtlassianV2, action: string, args: Record<string, unknown>, key = "") {
  return checkedCall(await jira(fake), action, args, { key });
}

export async function label(key: string): Promise<string> {
  return idempotencyLabel((await jira()).ctx, key);
}
