import { describe, expect, test } from "bun:test";

import { provider as github } from "../connectors/github/index.ts";
import { provider as jira } from "../connectors/jira/index.ts";

const config = { client_id: "c", device_endpoint: "d", token_endpoint: "t", scopes: "" };
const labelOf = (provider: (input?: unknown, ctx?: unknown) => any, name: string) => (provider(undefined, { config }).actions ?? []).find((action: any) => action.name === name)?.label;

describe("how the development connectors name their calls", () => {
  test("an issue call is named by its issue key and a new issue by its title", () => {
    expect(labelOf(jira, "tracker.comment")).toBe("{issue}");
    expect(labelOf(jira, "tracker.create_issue")).toBe("{title}");
    expect(labelOf(jira, "tracker.search")).toBeUndefined();
  });

  test("a new pull request is named by its title", () => {
    expect(labelOf(github, "code.open_pull_request")).toBe("{title}");
    expect(labelOf(github, "code.merge")).toBeUndefined();
  });
});
