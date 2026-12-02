import { step, markdown } from "sdk";
import { defined, effects, gitOf, object, tail, writableOf } from "workflows/steps/context.js";
import { branchOf, codeOptions, codeTargets, issueOf, planOf, repoOf } from "./context.js";

async function ensureBranch(ctx, opts, repository, head, base) {
  const checkout = `git fetch origin ${base} && git checkout -B ${head} origin/${base}`;
  const result = await ctx.exec(checkout, defined({ repository: repository.id, retry: opts.retry }));
  if (result.code !== 0) {
    const local = await ctx.exec(`git checkout -b ${head}`, defined({ repository: repository.id, retry: opts.retry }));
    if (local.code !== 0) throw new Error(tail(result.output) || `could not create branch ${head}`);
  }
  return { repository: repository.id, head, base };
}

async function draftPull(ctx, opts, target, head, title, body) {
  const args = defined({ head, base: opts.base ?? gitOf(ctx, target.id).base ?? "develop", repo: repoOf(target), title, body, draft: true });
  const made = await ctx.call("code", "open_pull_request", args, effects(codeOptions(opts, target)));
  return { pr: made.ref, url: made.url ?? null, head, base: args.base };
}

export default step({
  name: "bootstrap",
  label: "Branch",
  icon: "sCode",
  requires: "code",
  doing: "Preparing branch",
  view: (s) => (s.head ? [markdown(`Branch **${s.head}**${s.pr ? ` · draft PR opened` : ""}`)] : []),
  async run(ctx, opts) {
    const issue = issueOf(ctx, opts);
    const plan = planOf(ctx, opts);
    const head = opts.branch ?? branchOf(ctx, opts) ?? issue;
    if (!head) return ctx.fail({ error: "the story has no issue key to name the branch" });
    const targets = opts.repositories === false ? codeTargets(ctx, opts) : writableOf(ctx).length > 0 ? writableOf(ctx) : codeTargets(ctx, opts);
    if (targets.length === 0) return ctx.fail({ error: "no repository of the application has a code connection" });
    const title = opts.title ?? (issue ? `${issue} - ${plan.title}` : plan.title);
    const body = issue ? `Issue: ${issue}\n\n${plan.story || plan.text || ""}` : plan.story || plan.text || "";
    const base = opts.base ?? gitOf(ctx, targets[0].id).base ?? "develop";
    let prepared;
    try {
      prepared = await Promise.all(targets.map((target) => ensureBranch(ctx, opts, target, head, base)));
    } catch (error) {
      return ctx.fail({ error: String(error.message ?? error) });
    }
    const opened = [];
    for (const target of targets) {
      opened.push(await draftPull(ctx, { ...opts, branch: head, base }, target, head, title, body));
    }
    const first = object(opened[0]);
    return ctx.pass(
      defined({
        branch: head,
        head,
        base: first.base,
        title,
        pr: first.pr,
        url: first.url,
        prs: opened,
        repositories: prepared.filter(Boolean),
      }),
    );
  },
});