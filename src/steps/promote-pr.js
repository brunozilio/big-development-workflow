import { step, markdown } from "sdk";
import { eachOf, defined, effects, object, source } from "workflows/steps/context.js";
import { change } from "../blocks.js";
import { codeOptions, codeTargets, issueOf, planOf, repoOf, targetFields } from "./context.js";

function titled(plan, issue, version) {
  const lead = version ? `Release ${version}` : "Release";
  return issue ? `${lead}: ${issue} · ${plan.title}` : `${lead}: ${plan.title}`;
}

async function openOne(ctx, opts, target) {
  const merged = source(ctx, opts, "merge");
  const version = opts.version ?? object(ctx.output("merge")).sha?.slice(0, 7);
  const issue = issueOf(ctx, opts);
  const plan = planOf(ctx, opts);
  const head = opts.head ?? "develop";
  const base = opts.base ?? "release";
  const title = opts.title ?? titled(plan, issue, version);
  const body = opts.body ?? `Promotion of ${issue ?? "the story"} into ${base}.`;
  const args = defined({ head, base, repo: repoOf(target), title, body, draft: opts.draft === true });
  const made = await ctx.call("code", "open_pull_request", args, effects(codeOptions(opts, target)));
  return { ...targetFields(target), pr: made.ref, url: made.url ?? null, head, base, title: made.title ?? title };
}

export default step({
  name: "promote-pr",
  label: "Promote",
  icon: "sPr",
  requires: "code",
  doing: "Opening promote pull request",
  delivers: { schema_version: 1, kind: "pull_request", url: "url", done: { sent: true } },
  view: (s) => (Array.isArray(s.prs) ? s.prs : s.pr ? [s] : []).filter((entry) => entry.pr).map((entry) => markdown(`# ${entry.title ?? "Promote"}\n\n${entry.base ?? ""} ← ${entry.head ?? ""}`)),
  async run(ctx, opts) {
    const targets = codeTargets(ctx, opts);
    if (targets.length === 0) return ctx.fail({ error: "no repository of the application has a code connection" });
    const prs = await eachOf(ctx, targets, (branch, target) => openOne(branch, opts, target));
    const first = prs[0];
    return ctx.pass(targets.length > 1 ? { ...first, prs } : first);
  },
});