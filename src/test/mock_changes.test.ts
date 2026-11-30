import { expect, test } from "bun:test";

import { connector, creds, failure, guarded } from "./connector.ts";

const AWAITING = "awaiting_approval";
const EXECUTING = "executing";
const DONE = "done";
const CANCELLED = "cancelled";

const pace = { approval: 10, execution: 20 };

const args = () => ({
  title: "Pacote 131",
  environment: "hext",
  start: "2026-11-26T22:00:00-03:00",
  end: "2026-11-26T23:30:00-03:00",
  settings: { template: "tpl-hst-deploy", company: "acme" },
});

const loaded = () => connector("mock_changes");

class Mock {
  private ledger: unknown = null;

  constructor(private module: Record<string, any>) {}

  static async made(): Promise<Mock> {
    return new Mock((await loaded()).module);
  }

  async run(action: string, given: Record<string, unknown>, key: string, now: number): Promise<any> {
    const out = await guarded(() => this.module.run({ action, args: given, key, ledger: this.ledger, pace, now }));
    this.ledger = out.ledger;
    return structuredClone(out.value);
  }

  events(since: number, now: number): any[] {
    return this.module.eventsBetween({ ledger: this.ledger, pace, since, now });
  }
}

test("a change waits for approval then executes then is done", async () => {
  const mock = await Mock.made();
  const at = async (now: number) => (await mock.run("changes.get", { change: "mock-100-1" }, "", now)).status;
  expect(await at(105)).toBe(AWAITING);
  expect(await at(110)).toBe(EXECUTING);
  expect(await at(130)).toBe(DONE);
});

test("creating twice with the same key returns the first change", async () => {
  const mock = await Mock.made();
  const first = await mock.run("changes.create", args(), "k1", 100);
  const again = await mock.run("changes.create", args(), "k1", 105);
  expect(first.ref).toBe(again.ref);
  expect([first.created, again.created]).toEqual([true, false]);
  expect(first.key).toBe("GMUD-4831");
  expect(first.status).toBe(AWAITING);
  expect((await mock.run("changes.create", args(), "k2", 105)).ref).not.toBe(first.ref);
  await failure(mock.run("changes.create", { title: "x" }, "k3", 105));
});

test("an update keeps the new data and counts revisions until cancelled", async () => {
  const mock = await Mock.made();
  const change = (await mock.run("changes.create", args(), "k1", 100)).ref;
  const update = { change, start: "2026-11-27T22:00:00Z", tasks: [{ title: "Deploy" }] };
  const updated = await mock.run("changes.update", update, "", 101);
  expect([updated.start, updated.revision]).toEqual(["2026-11-27T22:00:00Z", 1]);
  expect((await mock.run("changes.get", { change }, "", 115)).status).toBe(EXECUTING);
  expect((await mock.run("changes.cancel", { change }, "", 116)).status).toBe(CANCELLED);
  await failure(mock.run("changes.update", update, "", 117));
});

test("a change needs a template and a window with its timezone", async () => {
  const mock = await Mock.made();
  await failure(mock.run("changes.create", { ...args(), start: "2026-11-26T22:00" }, "k1", 100));
  await failure(mock.run("changes.create", { ...args(), settings: {} }, "k2", 100));
  expect((await mock.run("changes.create", args(), "k3", 100)).settings.template).toBe("tpl-hst-deploy");
});

test("the simulated system lists the choices of each field", async () => {
  const mock = await Mock.made();
  expect(await mock.run("changes.options", { field: "owner", query: "dba" }, "", 100)).toEqual([{ value: "DBA N1", label: "DBA N1" }]);
  expect(await mock.run("changes.options", { field: "unknown" }, "", 100)).toEqual([]);
});

test("the change binding declares common fields and a profile per environment", async () => {
  const spec = (await loaded()).presentation("pt").bindings[0];
  expect([spec.capability, spec.scope]).toEqual(["changes", "application"]);
  expect(spec.fields.map((field: any) => field.key)).toEqual(["company", "requester_group"]);
  expect(spec.each.key).toBe("environment");
  expect(spec.each.fields.map((field: any) => [field.key, field.required])).toEqual([
    ["template", true],
    ["classification", false],
  ]);
});

test("the section and the order a connector declares reach the listing untouched", async () => {
  const mock = await loaded();
  const spec = mock.presentation("en").bindings[0];
  expect([spec.section, spec.order]).toEqual(["Change management", 80]);
  expect(mock.presentation("pt").bindings[0].section).toBe("Gestão de mudanças");
  expect((await connector("zephyr")).presentation("pt").bindings[0].section).toBe("Qualidade e segurança");
});

test("the presentation is the same each time it is asked and differs per language", async () => {
  const mock = await loaded();
  const first = mock.presentation("pt");
  expect(mock.presentation("pt")).toEqual(first);
  expect(mock.presentation("en")).not.toEqual(first);
});

test("a change unknown after a restart is read back from its reference", async () => {
  const mock = await Mock.made();
  const read = await mock.run("changes.get", { change: "mock-100-7" }, "", 200);
  expect([read.key, read.status]).toEqual(["GMUD-4837", DONE]);
  await failure(mock.run("changes.get", { change: "GMUD-1" }, "", 200));
});

test("every status turn between two polls becomes one event", async () => {
  const mock = await Mock.made();
  const made = await mock.run("changes.create", args(), "k1", 100);
  const first = mock.events(100, 115);
  expect(first).toHaveLength(1);
  expect([first[0].kind, first[0].subject]).toEqual(["mock-changes.status.changed", made.ref]);
  expect(first[0].data.status).toBe(EXECUTING);
  expect(mock.events(115, 200).map((event) => event.data.status)).toEqual([DONE]);
  expect(mock.events(200, 300)).toEqual([]);
});

test("a status turn is newer than the read before it and not newer than the read that shows it", async () => {
  const mock = await Mock.made();
  const made = await mock.run("changes.create", args(), "k1", 100);
  const [turn] = mock.events(100, 115);
  const shown = await mock.run("changes.get", { change: made.ref }, "", 115);
  expect(turn.data.updated > made.updated).toBe(true);
  expect(turn.data.updated).toBe(shown.updated);
  const [spec] = (await loaded()).module.events({ language: "en" });
  expect(spec.after.map((anchor: any) => anchor.action)).toEqual(["changes.create", "changes.update", "changes.get"]);
  for (const anchor of spec.after) {
    expect(anchor.same).toEqual({ "/subject": "/result/ref" });
    expect(anchor.version).toEqual({ event: "/data/updated", read: "/result/updated", ties: [{ event: "/data/status", read: "/result/status", order: [AWAITING, EXECUTING, DONE, CANCELLED] }] });
  }
});

test("the simulated system connects with any name", async () => {
  const provider = (await loaded()).provider();
  expect(provider.key).toBe("mock-changes");
  expect(provider.auth.kind).toBe("token");
  expect(provider.auth.form).toBe("bearer");
  expect(provider.auth.fields.map((field: any) => [field.name, field.secret])).toEqual([["name", false]]);
});

test("a change made through the provider is kept between calls and polled as events", async () => {
  const mock = await connector("mock_changes", { creds: creds("mock") });
  const made = await mock.call("changes.create", args(), { key: "kept-1" });
  expect(made.status).toBe(AWAITING);
  expect(made.requester).toBe("mock");
  expect((await mock.call("changes.get", { change: made.ref }, { key: "" })).key).toBe(made.key);
  expect(mock.module.events({ language: "en" }).map((event: any) => event.name)).toEqual(["mock-changes.status.changed"]);
  const first = await mock.invoke("poll", { cursor: null });
  expect(first.events).toEqual([]);
  expect(first.cursor).not.toBe("");
  mock.host.now += 30;
  const later = await mock.invoke("poll", { cursor: first.cursor });
  expect(later.events.map((event: any) => [event.subject, event.data.status])).toEqual([[made.ref, EXECUTING]]);
  expect((await mock.accounts(creds(" ")))[0].label).toBe("mock-changes");
});

test("an update that expects another revision is refused and changes nothing", async () => {
  const mock = await Mock.made();
  const made = await mock.run("changes.create", args(), "k1", 100);
  const first = await mock.run("changes.update", { change: made.ref, title: "Dela", expected: made.revision }, "", 101);
  expect([made.revision, first.revision]).toEqual([0, 1]);
  const refused = await failure(mock.run("changes.update", { change: made.ref, title: "Minha", expected: made.revision }, "", 102));
  expect(refused.kind).toBe("conflict");
  expect((await mock.run("changes.get", { change: made.ref }, "", 103)).title).toBe("Dela");
  const [update] = (await loaded()).module.provider().actions.filter((action: any) => action.name === "changes.update");
  expect(update.condition).toMatchObject({ arg: "expected", atomic: true, from: { "changes.get": "/result/revision" } });
});
