import { idempotencyLabel } from "sdk/connectors/index.ts";

import { FakeHttp, type Loaded, checkedCall, connector, creds } from "../connector.ts";
import { session } from "./fake.ts";

export const BASIC = "Basic Ym90QHNlcnZpY2VhY2NvdW50LmF0bGFzc2lhbi5jb206dDE=";
export const API = "https://api.atlassian.com/ex/jira/cloud1/rest/api/3";
export const NO_SITE = "Reconnect Jira and choose the site.";
export const NO_PROJECT = "Choose the project.";
export const DEFAULT_FLAG_FIELD = "customfield_10021";

export const CREDS = creds(BASIC, { cloud_id: "cloud1", site_url: "https://acme.atlassian.net/", project: "BIG" });

export async function jira(http: FakeHttp = new FakeHttp()): Promise<Loaded> {
  return connector("jira", { mcp: session([]).mcp, http, creds: CREDS });
}

export async function call(http: FakeHttp, action: string, args: Record<string, unknown>, key = "") {
  return checkedCall(await jira(http), action, args, { key });
}

export async function label(key: string): Promise<string> {
  return idempotencyLabel((await jira()).ctx, key);
}