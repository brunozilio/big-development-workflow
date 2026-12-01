import { drawn, native } from "./native/parts.ts";
import { casesNodes } from "./native/cases.ts";
import { findingsNodes } from "./native/findings.ts";
import { qualityNodes } from "./native/quality.ts";
import { stagesNodes, tasksNodes } from "./native/release.ts";

export { transitionArgs } from "./statuses.js";

const block = (type, fields) => Object.freeze({ type, ...fields });

export const issue = (ref, options) => {
  const key = String(ref ?? "");
  return block("issue", { key, capability: (options && options.capability) || "tracker", comment: true, ...drawn("tracker.view", { issue: key }) });
};
const changeOf = (ref, options) => ({ change: ref, capability: (options && options.capability) || "code" });
const prOf = (ref) => String((ref && typeof ref === "object" ? ref.ref : ref) ?? "");
export const change = (ref, options) => block("change", { ...changeOf(ref, options), ...drawn("code.view", { pr: prOf(ref), as: "change" }) });
export const review = (ref, options) => {
  const session = options && options.session ? { session: options.session } : {};
  return block("review", { ...changeOf(ref, options), ...session, ...drawn("code.view", { pr: prOf(ref), as: "review", ...session }) });
};
export const pipeline = (run, options) => {
  const ref = String(run ?? "");
  return block("pipeline", { run: ref, capability: (options && options.capability) || "pipelines", gate: null, ...drawn("pipelines.view", { run: ref }) });
};
export const merge = (ref, methods, options) =>
  block("merge", { ...changeOf(ref, options), methods: methods || [], ...drawn("code.view", { pr: prOf(ref), as: "merge", methods: methods || [] }) });
export const findingList = (fields) => {
  const given = fields || {};
  const findings = Array.isArray(given.findings) ? given.findings : [];
  const editable = given.triage === true || typeof given.triage === "string";
  const draw = () => findingsNodes({ project: given.project ?? "", scannedAt: given.scannedAt ?? null, url: given.url ?? null, triage: typeof given.triage === "string" ? given.triage : null, findings, editable });
  return block("findings", { capability: "security", ...given, ...native(draw) });
};
export const qualityReport = (fields) => {
  const given = fields || {};
  const { report, project, branch } = given;
  const draw = () => qualityNodes({ project: project ?? "", branch: branch ?? "", analyzedAt: given.analyzedAt ?? null, url: given.url ?? null, report });
  return block("quality", { capability: "quality", ...given, ...native(draw) });
};
export const testCases = (list, options) => {
  const chosen = options || {};
  const fields = { cases: Array.isArray(list) ? list : [], session: chosen.session || null, approve: chosen.approve || null, changes: chosen.changes || null };
  return block("cases", { ...fields, ...native(() => casesNodes(fields)) });
};
export const stages = (list) => {
  const all = Array.isArray(list) ? list : [];
  return block("stages", { stages: all, ...native(() => stagesNodes(all)) });
};
export const tasks = (list, options) => {
  const chosen = options || {};
  const fields = {
    tasks: Array.isArray(list) ? list : [],
    kinds: chosen.kinds || [],
    locked: Boolean(chosen.locked),
    environment: chosen.environment || null,
    owners: Array.isArray(chosen.owners) ? chosen.owners : [],
  };
  return block("tasks", { ...fields, ...native(() => tasksNodes(fields)) });
};
