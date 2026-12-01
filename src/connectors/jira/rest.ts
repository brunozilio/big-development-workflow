import { ActionError, type Response, classify, fail, isObject, json, send } from "sdk/connectors/index.ts";
import type { Api } from "./api.ts";
import { markdownToAdf, richText } from "./markdown.ts";

type Args = Record<string, any>;
type Query = Record<string, unknown>;
type Route = (api: Api, args: Args) => unknown;

const DENIED =
  "Jira refused the service account. Check the email and the API token, that the token has not expired and has the scopes read:jira-work and write:jira-work, and that the account can access the space.";

export const restBase = (api: Api) => `${String(api.ctx.config.rest_gateway).replace(/\/+$/, "")}/${api.cloud}`;

const part = (value: unknown) => encodeURIComponent(String(value ?? ""));

function queryText(query: Query): string {
  const pairs = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([name, value]) => `${part(name)}=${part(Array.isArray(value) ? value.join(",") : value)}`);
  return pairs.length === 0 ? "" : `?${pairs.join("&")}`;
}

function described(answer: Response): string {
  const found = json(answer);
  const listed = Array.isArray(found?.errorMessages) ? found.errorMessages.filter((one) => typeof one === "string") : [];
  const fields = isObject(found?.errors) ? Object.entries(found.errors).map(([name, value]) => `${name}: ${value}`) : [];
  const told = [...listed, ...fields].join("; ");
  return told !== "" ? told : [...answer.body.slice(0, 1000)].slice(0, 500).join("");
}

export function restError(answer: Response): ActionError {
  const kind = classify(answer.status, answer.headers ?? {}, Math.floor(Date.now() / 1000)) ?? "permanent";
  if (kind === "auth") return new ActionError("auth", `${DENIED} (${answer.status}: ${described(answer)})`);
  return new ActionError(kind, `Jira answered ${answer.status}: ${described(answer)}`);
}

export function rest(api: Api, method: string, path: string, query: Query = {}, body?: unknown) {
  const headers: Record<string, string> = { authorization: api.token, accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  const url = `${restBase(api)}/rest/api/3/${path}${queryText(query)}`;
  const request = body === undefined ? { method, url, headers } : { method, url, headers, body: JSON.stringify(body) };
  const answer = send(api.ctx, request);
  if (answer.status >= 400 || answer.status < 200) throw restError(answer);
  return json(answer);
}

const issuePath = (args: Args) => `issue/${part(args.issueIdOrKey)}`;

const adfOf = (value: unknown) => (typeof value === "string" ? markdownToAdf(value) : value);

const CUSTOM = /^customfield_\d+$/;

function richFields(api: Api, args: Args, given: Args): string[] {
  const wanted = Object.keys(given).filter((key) => CUSTOM.test(key) && typeof given[key] === "string");
  if (wanted.length === 0) return [];
  const meta = rest(api, "GET", `${issuePath(args)}/editmeta`);
  const fields = isObject(meta?.fields) ? meta.fields : {};
  return wanted.filter((key) => richText(fields[key]));
}

function withAdf(api: Api, args: Args): Args {
  const given: Args = isObject(args.fields) ? { ...args.fields } : {};
  for (const key of ["description", "environment", ...richFields(api, args, given)]) if (key in given) given[key] = adfOf(given[key]);
  return given;
}

function created(api: Api, args: Args) {
  const fields: Args = { ...(isObject(args.additional_fields) ? args.additional_fields : {}) };
  fields.project = { key: args.projectKey };
  fields.summary = args.summary;
  fields.issuetype = { name: args.issueType };
  if (typeof args.description === "string" && args.description.trim() !== "") fields.description = markdownToAdf(args.description);
  if (typeof args.parent === "string" && args.parent !== "") fields.parent = { key: args.parent };
  if (Array.isArray(args.labels) && args.labels.length > 0) fields.labels = args.labels;
  return rest(api, "POST", "issue", {}, { fields });
}

function searched(api: Api, args: Args) {
  const body: Args = { jql: args.jql, fields: args.fields, maxResults: args.maxResults };
  if (typeof args.nextPageToken === "string" && args.nextPageToken !== "") body.nextPageToken = args.nextPageToken;
  if (typeof args.expand === "string" && args.expand !== "") body.expand = args.expand;
  return rest(api, "POST", "search/jql", {}, body);
}

function linked(api: Api, args: Args) {
  const body = { type: { name: args.type }, inwardIssue: { key: args.inwardIssue }, outwardIssue: { key: args.outwardIssue } };
  rest(api, "POST", "issueLink", {}, body);
  return { inwardIssue: args.inwardIssue, outwardIssue: args.outwardIssue, type: args.type };
}

const TOOLS: Record<string, Route> = {
  getJiraIssue: (api, args) => rest(api, "GET", issuePath(args), { fields: args.fields, expand: args.expand }),
  searchJiraIssuesUsingJql: searched,
  createJiraIssue: created,
  editJiraIssue: (api, args) => rest(api, "PUT", issuePath(args), { returnIssue: "true" }, { fields: withAdf(api, args) }),
  createIssueLink: linked,
  transitionJiraIssue: (api, args) => rest(api, "POST", `${issuePath(args)}/transitions`, {}, { transition: { id: String(args.transitionId) } }),
  listJiraIssueComments: (api, args) => rest(api, "GET", `${issuePath(args)}/comment`, { orderBy: args.orderBy, maxResults: args.maxResults }),
  addOrEditJiraIssueComment: (api, args) => rest(api, "POST", `${issuePath(args)}/comment`, {}, { body: markdownToAdf(String(args.commentBody ?? "")) }),
};

const projectPath = (inputs: Args) => `project/${part(inputs.projectIdOrKey)}`;

const typesPath = (inputs: Args) => `issue/createmeta/${part(inputs.projectIdOrKey)}/issuetypes`;

const READS: Record<string, Route> = {
  listJiraProjects: (api, inputs) => rest(api, "GET", "project/search", { startAt: inputs.startAt, maxResults: inputs.maxResults, query: inputs.query }),
  listJiraIssueTransitions: (api, inputs) => rest(api, "GET", `${issuePath(inputs)}/transitions`),
  listJiraStatuses: (api, inputs) => ({ values: rest(api, "GET", `${projectPath(inputs)}/statuses`) }),
  listJiraProjectIssueTypesMetadata: (api, inputs) => rest(api, "GET", typesPath(inputs), { startAt: inputs.startAt, maxResults: inputs.maxResults }),
  getJiraIssueTypeMetaWithFields: (api, inputs) =>
    rest(api, "GET", `${typesPath(inputs)}/${part(inputs.issueTypeId)}`, { startAt: inputs.startAt, maxResults: inputs.maxResults }),
};

const routeOf = (routes: Record<string, Route>, name: unknown): Route | undefined =>
  typeof name === "string" && Object.prototype.hasOwnProperty.call(routes, name) ? routes[name] : undefined;

export function restTool(api: Api, name: string, args: Args) {
  if (name === "discover") return {};
  if (name === "executeRead") {
    const read = routeOf(READS, args.name);
    return read === undefined ? fail("permanent", `the Jira REST API has no read ${String(args.name)}`) : read(api, isObject(args.inputs) ? args.inputs : {});
  }
  const route = routeOf(TOOLS, name);
  return route === undefined ? fail("permanent", `the Jira REST API has no ${name}`) : route(api, args);
}
