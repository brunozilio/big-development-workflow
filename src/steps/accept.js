import { step, markdown, actions, form } from "sdk";
import { defined, object, waitOptions } from "workflows/steps/context.js";

const ACCEPT = "accept";
const REJECT = "reject";

export default step({
  name: "accept",
  label: "Acceptance",
  icon: "sReview",
  gate: true,
  doing: "Waiting for acceptance",
  view: (s) => (s.accepted === true ? [markdown("Accepted.")] : s.reason ? [markdown(s.reason)] : []),
  async run(ctx, opts) {
    const view = [
      markdown("Confirm that the story meets the acceptance criteria and can be closed."),
      actions([
        { id: ACCEPT, label: "Accept", icon: "check", variant: "primary" },
        { id: REJECT, label: "Send back to development", icon: "left", variant: "danger" },
      ]),
    ];
    if (opts.prompt) view.unshift(markdown(String(opts.prompt)));
    for (;;) {
      const answer = await ctx.waitHuman(view, waitOptions(opts));
      if (answer.action === ACCEPT) return ctx.pass({ accepted: true, by: answer.by ?? null });
      if (answer.action === REJECT) {
        const back = opts.onReject ?? "develop";
        const values = object(answer.values);
        const reason = String(values.reason ?? values.body ?? "").trim();
        return ctx.goto(back, defined({ reason: reason || "acceptance rejected", accepted: false }));
      }
      if (opts.form) {
        const fields = [{ name: "reason", label: "Reason", kind: "textarea" }];
        const withForm = [...view, form(fields, { title: "Why it is not accepted", submit: "Send back" })];
        const written = await ctx.waitHuman(withForm, waitOptions(opts));
        const reason = String(object(written.values).reason ?? "").trim();
        if (reason) return ctx.goto(opts.onReject ?? "develop", { reason, accepted: false });
      }
    }
  },
});