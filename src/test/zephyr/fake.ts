import { ActionError } from "sdk/connectors/index.ts";

import { type Creds, FakeHttp, type Loaded, checkedCall, connector, creds } from "../connector.ts";
import { toolValue } from "../jira/fake.ts";

export const SERVER = "https://zephyr.mcp.smartbear.com/mcp";

export type Called = [string, any];

export class ZephyrMcp {
  private answers = new Map<string, unknown[]>();
  private sent: { url: string; token: string; tool: string; arguments: any }[] = [];

  answer(tool: string, found: unknown): ZephyrMcp {
    this.answers.set(tool, [...(this.answers.get(tool) ?? []), found]);
    return this;
  }

  calls(): Called[] {
    return this.sent.map((call) => [call.tool, call.arguments]);
  }

  reached(): { url: string; token: string }[] {
    return this.sent.map(({ url, token }) => ({ url, token }));
  }

  readonly mcp = (name: string, args: Record<string, any>): unknown => {
    if (name !== "mcp.call") throw new ActionError("permanent", `the zephyr fake offers no ${name}`);
    const tool = String(args.tool ?? "");
    this.sent.push({ url: String(args.url ?? ""), token: String(args.token ?? ""), tool, arguments: args.arguments ?? {} });
    const queued = this.answers.get(tool) ?? [];
    if (queued.length === 0) throw new ActionError("permanent", `the tool failed: no answer for ${tool}`);
    const found = queued.shift();
    return toolValue({ content: [{ text: JSON.stringify(found) }], structuredContent: found });
  };
}

export const mcpCreds = (settings: Record<string, unknown>): Creds => creds("zt", settings);

export const restCreds = (settings: Record<string, unknown>): Creds => creds(`{"token":"zt"}`, settings);

export const zephyr = (options: { mcp?: ZephyrMcp; http?: FakeHttp; creds?: Creds; oauth?: (name: string, args: any) => unknown } = {}): Promise<Loaded> =>
  connector("zephyr", { mcp: options.mcp?.mcp, http: options.http, creds: options.creds ?? mcpCreds({ project: "BIG" }), oauth: options.oauth });

export async function call(mcp: ZephyrMcp, action: string, args: Record<string, unknown>) {
  return checkedCall(await zephyr({ mcp }), action, args, { key: "k1" });
}

export async function plain(mcp: ZephyrMcp, settings: Record<string, unknown>, action: string, args: Record<string, unknown>, key = "") {
  return (await zephyr({ mcp, creds: mcpCreds(settings) })).call(action, args, { key });
}

export const noMore = (field: string) => ({ values: [], [field]: null, limit: 50, isLast: true });
