export { transitionArgs } from "./statuses.js";

const block = (type, fields) => Object.freeze({ type, ...fields });

export const issue = (ref, options) => block("issue", { key: String(ref ?? ""), capability: (options && options.capability) || "tracker", comment: true });
const changeOf = (ref, options) => ({ change: ref, capability: (options && options.capability) || "code" });
export const change = (ref, options) => block("change", changeOf(ref, options));
export const review = (ref, options) =>
  block("review", options && options.session ? { ...changeOf(ref, options), session: options.session } : changeOf(ref, options));
export const pipeline = (run, options) => block("pipeline", { run: String(run ?? ""), capability: (options && options.capability) || "pipelines", gate: null });
export const merge = (ref, methods, options) => block("merge", { ...changeOf(ref, options), methods: methods || [] });
export const findingList = (fields) => block("findings", { capability: "security", ...(fields || {}) });
export const qualityReport = (fields) => block("quality", { capability: "quality", ...(fields || {}) });
export const testCases = (list, options) =>
  block("cases", {
    cases: Array.isArray(list) ? list : [],
    session: (options && options.session) || null,
    approve: (options && options.approve) || null,
    changes: (options && options.changes) || null,
  });
export const stages = (list) => block("stages", { stages: Array.isArray(list) ? list : [] });
export const tasks = (list, options) => {
  const chosen = options || {};
  return block("tasks", {
    tasks: Array.isArray(list) ? list : [],
    kinds: chosen.kinds || [],
    locked: Boolean(chosen.locked),
    environment: chosen.environment || null,
    owners: Array.isArray(chosen.owners) ? chosen.owners : [],
  });
};
