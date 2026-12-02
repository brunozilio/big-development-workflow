import { type Json, type Loaded, load } from "./harness.ts";

export const STEPS = [
  "ticket",
  "plan-negocio",
  "plan-tecnico",
  "cases",
  "pronto-delivery",
  "bootstrap",
  "develop",
  "checks",
  "ready-pr",
  "review-feature",
  "ci-develop",
  "merge-feature",
  "promote-pr",
  "review-release",
  "merge-release",
  "ci-release",
  "desenvolvimento-out",
  "manual-tests",
  "accept",
];

export const SHIPPED_STEPS = [
  "ticket",
  "plan",
  "gate",
  "bootstrap",
  "ready-pr",
  "promote-pr",
  "manual-tests",
  "accept",
  "cases",
  "develop",
  "checks",
  "pr",
  "ci",
  "quality",
  "review",
  "provision",
  "merge",
  "release",
  "security",
];

export const PROVIDERS = [
  "jira",
  "github",
  "aws",
  "atlassian",
  "gitlab",
  "bitbucket",
  "amazon",
  "zephyr",
  "smartbear",
  "sonar",
  "veracode",
  "snyk",
];

export const CUSTOM = `
import { workflow, step, markdown, actions } from "sdk";
import { plan, develop, checks } from "../steps/index.js";

const qa = step({
  name: "qa",
  view: (s) => [markdown(s.notes ?? "")],
  async run(ctx) {
    const answer = await ctx.waitHuman([markdown("Teste manual"), actions(["ok", "falhou"])]);
    return answer.action === "ok" ? ctx.pass({ notes: "ok" }) : ctx.fail({ notes: "falhou" });
  },
});

export default workflow({
  name: "rapido",
  statuses: ["Backlog", "Em curso", "Pronto"],
  async run(ctx, item) {
    await ctx.status("Backlog");
    if (!item.labels.includes("hotfix")) await plan(ctx, { agent: "planner" });
    await ctx.status("Em curso");
    await develop(ctx, { agent: "developer", branch: "feature/x" });
    const [checked, scan] = await ctx.all([
      (branch) => checks(branch, { commands: ["make test"] }),
      (branch) => branch.child("varredura", { ref: item.branch }),
    ]);
    const first = await ctx.race([ctx.event("tracker.status.changed", { to: "Cancelado" }), (branch) => qa(branch)]);
    if (first.kind === "event") return ctx.cancel("cancelado no tracker");
    await ctx.status("Pronto");
    return { scan, checks: checked.data.output, qa: first.value.data.notes };
  },
});
`;

export const onlyCi = (patience: number) => `
import { workflow } from "sdk";
import { ci } from "../steps/index.js";
export default workflow({
  name: "so-ci",
  async run(ctx) {
    const done = await ci(ctx, { ref: "big/x", patience: ${patience} });
    return { outcome: done.outcome, state: done.data.state };
  },
});
`;

export const VERIFIED_CHECKS = `
import { workflow } from "sdk";
import { checks } from "../steps/index.js";
export default workflow({
  name: "so-checks",
  async run(ctx) {
    try {
      await checks(ctx, { commands: [], agent: "verifier" });
      return { outcome: "passed" };
    } catch (error) {
      return { outcome: "failed", error: error.outcome.data.error };
    }
  },
});
`;

export const CASES_THEN_CHECKS = `
import { workflow } from "sdk";
import { cases, checks } from "../steps/index.js";
export default workflow({
  name: "casos",
  steps: [cases({ approve: "auto" }), checks({ commands: [], tester: "tester" })],
});
`;

export const ONLY_TICKET = `
import { workflow } from "sdk";
import { ticket } from "../steps/index.js";
export default workflow({
  name: "so-ticket",
  async run(ctx) {
    const done = await ticket(ctx, {});
    return { outcome: done.outcome, data: done.data };
  },
});
`;

export const ONLY_PR = `
import { workflow } from "sdk";
import { pr } from "../steps/index.js";
export default workflow({
  name: "so-pr",
  async run(ctx) {
    const done = await pr(ctx, {});
    return { outcome: done.outcome, data: done.data };
  },
});
`;

export const defaultWorkflow = (): Promise<Loaded> => load("workflows/default.ts");

export const pullRequestWorkflow = (): Promise<Loaded> => load("workflows/pull-request.ts");

export async function stepView(step: string, state: Json): Promise<Json> {
  return (await defaultWorkflow()).view(step, state);
}
