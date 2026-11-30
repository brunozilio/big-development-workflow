import { describe, expect, test } from "bun:test";

import { changes, code, pipelines, quality, security, securityStatus, tests, tracker } from "../catalog.ts";
import { PICKS } from "../picks.ts";

const CATALOGS = { tracker, code, pipelines, changes, tests, security, quality };

describe("the development catalog the connectors of this repository declare", () => {
  test("every action is named after its capability, describes itself and carries a profile", () => {
    for (const [capability, listed] of Object.entries(CATALOGS)) {
      for (const action of listed()) {
        expect(action.name.startsWith(`${capability}.`)).toBe(true);
        expect(Array.isArray(action.effects) && action.effects.length > 0).toBe(true);
        if (!action.name.endsWith(".options")) expect(action.description ?? "").not.toBe("");
      }
    }
    expect(securityStatus().name).toBe("security.status");
  });

  test("the code catalog keeps the git hosting actions of the platform and adds the pull request ones", () => {
    const names = code().map((action) => action.name);
    expect(names).toContain("code.git_credentials");
    expect(names).toContain("code.repos");
    expect(names).toContain("code.branches");
    expect(names).toContain("code.open_pull_request");
    expect(code().find((action) => action.name === "code.git_credentials")?.secret).toBe(true);
  });

  test("the pull request and the issue carry the reference the reconciliation reads", () => {
    expect(code().find((action) => action.name === "code.pull_request")?.reference?.kind).toBe("pull_request");
    expect(tracker().find((action) => action.name === "tracker.create_issue")?.reference?.kind).toBe("issue");
    expect(pipelines().find((action) => action.name === "pipelines.run")?.reference?.kind).toBe("run");
  });

  test("each pick says how it looks and what its source is called", () => {
    expect(PICKS.map((pick) => pick.key)).toEqual(["issue", "pull", "branch"]);
    for (const pick of PICKS) expect(pick.icon).toBeTruthy();
    const label = (key: string) => {
      const becomes = PICKS.find((pick) => pick.key === key)?.becomes;
      return typeof becomes === "object" ? becomes.label : null;
    };
    expect(label("issue")).toEqual({ en: "Issue", es: "Incidencia", pt: "Issue" });
    expect(label("pull")).toBe("Pull request");
  });
});
