import { ActionError } from "sdk/connectors/index.ts";
import { payload } from "sdk/connectors/mcp.ts";

export const TOOLS = [
  "getAccessibleAtlassianResources",
  "atlassianUserInfo",
  "getJiraIssue",
  "listJiraIssueComments",
  "searchJiraIssuesUsingJql",
  "createJiraIssue",
  "editJiraIssue",
  "createIssueLink",
  "transitionJiraIssue",
  "addOrEditJiraIssueComment",
  "discover",
  "executeRead",
  "executeWrite",
  "executeDestructive",
];

const SITELESS = ["getAccessibleAtlassianResources", "atlassianUserInfo", "discover"];

const OPERATIONS = [
  "listJiraIssueTransitions",
  "listJiraProjects",
  "listJiraStatuses",
  "listJiraProjectIssueTypesMetadata",
  "getJiraIssueTypeMetaWithFields",
];

export type ToolCall = { tool: string; args: Record<string, any>; url: string; token: string };

const structured = (value: unknown) => value !== null && typeof value === "object";

const toolFailure = (text: string) => new ActionError("permanent", `the tool failed: ${text}`);

export function toolValue(result: { content?: { text?: string }[]; structuredContent?: unknown }): unknown {
  const texts = (result.content ?? []).map((part) => part.text).filter((text): text is string => typeof text === "string");
  const text = texts.join("\n");
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    const found = payload(result.structuredContent);
    if (structured(found)) return found;
  }
  const joined = payload(text);
  if (structured(joined)) return joined;
  return texts.map((part) => payload(part)).find(structured) ?? text;
}

export class AtlassianV2 {
  readonly calls: ToolCall[] = [];
  private answers: unknown[];
  private structured = false;
  private operations = [...OPERATIONS];

  constructor(answers: unknown[]) {
    this.answers = [...answers];
  }

  static structured(answers: unknown[]): AtlassianV2 {
    const fake = new AtlassianV2(answers);
    fake.structured = true;
    return fake;
  }

  knowing(operations: string[]): AtlassianV2 {
    this.operations = [...operations];
    return this;
  }

  readonly mcp = (name: string, args: Record<string, any>): unknown => {
    if (name !== "mcp.call") throw new ActionError("permanent", `the jira fake offers no ${name}`);
    return this.call(String(args.tool ?? ""), args.arguments ?? {}, String(args.url ?? ""), String(args.token ?? ""));
  };

  private call(tool: string, args: Record<string, any>, url: string, token: string): unknown {
    this.calls.push({ tool, args, url, token });
    if (!TOOLS.includes(tool)) throw new ActionError("permanent", `tools/call was refused: Unknown tool: ${tool}`);
    if (!SITELESS.includes(tool) && (typeof args.cloudId !== "string" || args.cloudId === "")) throw toolFailure("cloudId is required");
    const operation = typeof args.name === "string" ? args.name : "";
    if (tool.startsWith("execute") && !this.operations.includes(operation)) {
      throw toolFailure(`Unknown operation "${operation}". Call discover to find operation names.`);
    }
    if (this.answers.length === 0) throw toolFailure("no scripted answer left");
    const found = this.answers.shift();
    if (this.structured) return toolValue({ content: [{ text: "ok" }], structuredContent: found });
    return toolValue({ content: [{ text: typeof found === "string" ? found : JSON.stringify(found) }] });
  }
}

export const session = (answers: unknown[]) => new AtlassianV2(answers);

export const structuredSession = (answers: unknown[]) => AtlassianV2.structured(answers);
