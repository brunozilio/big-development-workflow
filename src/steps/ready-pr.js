import { step, markdown } from "sdk";
import { eachOf, effects, object } from "workflows/steps/context.js";
import { change } from "../blocks.js";
import { codeOptions, pullRequestsOf, targetFields } from "./context.js";

async function readyOne(ctx, opts, entry) {
  await ctx.call("code", "update_pull_request", { pr: entry.pr, draft: false }, effects(codeOptions(opts, entry)));
  const known = object(await ctx.call("code", "pull_request", { pr: entry.pr }, effects(codeOptions(opts, entry))));
  return { ...targetFields(entry), pr: entry.pr, draft: known.draft === true, url: known.url ?? entry.url };
}

export default step({
  name: "ready-pr",
  label: "Ready for review",
  icon: "sPr",
  requires: "code",
  doing: "Publishing pull request",
  view: (s) => (Array.isArray(s.prs) ? s.prs : s.pr ? [s] : []).filter((entry) => entry.pr).map((entry) => change(entry.pr)),
  async run(ctx, opts) {
    const prs = pullRequestsOf(ctx, opts);
    if (prs.length === 0) return ctx.fail({ error: "there is no pull request to publish" });
    const updated = await eachOf(ctx, prs, (branch, entry) => readyOne(branch, opts, entry));
    const first = updated[0];
    return ctx.pass(updated.length > 1 ? { ...first, prs: updated } : first);
  },
});