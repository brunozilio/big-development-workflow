import { statusResolver } from "sdk";
import { bindingOf } from "sdk/bindings.js";
import { sourcesOf } from "workflows/steps/context.js";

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
  return Boolean(application.id) && !found.connection && !boundTracker(item);
}

function boundTracker(item) {
  return bindingOf(statusObject(statusObject(item).application), "tracker");
}

function statusSource(scope) {
  return sourcesOf({ item: statusObject(scope.item) }, "issue")[0];
}

function statusOptions(scope) {
  const item = statusObject(scope.item);
  const connection = item.connection ?? statusSource(scope)?.connection ?? boundTracker(item)?.connection;
  return connection ? { connection } : { optional: true };
}

export function keyPrefix(key) {
  const found = /^([A-Za-z][A-Za-z0-9_]*)-\d+$/.exec(String(key));
  return found ? found[1] : null;
}

async function soleProject(scope, options) {
  try {
    const listed = await scope.call("tracker", "projects", {}, options);
    const keys = (Array.isArray(listed) ? listed : []).map((entry) => statusObject(entry).key ?? statusObject(entry).id).filter(Boolean);
    return keys.length === 1 ? keys[0] : null;
  } catch {
    return null;
  }
}

async function statusProject(scope, issue, found, options) {
  const item = statusObject(scope.item);
  const known = found.project ?? (issue ? keyPrefix(issue) : null) ?? item.project ?? boundTracker(item)?.value;
  return known ?? (await soleProject(scope, options));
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
  return provided ? String(provided) : (statusSource(scope)?.subject ?? null);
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
  const options = statusOptions(scope);
  const issue = statusIssue(scope);
  if (!issue && untracked(scope.item)) return null;
  const found = issue ? await quietStatus(() => scope.call("tracker", "issue", { issue }, options)) : {};
  const type = found.type ?? null;
  const fixed = type ? statusByType(wanted, type) : null;
  if (fixed) return fixed;
  if (typeof wanted.category !== "string") return null;
  const project = await statusProject(scope, issue, found, options);
  if (!project) return null;
  const schema = await quietStatus(() => scope.call("tracker", "schema", { project }, options));
  const types = Array.isArray(schema.types) ? schema.types.map(plain) : [];
  const kind = types.find((entry) => sameStatus(entry.name, type)) ?? types.find((entry) => sameStatus(entry.name, schema.default)) ?? types[0];
  const statuses = Array.isArray(statusObject(kind).statuses) ? kind.statuses : [];
  const current = statuses.map(plain).find((status) => status.category === wanted.category && sameStatus(status.name, found.status));
  return current ? current.name : statusIn(statuses, wanted.category);
}

statusResolver(trackerStatus);
