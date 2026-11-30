import { statusResolver } from "sdk";

function statusObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function plain(value) {
  if (value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

const sameStatus = (left, right) => typeof left === "string" && typeof right === "string" && left.toLowerCase() === right.toLowerCase();

export function transitionArgs(value) {
  if (typeof value === "string") return value ? { status: value } : null;
  const wanted = statusObject(value);
  return typeof wanted.category === "string" ? { category: wanted.category } : null;
}

function untracked(item) {
  const found = statusObject(item);
  const application = statusObject(found.application);
  const bound = statusObject(statusObject(application.bindings).tracker);
  return Boolean(application.id) && !found.connection && !(bound.connection && bound.value);
}

async function quietStatus(work) {
  try {
    return statusObject(await work());
  } catch {
    return {};
  }
}

function statusIssue(scope) {
  const item = statusObject(scope.item);
  if (item.issue) return String(item.issue);
  const provided = scope.provided("issue");
  return provided ? String(provided) : null;
}

function statusByType(wanted, type) {
  const named = Object.entries(statusObject(wanted.byType)).find(([name]) => sameStatus(name, type));
  return named && typeof named[1] === "string" ? named[1] : null;
}

function statusIn(statuses, category) {
  const matching = statuses.map(plain).filter((status) => status.category === category && status.name);
  const chosen = category === "done" ? matching[matching.length - 1] : matching[0];
  return chosen ? chosen.name : null;
}

export async function trackerStatus(scope, value) {
  const wanted = statusObject(value);
  const options = { optional: true };
  const issue = statusIssue(scope);
  if (!issue && untracked(scope.item)) return null;
  const found = issue ? await quietStatus(() => scope.call("tracker", "issue", { issue }, options)) : {};
  const type = found.type ?? null;
  const fixed = type ? statusByType(wanted, type) : null;
  if (fixed) return fixed;
  if (typeof wanted.category !== "string") return null;
  const project = found.project ?? statusObject(scope.item).project;
  const schema = await quietStatus(() => scope.call("tracker", "schema", project ? { project } : {}, options));
  const types = Array.isArray(schema.types) ? schema.types.map(plain) : [];
  const kind = types.find((entry) => sameStatus(entry.name, type)) ?? types.find((entry) => sameStatus(entry.name, schema.default)) ?? types[0];
  return statusIn(Array.isArray(statusObject(kind).statuses) ? kind.statuses : [], wanted.category);
}

statusResolver(trackerStatus);
