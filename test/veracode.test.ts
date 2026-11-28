import { expect, test } from "bun:test";

import { FakeHttp, type Creds, checkedCall, connector, creds as credsWith, failure } from "./connector.ts";

const GUID = "1f2e3d4c-0000-4000-8000-0123456789ab";
const OTHER = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const NO_PROJECT = "Choose the project.";
const NONCE = "000102030405060708090a0b0c0d0e0f";
const PT = "pt-BR" as any;

async function veracode(http: FakeHttp, given: Creds, millis = 1_700_000_000_000) {
  const loaded = await connector("veracode", { http, creds: given });
  const host = loaded.host;
  const local = host.call.bind(host);
  host.call = (name: string, args: any) => {
    if (name === "clock.millis") return millis;
    if (name === "crypto.random") return NONCE;
    return local(name, args);
  };
  return loaded;
}

const token = { apiId: "vera01ki-abc123", apiKey: "vera01ks-00112233445566778899aabbccddeeff" };

const creds = (settings: Record<string, unknown>) => credsWith(JSON.stringify(token), settings);

async function call(http: FakeHttp, settings: Record<string, unknown>, action: string, args: Record<string, unknown>) {
  return checkedCall(await veracode(http, creds(settings)), action, args);
}

async function refusal(http: FakeHttp, settings: Record<string, unknown>, action: string, args: Record<string, unknown>) {
  return failure((await veracode(http, creds(settings))).call(action, args));
}

const applicationsPage = (listed: [string, string][], total: number) => ({
  _embedded: { applications: listed.map(([guid, name]) => ({ guid, profile: { name } })) },
  page: { total_pages: total },
});

const findingsPage = (findings: unknown[]) => ({ _embedded: { findings }, page: { total_pages: 1 } });

const staticFinding = (id: number, severity: number): any => ({
  issue_id: id,
  scan_type: "STATIC",
  description: '<span>Uses &lt;b&gt; tags &amp; more.</span> <a href="x">See</a>',
  violates_policy: true,
  finding_status: {
    status: "OPEN",
    resolution: "UNRESOLVED",
    resolution_status: "NONE",
    new: true,
    first_found_date: "2024-01-02T03:04:05.000Z",
  },
  finding_details: {
    severity,
    cwe: { id: 89, name: "SQL Injection" },
    file_path: "src/db/query.java",
    file_name: "query.java",
    file_line_number: 42,
    module: "app.war",
  },
});

const scaFinding = (id: number, severity: number): any => ({
  issue_id: id,
  scan_type: "SCA",
  description: "Prototype pollution.",
  violates_policy: false,
  finding_status: { status: "OPEN", resolution_status: "NONE", new: false },
  finding_details: {
    severity,
    component_filename: "lodash-4.17.15.js",
    version: "4.17.15",
    cwe: { id: 1321, name: "Prototype Pollution" },
    cve: { name: "CVE-2020-8203", cvss: 5.8, cvss3: { score: 7.4 } },
  },
});

const everyScan = (http: FakeHttp, statics: unknown[], scas: unknown[]) =>
  http
    .once("GET", "scan_type=STATIC", 200, findingsPage(statics))
    .once("GET", "scan_type=SCA", 200, findingsPage(scas))
    .once("GET", "scan_type=DYNAMIC", 200, findingsPage([]))
    .once("GET", "scan_type=MANUAL", 200, findingsPage([]));

const ids = (found: any[]) => found.map((finding) => finding.id);

test("the provider signs in with an API id, a key and a region", async () => {
  const loaded = await veracode(new FakeHttp(), creds({}));
  const provider = loaded.provider();
  const spec = provider.auth;
  expect(spec.kind).toBe("token");
  expect(spec.fields.map((field: any) => [field.name, field.secret, field.setting])).toEqual([
    ["region", false, true],
    ["apiId", false, false],
    ["apiKey", true, false],
  ]);
  expect(spec.fields[0].value).toBe("com");
  expect(spec.form).toBe("json");
  expect(provider.capabilities).toEqual(["security"]);
  expect(loaded.presentation(PT).group).toBe("security");
  expect(spec.fields.every((field: any) => field.help === "")).toBe(true);
  const declared = loaded.presentation(PT).bindings.map((binding: any) => [binding.capability, binding.scope, binding.label]);
  expect(declared).toEqual([["security", "repository", "Veracode"]]);
});

test("the status says when a scan finished after the given moment", async () => {
  const application = {
    guid: GUID,
    last_completed_scan_date: "2026-11-20T10:00:00.000Z",
    scans: [
      { scan_type: "STATIC", status: "PUBLISHED", modified_date: "2026-11-24T09:30:00.000Z" },
      { scan_type: "SCA", status: "SCAN_IN_PROGRESS", modified_date: "2026-11-25T08:00:00.000Z" },
    ],
  };
  const http = new FakeHttp().once("GET", GUID, 200, application);
  const found = await call(http, {}, "security.status", { project: GUID });
  expect(found).toEqual({ status: "done", scannedAt: "2026-11-24T09:30:00.000Z", running: true });
  expect(http.sent[0].url.endsWith(`/appsec/v1/applications/${GUID}`)).toBe(true);
  const again = new FakeHttp().once("GET", GUID, 200, application);
  const since = await call(again, {}, "security.status", { project: GUID, since: "2026-11-24T09:30:00.000Z" });
  expect(since.status).toBe("pending");
});

test("the options to bind a repository are its applications by name", async () => {
  const http = new FakeHttp().once("GET", "page=0", 200, applicationsPage([[GUID, "Shop API"]], 1));
  expect(await call(http, {}, "security.options", {})).toEqual([{ value: GUID, label: "Shop API" }]);
});

test("the suggestion for a repository is the application named like it", async () => {
  const other = "b2c3d4e5-0000-4000-8000-000000000002";
  const http = new FakeHttp()
    .once("GET", "page=0", 200, applicationsPage([], 1))
    .once("GET", "page=0", 200, applicationsPage([[other, "Shop-API legacy"], [GUID, "shop-api"]], 1));
  const found = await call(http, {}, "security.options", { names: ["acme/shop-api", "shop-api"] });
  expect(found).toEqual([{ value: GUID, label: "shop-api" }]);
  const always = new FakeHttp().always("GET", "page=0", 200, applicationsPage([[GUID, "Shop API"]], 1));
  expect(await call(always, {}, "security.options", { names: ["acme/web", "web"] })).toEqual([]);
});

test("the signature follows the Veracode key chain", async () => {
  const keys = { apiId: "3ddaeeb10ca690df3fee5e3bd1c329fa", apiKey: "0123456789abcdef".repeat(8) };
  const http = new FakeHttp().once("GET", "/appsec/v1/applications", 200, applicationsPage([], 1));
  const loaded = await veracode(http, credsWith(JSON.stringify(keys), {}), 1_700_000_000_123);
  expect(await loaded.call("security.projects", {})).toEqual([]);
  expect(http.sent[0].headers?.authorization).toBe(
    "VERACODE-HMAC-SHA-256 id=3ddaeeb10ca690df3fee5e3bd1c329fa,ts=1700000000123,nonce=000102030405060708090a0b0c0d0e0f,sig=70efdd004ee88f27c06d7e38b108c0b1a71f2629a76a2976751bf85d142e4ad3",
  );
});

test("typed keys lose their prefix and a key that is not hex cannot sign", async () => {
  const bad = await veracode(new FakeHttp(), credsWith(JSON.stringify({ apiId: "a", apiKey: "xyz" }), {}));
  const refused = await failure(bad.call("security.projects", {}));
  expect(refused.kind).toBe("auth");
  expect(refused.message).toContain("not valid hex");
  for (const text of [JSON.stringify({ apiId: "", apiKey: "0f" }), "not json"]) {
    const empty = await veracode(new FakeHttp(), credsWith(text, {}));
    expect((await failure(empty.call("security.projects", {}))).kind).toBe("auth");
  }
});

test("regions name their API host and a GUID skips the lookup", async () => {
  const cases: [string, string][] = [
    ["eu", "api.veracode.eu"],
    [" https://api.veracode.us/ ", "api.veracode.us"],
    ["", "api.veracode.com"],
  ];
  for (const [region, host] of cases) {
    const http = new FakeHttp().once("GET", "/appsec/v1/applications", 200, applicationsPage([], 1));
    expect(await call(http, { region }, "security.projects", {})).toEqual([]);
    expect(http.sent[0].url.startsWith(`https://${host}/`)).toBe(true);
  }
  expect((await refusal(new FakeHttp(), { region: "mars" }, "security.projects", {})).kind).toBe("permanent");
  const http = everyScan(new FakeHttp(), [], []);
  expect(await call(http, { project: GUID }, "security.findings", {})).toEqual([]);
  expect(http.sent).toHaveLength(4);
});

test("every request carries the Veracode signature for its host and path", async () => {
  const http = new FakeHttp().once("GET", "/appsec/v1/applications", 200, applicationsPage([], 1));
  expect(await call(http, { region: "eu" }, "security.projects", {})).toEqual([]);
  expect(http.sent[0].url).toBe("https://api.veracode.eu/appsec/v1/applications?page=0&size=100");
  const told = http.sent[0].headers?.authorization ?? "";
  const prefix = "VERACODE-HMAC-SHA-256 id=abc123,ts=1700000000000,nonce=000102030405060708090a0b0c0d0e0f,sig=";
  expect(told.startsWith(prefix)).toBe(true);
  expect(told.slice(prefix.length)).toMatch(/^[0-9a-fA-F]{64}$/);
});

test("projects are listed across pages and filtered by the query", async () => {
  const http = new FakeHttp()
    .once("GET", "page=0", 200, applicationsPage([[GUID, "Shop API"]], 2))
    .once("GET", "page=1", 200, applicationsPage([[OTHER, "Back office"]], 2));
  expect(await call(http, {}, "security.projects", {})).toEqual([
    { id: GUID, key: GUID, name: "Shop API" },
    { id: OTHER, key: OTHER, name: "Back office" },
  ]);
  expect(http.sent[0].url).toBe("https://api.veracode.com/appsec/v1/applications?page=0&size=100");
  const named = new FakeHttp().once("GET", "name=shop", 200, applicationsPage([[GUID, "Shop API"]], 1));
  const found = await call(named, {}, "security.projects", { query: "shop" });
  expect(found[0].name).toBe("Shop API");
});

test("findings are normalized whatever their scan", async () => {
  const http = everyScan(new FakeHttp(), [staticFinding(7, 4)], [scaFinding(9, 3)]);
  const found = await call(http, { project: GUID }, "security.findings", {});
  expect(found[0]).toEqual({
    id: "7",
    title: "SQL Injection",
    severity: 4,
    kind: "static",
    status: "open",
    new: true,
    policy: true,
    cwe: { id: "89", name: "SQL Injection" },
    cve: null,
    file: "src/db/query.java",
    line: 42,
    module: "app.war",
    component: null,
    version: null,
    description: "Uses <b> tags & more. See",
    found: "2024-01-02T03:04:05.000Z",
    url: null,
  });
  expect(found[1]).toEqual({
    id: "9",
    title: "CVE-2020-8203 in lodash-4.17.15.js",
    severity: 3,
    kind: "dependency",
    status: "open",
    new: false,
    policy: false,
    cwe: { id: "1321", name: "Prototype Pollution" },
    cve: { id: "CVE-2020-8203", cvss: 7.4 },
    file: null,
    line: null,
    module: null,
    component: "lodash-4.17.15.js",
    version: "4.17.15",
    description: "Prototype pollution.",
    found: null,
    url: null,
  });
  const urls = http.sent.map((request) => request.url);
  expect(urls[0]).toBe(`https://api.veracode.com/appsec/v2/applications/${GUID}/findings?size=500&page=0&scan_type=STATIC`);
  expect(urls).toHaveLength(4);
});

test("findings are filtered, sorted and limited", async () => {
  const closed = staticFinding(3, 5);
  closed.finding_status.status = "CLOSED";
  const approved = staticFinding(4, 5);
  approved.finding_status.resolution_status = "APPROVED";
  const statics = [staticFinding(20, 2), staticFinding(11, 4), closed, approved, staticFinding(10, 4)];
  const all = everyScan(new FakeHttp(), statics, [scaFinding(9, 5)]);
  expect(ids(await call(all, { project: GUID }, "security.findings", { limit: 3 }))).toEqual(["9", "10", "11"]);

  const filtered = new FakeHttp().once("GET", "scan_type=STATIC", 200, findingsPage([staticFinding(20, 2), staticFinding(11, 4)]));
  const args = { kinds: ["static"], minSeverity: 3, policy: true, open: false };
  expect(ids(await call(filtered, { project: GUID }, "security.findings", args))).toEqual(["11"]);
  expect(filtered.sent).toHaveLength(1);
  expect(filtered.sent[0].url.endsWith("scan_type=STATIC&violates_policy=TRUE&severity_gte=3")).toBe(true);

  const shut = staticFinding(3, 5);
  shut.finding_status.status = "CLOSED";
  const closedOnly = new FakeHttp().once("GET", "scan_type=STATIC", 200, findingsPage([shut]));
  const found = await call(closedOnly, { project: GUID }, "security.findings", { kinds: ["static"], open: false });
  expect(found[0].status).toBe("closed");
});

test("a bad kind or a missing project stops before any request", async () => {
  const http = new FakeHttp();
  expect((await refusal(http, { project: GUID }, "security.findings", { kinds: ["fuzz"] })).kind).toBe("permanent");
  const missing = await refusal(http, {}, "security.findings", {});
  expect(missing.kind).toBe("permanent");
  expect(missing.message).toBe(`blocked: ${NO_PROJECT}`);
  expect(http.sent).toHaveLength(0);
});

test("a project name is resolved to its GUID", async () => {
  const listed = applicationsPage([[OTHER, "Shop API v2"], [GUID, "Shop API"]], 1);
  const http = everyScan(new FakeHttp().once("GET", "/appsec/v1/applications", 200, listed), [], []);
  expect(await call(http, { project: OTHER }, "security.findings", { project: "shop api" })).toEqual([]);
  expect(http.sent[0].url).toBe("https://api.veracode.com/appsec/v1/applications?page=0&size=100&name=shop+api");
  expect(http.sent[1].url).toContain(`/applications/${GUID}/findings`);
  const none = new FakeHttp().once("GET", "/appsec/v1/applications", 200, applicationsPage([], 1));
  expect((await refusal(none, {}, "security.findings", { project: "Nope" })).kind).toBe("permanent");
});

test("refused credentials are an auth error", async () => {
  const http = new FakeHttp().once("GET", "/appsec/v1/applications", 401, { message: "no" });
  expect((await refusal(http, {}, "security.projects", {})).kind).toBe("auth");
  const unreadable = await veracode(new FakeHttp(), credsWith("not json", {}));
  expect((await failure(unreadable.call("security.projects", {}))).kind).toBe("auth");
  expect((await refusal(new FakeHttp(), { region: "mars" }, "security.projects", {})).kind).toBe("permanent");
});

test("the account shows the applications and picks the only one", async () => {
  const http = new FakeHttp().once("GET", "/appsec/v1/applications", 200, applicationsPage([[GUID, "Shop API"]], 1));
  const loaded = await connector("veracode", { http, creds: creds({ region: "us" }) });
  expect(await loaded.accounts()).toEqual([
    { id: "veracode-us", label: "Veracode FedRAMP", settings: { region: "us", project: GUID, shown: { projects: ["Shop API"] } } },
  ]);
  expect(http.sent[0].url.startsWith("https://api.veracode.us/")).toBe(true);
  const told = http.sent[0].headers?.authorization ?? "";
  expect(told).toContain(",nonce=");
  expect(told.length).toBeGreaterThan(100);
});

test("descriptions lose their markup and stay short", async () => {
  const finding = staticFinding(1, 3);
  finding.description = "<p>a&nbsp;&quot;b&quot;</p>\n<br/>c &#39;d&#39;";
  const long = staticFinding(2, 3);
  long.description = "x".repeat(3000);
  const http = new FakeHttp().once("GET", "scan_type=STATIC", 200, findingsPage([finding, long]));
  const found = await call(http, { project: GUID }, "security.findings", { kinds: ["static"] });
  expect(found[0].description).toBe("a \"b\" c 'd'");
  expect(found[1].description).toHaveLength(2000);
});
