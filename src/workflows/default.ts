import { workflow, on } from "sdk";
import { plan, ticket, cases, gate, bootstrap, develop, checks, readyPr, review, ci, merge, promotePr, manualTests, accept } from "../steps/index.js";
import { branches } from "../branches.ts";
import { pullRequest } from "../output.ts";
import { reconcileWith } from "../reconcile.js";
import { planTecnico } from "../plan-prompts.js";
import { AGUARDANDO_ACEITE, CONCLUIDO, DELIVERY_STATUSES, DESENVOLVIMENTO_IN, DESENVOLVIMENTO_OUT, NOVA_DEMANDA, PRONTO_DELIVERY, REF_NEGOCIO_IN, REF_NEGOCIO_OUT, REF_TECNICO_IN, REF_TECNICO_OUT, TESTE_IN } from "../delivery-statuses.js";

export default workflow({
  schema_version: 1,
  reconcile: reconcileWith({ status: null }),
  name: "entrega",
  default: true,
  accepts: ["issue", "text"],
  output: pullRequest,
  messages: { related: ["application.id", "files"] },
  triggers: [on("tracker.issue.created")],
  branches,
  statuses: DELIVERY_STATUSES,
  steps: [
    ticket({ status: NOVA_DEMANDA, doneStatus: REF_NEGOCIO_IN, createStatus: NOVA_DEMANDA }),
    plan({ id: "plan-negocio", agent: "planner", status: REF_NEGOCIO_IN, doneStatus: REF_NEGOCIO_OUT }),
    plan({
      id: "plan-tecnico",
      agent: "planner",
      status: REF_TECNICO_IN,
      doneStatus: REF_TECNICO_OUT,
      prompt: planTecnico,
    }),
    cases({ id: "cases", agent: "tester", status: REF_TECNICO_OUT, doneStatus: PRONTO_DELIVERY }),
    gate({ id: "pronto-delivery", status: PRONTO_DELIVERY }),
    bootstrap({ id: "bootstrap", status: DESENVOLVIMENTO_IN }),
    develop({
      id: "develop",
      agent: "developer",
      status: DESENVOLVIMENTO_IN,
      sources: { bootstrap: "bootstrap" },
    }),
    checks({ id: "checks", agent: "verifier", tester: false, onFail: "develop", retries: 3, sources: { bootstrap: "bootstrap" } }),
    readyPr({ id: "ready-pr", sources: { pr: "bootstrap" } }),
    review({
      id: "review-feature",
      agent: false,
      sources: { pr: "bootstrap" },
      onChanges: "develop",
      status: DESENVOLVIMENTO_IN,
    }),
    ci({ id: "ci-develop", pipeline: "develop.yaml", onFail: "develop", retries: 3, sources: { pr: "bootstrap" } }),
    merge({ id: "merge-feature", method: "squash", sources: { pr: "bootstrap" } }),
    promotePr({ id: "promote-pr", base: "release", head: "develop" }),
    review({
      id: "review-release",
      agent: false,
      sources: { pr: "promote-pr" },
      onChanges: "develop",
    }),
    merge({ id: "merge-release", method: "merge", sources: { pr: "promote-pr" } }),
    ci({ id: "ci-release", pipeline: "release.yaml", ref: "release", onFail: "develop", retries: 3 }),
    gate({ id: "desenvolvimento-out", status: DESENVOLVIMENTO_OUT, doneStatus: TESTE_IN }),
    manualTests({ id: "manual-tests", status: TESTE_IN, onFail: "develop", defectType: "Defeito" }),
    accept({ id: "accept", status: AGUARDANDO_ACEITE, doneStatus: CONCLUIDO, onReject: "develop" }),
  ],
});