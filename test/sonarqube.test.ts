import { expect, test } from "bun:test";

import { FakeHttp, checkedCall, connector, creds, failure } from "./connector.ts";

const GATE = {
  projectStatus: {
    status: "ERROR",
    conditions: [
      { status: "ERROR", metricKey: "new_coverage", comparator: "LT", errorThreshold: "80", actualValue: "71.4" },
      { status: "OK", metricKey: "new_duplicated_lines_density", comparator: "GT", errorThreshold: "3", actualValue: "1.2" },
    ],
  },
};

const METRICS = { metrics: [{ key: "new_coverage", name: "Coverage on New Code" }] };

const MEASURES = {
  component: {
    measures: [
      { metric: "new_reliability_rating", period: { value: "3.0" } },
      { metric: "new_security_rating", period: { value: "1.0" } },
      { metric: "new_bugs", period: { value: "2" } },
      { metric: "new_coverage", period: { value: "71.4" } },
    ],
  },
};

const ISSUES = {
  total: 7,
  issues: [{ key: "AX1", type: "BUG", severity: "MAJOR", message: "Null check", component: "acme_web:src/cart.ts", line: 12 }],
};

const PT = "pt-BR" as any;

const sonar = (http: FakeHttp, settings: Record<string, unknown> = {}, token = "squ_token") =>
  connector("sonarqube", { http, creds: creds(token, settings) });

async function call(http: FakeHttp, settings: Record<string, unknown>, action: string, args: Record<string, unknown>) {
  return checkedCall(await sonar(http, settings), action, args);
}

const signedIn = () =>
  new FakeHttp()
    .once("GET", "/api/authentication/validate", 200, { valid: true })
    .once("GET", "/api/users/current", 200, { login: "ana", isLoggedIn: true });

test("the provider signs in through the browser or with an address and a token", async () => {
  const loaded = await sonar(new FakeHttp());
  const signIn = loaded.module.signIn;
  expect(signIn.port({}, loaded.ctx)).toEqual([64120, 64130]);
  expect(typeof signIn.answer).toBe("function");
  expect(signIn.fields({ language: PT }, loaded.ctx).map((field: any) => field.name)).toEqual(["url"]);
  const alternatives = loaded.alternatives(PT);
  expect(alternatives).toHaveLength(1);
  const spec = alternatives[0].auth;
  expect(spec.kind).toBe("token");
  expect(spec.fields.map((field: any) => [field.name, field.secret, field.setting])).toEqual([
    ["url", false, true],
    ["token", true, false],
  ]);
  expect(spec.fields[0].value).toBe("https://sonarcloud.io");
  expect(spec.fields.map((field: any) => field.optional === true)).toEqual([false, false]);
  expect(spec.form).toBe("bearer");
  const provider = loaded.provider();
  expect(provider.capabilities).toEqual(["quality"]);
  expect(provider.actions.map((action: any) => action.name)).toEqual(["quality.report", "quality.options"]);
  const look = loaded.presentation(PT);
  expect(look.group).toBe("quality");
  expect(look.bindings.map((binding: any) => [binding.capability, binding.scope])).toEqual([["quality", "repository"]]);
  expect(look.bindings[0].suggests).toBe(true);
  expect(look.bindings[0].summary).toEqual({ parts: ["{label}"], separator: " · " });
});

async function begun(http: FakeHttp) {
  const loaded = await sonar(http);
  const signIn = loaded.module.signIn;
  const entered = signIn.forFields({ fields: { url: "sonar.empresa.com/sonar/" }, language: PT }, loaded.ctx);
  const authorization = signIn.begin({ state: entered.state, port: 7420, callback: 64121 }, loaded.ctx);
  return { loaded, signIn, authorization };
}

test("the browser sign-in opens the token page with the port that listens", async () => {
  const { loaded, signIn, authorization } = await begun(new FakeHttp());
  const ide = encodeURIComponent(loaded.ctx.brand.NAME);
  expect(authorization.url).toBe(`https://sonar.empresa.com/sonar/sonarlint/auth?ideName=${ide}&port=64121`);
  expect(authorization.state).not.toBe("");
  expect(() => signIn.begin({ state: null, port: 7420, callback: null }, loaded.ctx)).toThrow();
});

test("the listening port says it needs a token and takes the token the page posts", async () => {
  const { loaded, signIn, authorization } = await begun(new FakeHttp());
  const ask = (method: string, path: string, body: unknown) =>
    signIn.answer(
      { authorization, request: { method, path, query: {}, origin: "https://sonar.empresa.com", body }, now: 1000 },
      loaded.ctx,
    );
  const status = ask("GET", "/sonarlint/api/status", null);
  expect([status.status, status.body.needsToken, status.grant]).toEqual([200, true, undefined]);
  expect(status.body.ideName).toBe(loaded.ctx.brand.NAME);
  const given = ask("POST", "/sonarlint/api/token", { token: "squ_1" });
  expect([given.status, given.grant?.access_token, given.grant?.refresh_token]).toEqual([200, "squ_1", null]);
  const empty = ask("POST", "/sonarlint/api/token", {});
  expect([empty.status, empty.grant]).toEqual([400, undefined]);
  const other = ask("GET", "/elsewhere", null);
  expect([other.status, other.grant]).toEqual([404, undefined]);
});

test("the report of a pull request carries the gate, the new code measures and its issues", async () => {
  const http = new FakeHttp()
    .once("GET", "/api/qualitygates/project_status", 200, GATE)
    .once("GET", "/api/metrics/search", 200, METRICS)
    .once("GET", "/api/measures/component", 200, MEASURES)
    .once("GET", "/api/issues/search", 200, ISSUES);
  const found = await call(http, { url: "https://sonar.acme.test/" }, "quality.report", { project: "acme_web", pullRequest: "12" });
  expect([found.status, found.gate]).toEqual(["done", "failed"]);
  expect(found.ratings).toEqual({ reliability: "C", security: "A", maintainability: "A" });
  expect([found.counts.bugs, found.coverage, found.duplication]).toEqual([2, 71.4, null]);
  expect(found.conditions[0]).toEqual({
    metric: "new_coverage",
    label: "Coverage on New Code",
    value: "71.4",
    threshold: "80",
    passed: false,
  });
  expect(found.issues[0].file).toBe("src/cart.ts");
  expect([found.issues[0].type, found.issues[0].severity]).toEqual(["bug", "major"]);
  expect(found.total).toBe(7);
  expect(found.conditions[1].label).toBe("new_duplicated_lines_density");
  expect(found.url).toBe("https://sonar.acme.test/dashboard?id=acme_web&pullRequest=12");
  expect(http.sent[0].url).toBe("https://sonar.acme.test/api/qualitygates/project_status?projectKey=acme_web&pullRequest=12");
  expect(http.sent[0].headers?.authorization).toBe("Bearer squ_token");
});

test("a pull request not analyzed yet is pending", async () => {
  const missing = new FakeHttp().once("GET", "/api/qualitygates/project_status", 404, { errors: [] });
  const first = await call(missing, {}, "quality.report", { project: "acme_web", pullRequest: "12" });
  expect(first.status).toBe("pending");
  const none = new FakeHttp().once("GET", "/api/qualitygates/project_status", 200, { projectStatus: { status: "NONE" } });
  const second = await call(none, {}, "quality.report", { project: "acme_web", branch: "main" });
  expect(second.status).toBe("pending");
  expect(none.sent[0].url.startsWith("https://sonarcloud.io/api/qualitygates/project_status")).toBe(true);
});

test("an analysis of an older commit is still pending", async () => {
  const pulls = { pullRequests: [{ key: "12", commit: { sha: "aaa111" } }, { key: "13", commit: { sha: "bbb222" } }] };
  const older = new FakeHttp().once("GET", "/api/project_pull_requests/list", 200, pulls);
  const pending = await call(older, {}, "quality.report", { project: "acme_web", pullRequest: "12", commit: "ccc333" });
  expect(pending.status).toBe("pending");
  const http = new FakeHttp()
    .once("GET", "/api/project_pull_requests/list", 200, pulls)
    .once("GET", "/api/qualitygates/project_status", 200, GATE)
    .once("GET", "/api/metrics/search", 200, METRICS)
    .once("GET", "/api/measures/component", 200, MEASURES)
    .once("GET", "/api/issues/search", 200, ISSUES);
  const done = await call(http, {}, "quality.report", { project: "acme_web", pullRequest: "12", commit: "aaa111ffff" });
  expect(done.gate).toBe("failed");
});

test("the suggestion for a repository is the project keyed by its name, with or without the owner", async () => {
  const http = new FakeHttp()
    .once("GET", "/api/components/search", 200, { components: [] })
    .once("GET", "/api/components/search", 200, { components: [{ key: "acme_webapp" }, { key: "acme_web" }] });
  const found = await call(http, { organization: "acme" }, "quality.options", { names: ["acme/web", "web"] });
  expect(found).toEqual([{ value: "acme_web", label: "acme_web" }]);
});

test("the projects to bind are listed in the organization", async () => {
  const http = new FakeHttp().once("GET", "/api/components/search", 200, {
    components: [
      { key: "acme_web", name: "Web" },
      { key: "acme_api", name: "acme_api" },
    ],
  });
  const found = await call(http, { organization: "acme" }, "quality.options", { query: "acme" });
  expect(found).toEqual([
    { value: "acme_web", label: "acme_web" },
    { value: "acme_api", label: "acme_api" },
  ]);
  const url = http.sent[0].url;
  expect(url).toContain("qualifiers=TRK");
  expect(url).toContain("q=acme");
  expect(url).toContain("organization=acme");
});

test("every page of projects is listed until the total", async () => {
  const page = (keys: string[]) => ({
    paging: { pageIndex: 1, pageSize: 500, total: 1000 },
    components: keys.map((key) => ({ key, name: "Name" })),
  });
  const http = new FakeHttp()
    .once("GET", "/api/components/search", 200, page(["a", "b"]))
    .once("GET", "/api/components/search", 200, page(["c"]));
  const found = await call(http, { url: "https://sonar.acme.test" }, "quality.options", {});
  expect(found.map((option: any) => option.label)).toEqual(["a", "b", "c"]);
});

test("a token SonarQube refuses is an auth error and a valid one names the account", async () => {
  const refusing = new FakeHttp().always("GET", "/api/authentication/validate", 200, { valid: false });
  const refused = await failure((await sonar(refusing, { organization: "acme" }, "bad")).accounts());
  expect(refused.kind).toBe("auth");
  const found = await (await sonar(signedIn(), { organization: "acme" }, "squ")).accounts();
  expect(found[0].label).toBe("ana · acme");
});

test("SonarQube Cloud connects the account without asking for an organization", async () => {
  const found = await (await sonar(signedIn(), {}, "squ")).accounts();
  expect(found.map((option: any) => [option.label, option.settings])).toEqual([["ana · sonarcloud.io", { url: "https://sonarcloud.io" }]]);
});

test("SonarQube Cloud lists the projects of every organization the user belongs to", async () => {
  const http = new FakeHttp()
    .once("GET", "/api/organizations/search", 200, { organizations: [{ key: "acme" }, { key: "beta" }], paging: { total: 2 } })
    .once("GET", "/api/components/search", 200, { components: [{ key: "acme_web", name: "web" }], paging: { total: 1 } })
    .once("GET", "/api/components/search", 200, { components: [{ key: "beta_api", name: "api" }], paging: { total: 1 } });
  const found = await call(http, {}, "quality.options", {});
  expect(found).toEqual([
    { value: "acme_web", label: "acme · acme_web" },
    { value: "beta_api", label: "beta · beta_api" },
  ]);
  const sent = http.sent.map((request) => request.url);
  expect(sent[0]).toContain("/api/organizations/search?");
  expect(sent[0]).toContain("member=true");
  expect(sent[1]).toContain("organization=acme");
  expect(sent[2]).toContain("organization=beta");
});

test("a self-hosted server with a context path signs in without an organization", async () => {
  const http = signedIn();
  const found = await (await sonar(http, { url: "sonar.acme.test/sonar/", organization: "ignored" }, "squ")).accounts();
  expect(found[0].label).toBe("ana · sonar.acme.test/sonar");
  expect(found[0].settings).toEqual({ url: "https://sonar.acme.test/sonar" });
  expect(http.sent[0].url).toBe("https://sonar.acme.test/sonar/api/authentication/validate");
  expect(http.sent[1].url).toBe("https://sonar.acme.test/sonar/api/users/current");
  expect(http.sent[0].headers?.authorization).toBe("Bearer squ");
});

test("an older server that ignores Bearer signs in with the token as the basic login", async () => {
  const http = new FakeHttp()
    .once("GET", "/api/authentication/validate", 200, { valid: false })
    .once("GET", "/api/authentication/validate", 200, { valid: true })
    .once("GET", "/api/users/current", 200, { login: "ana", isLoggedIn: true });
  const found = await (await sonar(http, { url: "http://10.0.0.5:9000" }, "squ")).accounts();
  expect(found[0].label).toBe("ana · 10.0.0.5:9000");
  expect(http.sent[1].headers?.authorization).toBe("Basic c3F1Og==");
});

test("a wrong address names the path and the status", async () => {
  const notFound = new FakeHttp().always("GET", "/api/authentication/validate", 404, "<html>Not Found</html>");
  const missing = await failure((await sonar(notFound, { url: "https://acme.test" }, "squ")).accounts());
  expect(missing.message).toContain("404");
  expect(missing.message).toContain("https://acme.test/api/authentication/validate");
  expect(missing.message).toContain("context path");
  const html = new FakeHttp().always("GET", "/api/authentication/validate", 200, "<html>login</html>");
  const notJson = await failure((await sonar(html, { url: "https://acme.test" }, "squ")).accounts());
  expect(notJson.message).toContain("not JSON");
});

test("a self-hosted server lists projects and reports without an organization", async () => {
  const settings = { url: "https://sonar.acme.test/sonar", organization: "acme" };
  const listing = new FakeHttp().once("GET", "/api/components/search", 200, { components: [{ key: "web", name: "Web" }] });
  expect(await call(listing, settings, "quality.options", {})).toEqual([{ value: "web", label: "web" }]);
  const url = listing.sent[0].url;
  expect(url.startsWith("https://sonar.acme.test/sonar/api/components/search?")).toBe(true);
  expect(url).not.toContain("organization");
  const impacts = {
    total: 1,
    issues: [{ key: "AX2", impacts: [{ softwareQuality: "SECURITY", severity: "HIGH" }], message: "Injection", component: "web:src/db.ts", line: 3 }],
  };
  const http = new FakeHttp()
    .once("GET", "/api/project_pull_requests/list", 404, { errors: [{ msg: "Unknown url" }] })
    .once("GET", "/api/qualitygates/project_status", 200, { projectStatus: { status: "OK", conditions: [] } })
    .once("GET", "/api/measures/component", 404, { errors: [{ msg: "The following metric keys are not found: new_bugs, new_code_smells" }] })
    .once("GET", "/api/measures/component", 200, MEASURES)
    .once("GET", "/api/issues/search", 200, impacts);
  const found = await call(http, settings, "quality.report", { project: "web", pullRequest: "4", commit: "abc" });
  expect([found.gate, found.ratings.reliability]).toEqual(["passed", "C"]);
  expect([found.issues[0].type, found.issues[0].severity]).toEqual(["vulnerability", "critical"]);
  expect(found.url).toBe("https://sonar.acme.test/sonar/dashboard?id=web&pullRequest=4");
  const retried = http.sentTo("GET", "/api/measures/component")[1].url;
  expect(retried).not.toContain("new_bugs");
  expect(retried).toContain("new_coverage");
});

test("a call refused with Bearer is retried with the token as the basic login", async () => {
  const http = new FakeHttp()
    .once("GET", "/api/components/search", 401, "")
    .once("GET", "/api/components/search", 200, { components: [] });
  expect(await call(http, { url: "https://sonar.acme.test" }, "quality.options", {})).toEqual([]);
  expect(http.sent[0].headers?.authorization).toBe("Bearer squ_token");
  expect(http.sent[1].headers?.authorization).toBe("Basic c3F1X3Rva2VuOg==");
});
