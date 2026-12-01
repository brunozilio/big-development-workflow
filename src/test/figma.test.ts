import { expect, test } from "bun:test";

import { type Creds, FakeHttp, type Language, checkedCall, connector, creds, failure, guarded } from "./connector.ts";

const PERSONAL = `{"token":"figd_1"}`;
const NOW = 1000;
const PT: Language = "pt";

const NODES = {
  name: "App",
  nodes: {
    "12:34": {
      document: {
        id: "12:34",
        name: "Cadastro",
        type: "FRAME",
        children: [
          { name: "Título", type: "TEXT", characters: "Novo cliente" },
          { name: "Ajuda", type: "INSTANCE", children: [{ name: "tooltip", type: "TEXT", characters: "Informe o CPF sem pontos" }] },
          { name: "oculto", type: "TEXT", characters: "rascunho", visible: false },
        ],
      },
    },
  },
};

const figma = (http: FakeHttp = new FakeHttp(), given: Creds = creds(PERSONAL), config: Record<string, unknown> = {}) =>
  connector("figma", { http, creds: given, config });

async function frame(http: FakeHttp, url: string) {
  return checkedCall(await figma(http), "design.frame", { url });
}

async function session(http: FakeHttp) {
  const loaded = await figma(http);
  const steps = loaded.module.session;
  return {
    start: () => guarded(() => steps.start({ fields: {}, language: PT }, loaded.ctx)),
    poll: (started: unknown) => guarded(() => steps.poll({ started, now: NOW }, loaded.ctx)),
    refresh: (grant: unknown) => guarded(() => steps.refresh({ grant, now: NOW }, loaded.ctx)),
  };
}

const waiting = (carried: Record<string, unknown>, captured: unknown = null) => ({
  code: { device_code: "abc", user_code: "", verification_uri: "", verification_uri_complete: null, expires_in: 900, interval: 2 },
  carried,
  capture: [],
  rename: [],
  captured,
});

test("figma signs in with the session and offers the design capability", async () => {
  const loaded = await figma();
  const provider = loaded.provider();
  expect(provider.auth.kind).toBe("steps");
  expect(provider.auth.using).toBe("session");
  expect(loaded.alternatives(PT)).toHaveLength(1);
  expect(provider.actions.map((action: any) => action.name)).toEqual(["design.frame"]);
});

test("a frame link brings its texts structure and rendered image", async () => {
  const http = new FakeHttp()
    .once("GET", "/v1/files/AbC123/nodes", 200, NODES)
    .once("GET", "/v1/images/AbC123", 200, { images: { "12:34": "https://img.test/12-34.png" } })
    .once("GET", "/12-34.png", 200, "png");
  const found = await frame(http, "https://www.figma.com/design/AbC123/App?node-id=12-34&t=x");
  expect(found.ref).toBe("AbC123:12:34");
  expect(found.name).toBe("Cadastro");
  expect(found.file).toBe("App");
  expect(found.texts).toEqual(["Novo cliente", "Informe o CPF sem pontos"]);
  expect(found.outline.startsWith("- Cadastro (frame)")).toBe(true);
  expect(found.outline).toContain("    - tooltip (text): Informe o CPF sem pontos");
  expect(found.outline).not.toContain("oculto");
  expect(found.image).toBe("https://img.test/12-34.png");
  expect(found.picture).toEqual({ media_type: "image/png", data: "cG5n" });
  expect(Object.keys(http.sent[2].headers ?? {})).not.toContain("x-figma-token");
  expect(http.sent[0].url).toContain("ids=12%3A34");
  expect(http.sent[0].headers?.["x-figma-token"]).toBe("figd_1");
});

test("a branch link reads the branch and a file link reads the whole file", async () => {
  const file = { name: "App", document: { name: "Document", type: "DOCUMENT", children: [{ name: "Tela", type: "CANVAS" }] } };
  const http = new FakeHttp().once("GET", "/v1/files/Br4nch", 200, file);
  const found = await frame(http, "https://www.figma.com/design/AbC123/branch/Br4nch/App");
  expect([found.ref, found.image, found.picture]).toEqual(["Br4nch", null, null]);
  expect(http.sent[0].url).toContain("depth=3");
});

test("a link that is not figma is refused without any request", async () => {
  const http = new FakeHttp();
  expect((await failure(frame(http, "https://github.com/acme/web/pull/1"))).kind).toBe("permanent");
  expect(http.sent).toHaveLength(0);
});

test("a refused token is an auth error and a valid one names the account", async () => {
  const refusing = new FakeHttp().once("GET", "/v1/me", 403, { status: 403, err: "Invalid token" });
  expect((await failure((await figma(refusing, creds("bad"))).accounts())).kind).toBe("auth");
  const http = new FakeHttp().once("GET", "/v1/me", 200, { id: "7", handle: "Ana", email: "ana@acme.test" });
  expect((await (await figma(http)).accounts())[0].label).toBe("Ana");
});

test("the session signs in without a browser and its cookies are the grant", async () => {
  const http = new FakeHttp().respond("POST", "/api/session/app_auth", {
    status: 200,
    body: JSON.stringify({ meta: { id: "abc", app_type: "desktop" } }),
    headers: { "set-cookie": "figma.session=s1; Path=/; HttpOnly, product_locale=%22en%22; Path=/" },
  });
  const started = await (await session(http)).start();
  expect(http.sent[0].body).toContain(`"app_type":"desktop"`);
  expect(started.code.verification_uri).toBe("https://www.figma.com/app_auth/abc/grant?desktop_protocol=figma");
  expect(started.capture).toEqual(["https://www.figma.com/api/session/app_auth/abc/grant*"]);
  expect(started.rename.some((rule: any) => rule.find.includes("desktop"))).toBe(true);
  const polling = new FakeHttp()
    .once("GET", "/api/session/state", 200, { meta: { users: [{ id: "7", handle: "Ana" }] } })
    .once("GET", "/api/user/state?fuid=7", 200, { meta: { team_users: [] } });
  const polled = await (await session(polling)).poll(started);
  expect(polled.state).toBe("authorized");
  expect(polled.grant.access_token).toBe(`{"cookies":"figma.session=s1; product_locale=%22en%22","fuid":"7"}`);
  expect(polling.sent.every((request) => request.headers?.cookie === "figma.session=s1; product_locale=%22en%22")).toBe(true);
});

test("a session still waiting for the browser sign in keeps polling", async () => {
  const started = waiting({ cookies: "figma.session=s1" });
  for (const [status, body] of [
    [202, ""],
    [202, `{"meta":{"users":[{"id":"7"}]}}`],
    [200, `{"meta":{"users":[]}}`],
  ] as [number, string][]) {
    const http = new FakeHttp().once("GET", "/api/session/state", status, body);
    expect(await (await session(http)).poll(started)).toEqual({ state: "pending" });
  }
});

test("a captured grant is redeemed and its cookies sign in", async () => {
  const started = waiting({ cookies: "figma.session=s1; locale=en" }, { status: 200, body: `{"meta":{"g_secret":"g1"}}` });
  const cookies = ["figma.session=s2; Path=/; HttpOnly", "figma.authn=t1; Expires=Tue, 05 Jan 2027 11:52:01 GMT; Secure"];
  const http = new FakeHttp()
    .respond("POST", "/api/session/app_auth/redeem", { status: 200, body: "{}", headers: { "set-cookie": cookies.join("\n") } })
    .once("GET", "/api/session/state", 200, { meta: { users: [{ id: "7" }] } })
    .once("GET", "/api/user/state?fuid=7", 200, {});
  const polled = await (await session(http)).poll(started);
  expect(polled.state).toBe("authorized");
  expect(polled.grant.access_token).toBe(`{"cookies":"figma.session=s2; locale=en; figma.authn=t1","fuid":"7"}`);
  expect(http.sent[0].body).toBe(`{"g_secret":"g1"}`);
  expect(http.sent[0].headers?.cookie).toBe("figma.session=s1; locale=en");
});

test("a refreshed session without an account is an auth error", async () => {
  const http = new FakeHttp().once("GET", "/api/session/state", 200, { meta: { users: [] } });
  const grant = { access_token: `{"cookies":"figma.session=s1","fuid":"7"}`, refresh_token: null, expires_at: null, scope: null, client: null, extra: null };
  expect((await failure((await session(http)).refresh(grant))).kind).toBe("auth");
});

test("a session account calls the host with its cookie", async () => {
  const http = new FakeHttp().once("GET", "/api/session/state", 200, { meta: { users: [{ id: "7", handle: "Ana" }] } });
  const found = await (await figma(http, creds(`{"cookies":"figma.session=s1","fuid":"7"}`))).accounts();
  expect(found[0].label).toBe("Ana");
  expect(http.sent[0].url.startsWith("https://www.figma.com/api/session/state")).toBe(true);
  expect(http.sent[0].headers?.cookie).toBe("figma.session=s1");
});

test("the files are read from the api host, with the token or with the session", async () => {
  const session = creds(`{"cookies":"figma.session=s1","fuid":"7"}`);
  const url = "https://www.figma.com/design/AbC123/App?node-id=12-34";
  for (const given of [creds(PERSONAL), session]) {
    const http = new FakeHttp().once("GET", "/v1/files/AbC123/nodes", 200, NODES).once("GET", "/v1/images/AbC123", 200, { images: {} });
    expect((await checkedCall(await figma(http, given), "design.frame", { url })).name).toBe("Cadastro");
    expect(http.sent.every((request) => request.url.startsWith("https://api.figma.com/v1/"))).toBe(true);
  }
  const refused = new FakeHttp().once("GET", "/v1/files/AbC123/nodes", 403, { status: 403, err: "Invalid token" });
  const told = await failure(checkedCall(await figma(refused, session), "design.frame", { url }));
  expect(told.kind).toBe("permanent");
  expect(told.message).toContain("personal access token");
});

test("a signed in account calls figma with a bearer token", async () => {
  const http = new FakeHttp().once("GET", "/v1/me", 200, { id: "7", handle: "Ana" });
  await (await figma(http, creds("figu_a"))).accounts();
  expect(http.sent[0].headers?.authorization).toBe("Bearer figu_a");
  expect(Object.keys(http.sent[0].headers ?? {})).not.toContain("x-figma-token");
});

test("the declared host is figma.com and the config file overrides it", async () => {
  expect((await figma()).ctx.config.host).toBe("figma.com");
  const changed = await figma(new FakeHttp(), creds(PERSONAL), { host: "figma.test" });
  expect(changed.ctx.config.host).toBe("figma.test");
  expect(changed.module.linkOf(changed.ctx, "https://www.figma.test/design/AbC123/App")).toEqual({ file: "AbC123" });
  expect((await failure(guarded(() => changed.module.linkOf(changed.ctx, "https://www.figma.com/design/AbC123/App")))).kind).toBe("permanent");
});
