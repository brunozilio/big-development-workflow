import { step, markdown, actions, form } from "sdk";
import { testCases } from "../blocks.js";
import { bdd } from "./cases.js";
import { defined, effects, object, source, waitOptions } from "workflows/steps/context.js";
import { issueOf, planOf, trackerOptions } from "./context.js";
import { kept, proof } from "./e2e.js";

const START = "start_tests";
const PASSED = "passed";
const FAILED = "failed";

const FIELDS = [
  { name: "status", label: "Result", kind: "select", options: [{ value: "passed", label: "Passed" }, { value: "failed", label: "Failed" }] },
  { name: "evidence", label: "Evidence", kind: "textarea", placeholder: "What you observed, logs, screenshots" },
  { name: "files", label: "Attachment paths", placeholder: "paths in the repo workspace, separated by commas" },
];

function casesOf(ctx, opts) {
  const found = source(ctx, opts, "cases");
  return (Array.isArray(found.cases) ? found.cases : []).map(bdd).filter((entry) => entry.title);
}

function attachPaths(text) {
  return String(text ?? "")
    .split(",")
    .map((path) => path.trim())
    .filter(Boolean);
}

async function defectOf(ctx, opts, issue, entry, evidence) {
  const plan = planOf(ctx, opts);
  const options = trackerOptions(ctx, opts);
  const args = defined({
    project: ctx.item.project,
    parent: issue,
    type: opts.defectType ?? "Defeito",
    title: `Defeito: ${entry.title}`,
    description: [`Story: ${plan.title}`, `Case: ${entry.ref ?? entry.title}`, "", evidence].join("\n"),
  });
  return ctx.call("tracker", "create_issue", args, { ...options, optional: true });
}

async function recordCase(ctx, opts, issue, index, entry, values) {
  const status = values.status === PASSED ? PASSED : FAILED;
  const files = attachPaths(values.files);
  const verdict = { case: entry.ref ?? String(index + 1), title: entry.title, kind: entry.kind, status, evidence: values.evidence ?? "", output: "", files };
  const [stored] = await kept(ctx, opts, [verdict]);
  return stored;
}

export default step({
  name: "manual-tests",
  label: "Manual tests",
  icon: "sTest",
  gate: true,
  doing: "Running manual tests",
  view: (s) => {
    if (s.waiting) return [markdown("Press **Start tests** when you are ready to run the scenarios.")];
    if (s.current) return [testCases([s.current], { editable: false })];
    if (Array.isArray(s.results)) return [markdown(s.results.map((r) => `- ${r.case} ${r.title}: ${r.status}`).join("\n"))];
    return [];
  },
  async run(ctx, opts) {
    const cases = casesOf(ctx, opts);
    if (cases.length === 0) return ctx.skip({ reason: "No test cases to run." });
    const issue = issueOf(ctx, opts);
    await ctx.waitHuman(
      [markdown("Run each test scenario and attach the evidence on the screen."), actions([{ id: START, label: "Start tests", icon: "play", variant: "primary" }])],
      waitOptions(opts),
    );
    const results = [];
    for (const [index, entry] of cases.entries()) {
      const view = [
        markdown(`Scenario ${index + 1} of ${cases.length}`),
        testCases([entry], { editable: false }),
        form(FIELDS, { title: entry.title, submit: "Save result" }),
      ];
      const answer = await ctx.waitHuman(view, waitOptions(opts));
      const values = object(answer.values);
      if (!values.status) continue;
      const stored = await recordCase(ctx, opts, issue, index, entry, values);
      results.push(stored);
      if (stored.status === FAILED) {
        const evidence = proof(stored);
        const defect = await defectOf(ctx, opts, issue, entry, evidence);
        if (issue && evidence) {
          await ctx.call("tracker", "comment", { issue, body: evidence }, { ...trackerOptions(ctx, opts), optional: true });
        }
        const back = opts.onFail ?? "develop";
        return ctx.goto(back, defined({ error: `test case failed: ${entry.title}`, results, defect: defect?.ref }));
      }
    }
    const broken = results.some((row) => row.status === FAILED);
    if (broken) return ctx.fail({ results, error: "some manual tests failed" });
    return ctx.pass({ results, issue, notes: `All ${results.length} scenarios passed.` });
  },
});