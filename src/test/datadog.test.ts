import { expect, test } from "bun:test";

import { ActionError } from "sdk/connectors/index.ts";

import { type Creds, FakeHttp, type Language, connector, creds, failure, guarded } from "./connector.ts";

const US1 = "https://mcp.datadoghq.com/v1/mcp";
const EU1 = "https://mcp.datadoghq.eu/v1/mcp";
const KEYS = `{"api_key":"ak","application_key":"pk"}`;
const NOW = 1000;
const PT: Language = "pt";

type Asked = { name: string; args: Record<string, any> };

class Hosted {
  readonly asked: Asked[] = [];

  constructor(private tools: string[] = ["search_datadog_logs", "get_datadog_trace"], private refused?: ActionError) {}

  readonly answer = (name: string, args: Record<string, any>): unknown => {
    this.asked.push({ name, args });
    if (this.refused !== undefined) throw this.refused;
    if (name === "mcp.tools") return this.tools;
    if (name === "oauth.mcp.begin") return { url: `https://app.datadoghq.eu/oauth2/v1/authorize?state=s1`, state: "s1", verifier: "v1", redirect_uri: "r" };
    if (name === "oauth.mcp.exchange") return { access_token: "at", refresh_token: "rt", expires_at: null, scope: null, client: null, extra: null };
    if (name === "oauth.mcp.refresh") return { access_token: "at2", refresh_token: "rt", expires_at: null, scope: null, client: null, extra: args.grant?.extra ?? null };
    throw new ActionError("permanent", `the datadog fake offers no ${name}`);
  };
}

const datadog = (given: Creds = creds("at"), http: FakeHttp = new FakeHttp(), hosted: Hosted = new Hosted()) =>
  connector("datadog", { http, creds: given, mcp: hosted.answer, oauth: hosted.answer });

test("the person picks the site and an unknown one is refused", async () => {
  const loaded = await datadog();
  const signIn = loaded.module.signIn;
  const fields = signIn.fields({ language: PT }, loaded.ctx);
  expect(fields.map((field: any) => field.name)).toEqual(["site"]);
  expect(fields[0].value).toBe("datadoghq.com");
  expect(fields[0].setting).toBe(true);
  expect(signIn.forFields({ fields: {}, language: PT }, loaded.ctx).state.site).toBe("datadoghq.com");
  const refused = await failure(guarded(() => signIn.forFields({ fields: { site: "ddog-gov.com" }, language: PT }, loaded.ctx)));
  expect(refused.message.startsWith("Use um dos sites")).toBe(true);
  expect(refused.message).toContain("datadoghq.eu");
  const main = loaded.provider();
  const [keys] = loaded.alternatives(PT);
  expect([...main.capabilities, ...keys.capabilities]).toEqual(["mcp", "observability"]);
  expect(main.actions.map((action: any) => action.name)).toEqual(["mcp.tools"]);
  expect(keys.capabilities).toEqual(["observability"]);
  expect(keys.actions).toHaveLength(15);
  expect(keys.actions.every((action: any) => action.name.startsWith("observability."))).toBe(true);
  expect(loaded.presentation(PT).hidden).toBe(false);
  expect(loaded.presentation("en").button).toBe("Continue on Datadog");
});

test("signing in uses the mcp server of the site and the grant refreshes against it", async () => {
  const hosted = new Hosted();
  const loaded = await datadog(creds("at"), new FakeHttp(), hosted);
  const signIn = loaded.module.signIn;
  const { state } = signIn.forFields({ fields: { site: "app.datadoghq.eu" }, language: PT }, loaded.ctx);
  expect(signIn.name({}, loaded.ctx)).toBe("datadog");
  const started = signIn.begin({ state, port: 4321 }, loaded.ctx);
  expect(hosted.asked[0]).toEqual({ name: "oauth.mcp.begin", args: { server: EU1, port: 4321 } });
  const grant = signIn.exchange({ state, authorization: started, code: "c1", now: NOW }, loaded.ctx);
  expect(hosted.asked[1].args).toEqual({ server: EU1, authorization: started, code: "c1", now: NOW });
  expect(grant.extra.resource).toBe(EU1);
  expect(grant.refresh_token).toBe("rt");
  const fresh = signIn.refresh({ state: {}, grant, now: NOW }, loaded.ctx);
  expect(hosted.asked[2]).toEqual({ name: "oauth.mcp.refresh", args: { server: EU1, grant, now: NOW } });
  expect(fresh.access_token).toBe("at2");
});

test("the account points at the site mcp server and lists its tools", async () => {
  const hosted = new Hosted();
  const loaded = await datadog(creds("at"), new FakeHttp(), hosted);
  const [account, ...rest] = await loaded.accounts();
  expect(rest).toHaveLength(0);
  expect(account.label).toBe("Datadog");
  expect(account.settings).toEqual({ url: US1, site: "datadoghq.com", shown: { tools: 2, host: "datadoghq.com" } });
  expect(hosted.asked[0]).toEqual({ name: "mcp.tools", args: { url: US1, token: "at" } });
  const listed = await loaded.call("mcp.tools", {}, { creds: creds("at", account.settings) });
  expect(listed).toEqual([{ name: "search_datadog_logs" }, { name: "get_datadog_trace" }]);
  expect(hosted.asked[1]).toEqual({ name: "mcp.tools", args: { url: US1, token: "at" } });
});

test("a service account enters its keys and is checked against the site rest api", async () => {
  const loaded = await datadog();
  const alternatives = loaded.alternatives(PT);
  expect(alternatives).toHaveLength(1);
  expect(alternatives[0].key).toBe("access_token");
  const spec = alternatives[0].auth;
  expect(spec.kind).toBe("token");
  expect(spec.form).toBe("json");
  expect(spec.fields.map((field: any) => [field.name, field.setting])).toEqual([
    ["site", true],
    ["api_key", false],
    ["application_key", false],
  ]);
  expect(spec.fields[2].help).toContain("Service Accounts");
  expect(spec.fields[2].help).toContain("logs_read_data");
  const http = new FakeHttp().once("GET", "/api/v1/validate", 200, { valid: true }).once("GET", "/api/v1/dashboard", 200, { dashboards: [] });
  const service = await datadog(creds(`{"api_key":" ak ","application_key":"pk"}`, { site: "app.datadoghq.eu" }), http);
  const [account] = await service.accounts();
  expect(account.label).toBe("Datadog EU1");
  expect(account.settings.url).toBeUndefined();
  const sent = http.sent[0];
  expect(sent.url).toBe("https://api.datadoghq.eu/api/v1/validate");
  expect([sent.headers["dd-api-key"], sent.headers["dd-application-key"]]).toEqual(["ak", "pk"]);
  expect(http.sent[1].url).toBe("https://api.datadoghq.eu/api/v1/dashboard?count=1");
  expect(http.sent[1].headers["dd-application-key"]).toBe("pk");
  await failure((await datadog(creds(KEYS, { site: "ddog-gov.com" }))).accounts());
});

test("a wrong key is refused at connect naming which one", async () => {
  const stored = creds(KEYS, { site: "datadoghq.com" });
  const api = new FakeHttp().once("GET", "/api/v1/validate", 403, { errors: ["Forbidden"] });
  const refused = await failure((await datadog(stored, api)).accounts());
  expect(refused.kind).toBe("auth");
  expect(refused.message).toContain("refused the API key");
  expect(api.sent).toHaveLength(1);
  const application = new FakeHttp().once("GET", "/api/v1/validate", 200, { valid: true }).once("GET", "/api/v1/dashboard", 401, { errors: ["Unauthorized"] });
  const loaded = await datadog(stored, application);
  const wrong = await failure(loaded.accounts());
  expect(wrong.kind).toBe("auth");
  expect(wrong.message).toContain("refused the application key");
  const told = loaded.module.messages({ language: PT });
  expect(told[wrong.message].startsWith("O Datadog aceitou a API key mas recusou a application key")).toBe(true);
  expect(loaded.module.messages({ language: "es" })[wrong.message]).toContain("rechazó la application key");
  const down = new FakeHttp().once("GET", "/api/v1/validate", 200, { valid: true }).once("GET", "/api/v1/dashboard", 503, "");
  expect((await failure((await datadog(stored, down)).accounts())).kind).toBe("transient");
});

test("a service account searches logs over rest", async () => {
  const stored = creds(KEYS, { site: "datadoghq.com" });
  const found = { data: [{ id: "l1", attributes: { message: "boom", service: "web" } }], meta: { page: { after: "c2" } } };
  const http = new FakeHttp().once("POST", "/api/v2/logs/events/search", 200, found);
  const args = { query: "service:web", from: "now-1h", limit: 5, indexes: ["main"] };
  expect(await (await datadog(stored, http)).call("observability.search", args)).toEqual({
    items: [{ id: "l1", message: "boom", service: "web" }],
    next: "c2",
  });
  expect(http.sent[0].url).toBe("https://api.datadoghq.com/api/v2/logs/events/search");
  expect(JSON.parse(http.sent[0].body ?? "")).toEqual({
    filter: { query: "service:web", from: "now-1h", to: "now", indexes: ["main"] },
    page: { limit: 5 },
    sort: "-timestamp",
  });
  const spans = new FakeHttp().once("POST", "/api/v2/spans/events/search", 200, { data: [] });
  expect(await (await datadog(stored, spans)).call("observability.trace", { trace: "abc" })).toEqual({ trace: "abc", spans: [], next: "" });
  const body = JSON.parse(spans.sent[0].body ?? "");
  expect(body.data.type).toBe("search_request");
  expect(body.data.attributes.filter.query).toBe("trace_id:abc");
});

test("a metric is queried in epoch seconds from relative moments", async () => {
  const series = { series: [{ metric: "m", scope: "*", expression: "avg:m{*}", pointlist: [[1, 2]] }] };
  const http = new FakeHttp().once("GET", "/api/v1/query", 200, series);
  const answer = await (await datadog(creds(KEYS), http)).call("observability.metric", { query: "avg:m{*}", from: "1700000000", to: "1700003600000" });
  expect(answer.series[0].points).toEqual([[1, 2]]);
  expect(http.sent[0].url).toBe("https://api.datadoghq.com/api/v1/query?from=1700000000&to=1700003600&query=avg%3Am%7B*%7D");
});

test("an oauth connection does not run the rest actions and a service account does", async () => {
  const settings = { site: "datadoghq.com" };
  const http = new FakeHttp().always("POST", "/api/v2/logs/events/search", 200, { data: [], meta: { page: {} } });
  const oauth = await datadog(creds("at", settings), http);
  expect((await failure(oauth.call("observability.search", {}))).message).toContain("not offered");
  const service = await datadog(creds(KEYS, settings), http);
  expect(await service.call("observability.search", {})).toEqual({ items: [], next: "" });
  expect((await failure(service.call("mcp.tools", {}))).message).toContain("not offered");
});

test("an error thrown by the script keeps its class", async () => {
  const refusing = new Hosted([], new ActionError("auth", "the server answered 401: invalid_token"));
  expect((await failure((await datadog(creds("at"), new FakeHttp(), refusing)).accounts())).kind).toBe("auth");
  const unknown = await failure((await datadog(creds("at", { url: "https://x" }))).call("tracker.issue", {}));
  expect(unknown.message).toContain("tracker.issue");
});
