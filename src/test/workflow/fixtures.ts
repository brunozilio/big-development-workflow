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

export const CASES_APPROVE = `
import { workflow } from "sdk";
import { cases, checks } from "../steps/index.js";
export default workflow({
  name: "casos-aprovados",
  steps: [cases({ agent: "tester", project: "T" }), checks({ commands: [], tester: "tester", project: "T" })],
});
`;

export const CASES_THEN_CHECKS = `
import { workflow } from "sdk";
import { cases, checks } from "../steps/index.js";
export default workflow({
  name: "casos",
  steps: [cases({ approve: "auto", project: "T" }), checks({ commands: [], tester: "tester", project: "T" })],
});
`;

export const ONLY_DEVELOP = `
import { workflow } from "sdk";
import { develop } from "../steps/index.js";
export default workflow({
  name: "so-develop",
  steps: [develop({ agent: "developer" })],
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

export const WITH_PROVISION = `
import { workflow } from "sdk";
import { plan, ticket, bootstrap, develop, checks, provision, merge } from "../steps/index.js";
export default workflow({
  name: "com-infra",
  statuses: ["A fazer", "Fazendo", "Feito"],
  steps: [
    plan({ agent: "planner" }),
    ticket({ subtasks: true }),
    bootstrap(),
    develop({ agent: "developer", sources: { bootstrap: "bootstrap" } }),
    checks({ sources: { bootstrap: "bootstrap" }, tester: false, onFail: "develop", retries: 1 }),
    provision(),
    merge({ sources: { pr: "bootstrap" }, method: "squash" }),
  ],
});
`;

export const WITH_SCAN = `
import { workflow } from "sdk";
import { plan, ticket, bootstrap, develop, checks, quality, security, merge } from "../steps/index.js";
export default workflow({
  name: "com-scan",
  statuses: ["A fazer", "Fazendo", "Feito"],
  steps: [
    plan({ agent: "planner" }),
    ticket(),
    bootstrap(),
    develop({ agent: "developer", sources: { bootstrap: "bootstrap" } }),
    checks({ sources: { bootstrap: "bootstrap" }, onFail: "develop", retries: 1 }),
    quality({ sources: { pr: "bootstrap" } }),
    security({ sources: { pr: "bootstrap" } }),
    merge({ sources: { pr: "bootstrap" }, method: "squash" }),
  ],
});
`;

export const WITH_AGENT_REVIEW = `
import { workflow } from "sdk";
import { plan, ticket, bootstrap, develop, checks, readyPr, review, merge } from "../steps/index.js";
export default workflow({
  name: "com-revisor",
  statuses: ["A fazer", "Fazendo", "Feito"],
  steps: [
    plan({ agent: "planner" }),
    ticket(),
    bootstrap(),
    develop({ agent: "developer", sources: { bootstrap: "bootstrap" } }),
    checks({ sources: { bootstrap: "bootstrap" }, onFail: "develop", retries: 1 }),
    readyPr({ sources: { pr: "bootstrap" } }),
    review({ agent: "reviewer", sources: { pr: "bootstrap" }, onChanges: "develop" }),
    merge({ sources: { pr: "bootstrap" }, method: "squash" }),
  ],
});
`;

export const PLAN_BEFORE_TICKET = `
import { workflow } from "sdk";
import { plan, ticket, bootstrap, develop, checks, readyPr, review, merge } from "../steps/index.js";
export default workflow({
  name: "plano-primeiro",
  statuses: ["A fazer", "Fazendo", "Feito"],
  steps: [
    plan({ agent: "planner" }),
    ticket({ subtasks: true }),
    bootstrap(),
    develop({ agent: "developer", sources: { bootstrap: "bootstrap" }, status: { category: "doing" }, subtaskDoing: { category: "doing" }, subtaskDone: { category: "done" } }),
    checks({ sources: { bootstrap: "bootstrap" }, onFail: "develop", retries: 1 }),
    readyPr({ sources: { pr: "bootstrap" } }),
    review({ agent: false, sources: { pr: "bootstrap" }, onChanges: "develop" }),
    merge({ sources: { pr: "bootstrap" }, method: "squash" }),
  ],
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
