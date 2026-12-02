import type { Command, Json } from "./harness.ts";

const or = (value: Json): Json => (value === undefined ? null : value);

const STATUSES = [
  { name: "NOVA DEMANDA", category: "todo" },
  { name: "REF. NEGÓCIO IN", category: "todo" },
  { name: "REF. NEGÓCIO OUT", category: "todo" },
  { name: "REF. TÉCNICO IN", category: "todo" },
  { name: "REF. TÉCNICO OUT", category: "todo" },
  { name: "PRONTO DELIVERY", category: "todo" },
  { name: "DESENVOLVIMENTO IN", category: "doing" },
  { name: "DESENVOLVIMENTO OUT", category: "doing" },
  { name: "TESTE IN", category: "doing" },
  { name: "AGUARDANDO ACEITE", category: "doing" },
  { name: "CONCLUÍDO", category: "done" },
  { name: "CANCELADO", category: "done" },
];

export function tester(args: Json): Json {
  const prompt = typeof args?.input?.prompt === "string" ? args.input.prompt : "";
  if (prompt.startsWith("Automate")) {
    const results = [{ case: "Z-T1", status: "passed", evidence: "api.spec.ts passou" }];
    return { text: "", session: "test-2", output: { results } };
  }
  const cases = [
    {
      title: "Cadastrar cliente pela API",
      kind: "api",
      objective: "salva",
      given: ["nenhum cliente Ana"],
      when: ["envio POST /clientes com nome=Ana"],
      then: ["a resposta tem status 201", "Ana fica gravada"],
    },
  ];
  return { text: "", session: "test-1", output: { cases } };
}

export function agent(args: Json): Json {
  switch (args?.name) {
    case "planner":
      return { text: "plano", session: "plan-1", output: { plan: "1. mudar x", title: "Corrigir x" } };
    case "developer":
      return { text: "feito", session: "dev-1", output: { branch: "T-9", summary: "feito" }, commit: "c1", base: "base" };
    case "verifier":
      return { text: "✓ x\nVEREDITO: APROVADO", session: "ver-1", output: null };
    case "tester":
      return tester(args);
    default:
      return { text: "", session: "other", output: null };
  }
}

const REVIEW_COMMENTS = [
  { id: "c1", thread: "t1", path: "src/a.rs", line: 3, author: "ana", body: "trate o erro", resolved: false, at: "" },
  { id: "c2", thread: "t2", path: "src/b.rs", line: 1, author: "ana", body: "resolvido", resolved: true, at: "" },
];

const SCHEMA = {
  default: "Tarefa",
  types: [{ name: "Tarefa", level: 1, children: [], statuses: STATUSES }],
};

const PR = {
  ref: "PR-7",
  number: 7,
  title: "T-9",
  url: "https://code/7",
  head: "T-9",
  base: "develop",
  state: "open",
  draft: true,
  mergeable: true,
  checks: [],
  updated: "",
};

export class Fake {
  rejectDeploy = false;
  rejectAccept = false;
  acceptRejected = false;
  quickReviews = false;
  lintRuns = 0;
  lintByRepo = new Map<string, number>();
  ciRuns = 0;
  reviews = 0;
  promotePr = 0;
  manualForms = 0;

  constructor(given: Partial<Pick<Fake, "rejectDeploy" | "rejectAccept" | "reviews">> = {}) {
    Object.assign(this, given);
  }

  reply(command: Command): Json | undefined {
    const args = command.args;
    switch (command.kind) {
      case "agent":
        return agent(args);
      case "exec":
        return this.exec(args);
      case "call":
        return this.call(args);
      case "wait.poll":
        return this.poll(args);
      case "wait.human":
        return this.human(args);
      case "event":
        return undefined;
      case "status.set":
        return null;
      case "impediment.set":
        return null;
      default:
        return null;
    }
  }

  exec(args: Json): Json {
    const command = String(args?.command ?? "");
    if (command.includes("git ")) return { code: 0, output: "", stdout: "", stderr: "" };
    const lint = command === "lint";
    let failing = false;
    if (lint) {
      this.lintRuns += 1;
      const repo = String(args?.repository ?? "");
      const runs = (this.lintByRepo.get(repo) ?? 0) + 1;
      this.lintByRepo.set(repo, runs);
      failing = runs === 1;
    }
    const output = failing ? "lint: erro em src/a.rs" : "ok";
    return { code: failing ? 1 : 0, output, stdout: output, stderr: "" };
  }

  call(args: Json): Json {
    const inner = args?.args ?? {};
    const key = `${args?.capability}.${args?.action}`;
    switch (key) {
      case "tracker.create_issue":
        return { ref: inner.parent ? "T-10" : "T-9", title: or(inner.title), status: "NOVA DEMANDA", url: "https://tracker/T-9" };
      case "tracker.transition":
        return { ref: or(inner.issue), status: or(inner.status), changed: true };
      case "tracker.attach":
        return { attached: [], skipped: [] };
      case "tracker.comment":
        return { id: "c-1", body: or(inner.body) };
      case "code.open_pull_request":
        this.promotePr += 1;
        return this.promotePr === 1
          ? { ...PR, title: or(inner.title), body: or(inner.body), head: or(inner.head) ?? PR.head, base: or(inner.base) ?? "develop", draft: inner.draft === true }
          : {
              ...PR,
              ref: "PR-99",
              number: 99,
              head: or(inner.head) ?? "develop",
              base: or(inner.base) ?? "release",
              draft: false,
              title: or(inner.title),
            };
      case "code.update_pull_request":
        return { ...PR, draft: false };
      case "code.pull_request":
        return { ...PR, draft: false, body: "", reviews: [] };
      case "pipelines.runs":
        this.ciRuns += 1;
        return [{ ref: `CI-${this.ciRuns}`, state: "running", pipeline: or(inner.pipeline) }];
      case "pipelines.run":
        return { ref: or(inner.run), state: "passed", jobs: [] };
      case "code.review_comments":
        return REVIEW_COMMENTS;
      case "code.submit_review":
        return { id: "r-901", verdict: or(inner.verdict) };
      case "code.resolve_thread":
        return { thread: or(inner.thread), resolved: true };
      case "code.merge":
        return { merged: true, sha: "abc" };
      case "tracker.issue":
        return { ref: or(inner.issue), id: "10009", issue_id: "10009", title: "x", status: "DESENVOLVIMENTO IN", url: "", type: "Tarefa" };
      case "tracker.projects":
        return [{ key: "T", name: "Time" }];
      case "tracker.schema":
        return SCHEMA;
      case "tracker.statuses":
        return STATUSES.map((status) => status.name);
      case "tests.create_case":
        return { ref: "Z-T1", title: or(inner.title), url: "https://tests/Z-T1" };
      case "tests.create_cycle":
        return { ref: "Z-R1", url: "https://tests/Z-R1" };
      case "tests.record":
        return { ref: "rec-1" };
      case "tests.finish_cycle":
        return { ref: or(inner.cycle) };
      case "tests.cases":
        return [];
      case "code.files_diff":
        return [{ path: "src/a.rs" }];
      default:
        return { ok: true };
    }
  }

  poll(args: Json): Json {
    const run = typeof args?.call?.args?.run === "string" ? args.call.args.run : "";
    return { ref: run, state: "passed", jobs: [] };
  }

  human(args: Json): Json {
    const view: Json[] = Array.isArray(args?.view) ? args.view : [];
    const has = (kind: string) => view.some((block) => block?.type === kind);
    const buttons: Json[] = view.flatMap((block) => (Array.isArray(block?.buttons) ? block.buttons : []));
    const offers = (id: string) => buttons.some((button) => button?.id === id);
    if (offers("start_tests")) return { action: "start_tests", values: {}, by: "ana" };
    if (offers("accept")) {
      if (this.rejectAccept && !this.acceptRejected) {
        this.acceptRejected = true;
        return { action: "reject", values: { reason: "não atende o critério" }, by: "ana" };
      }
      return { action: "accept", values: {}, by: "ana" };
    }
    if (has("review")) {
      this.reviews += 1;
      if (!this.quickReviews && this.reviews === 1) return { action: "request_changes", values: { body: "faltou teste" }, by: "ana" };
      return { action: "approve", values: {}, by: "ana" };
    }
    if (has("merge")) return { action: "merge", values: { method: "squash" }, by: "ana" };
    if (view.some((block) => block?.approve === "approve_cases")) return { action: "approve_cases", values: {}, by: "ana" };
    if (has("form")) {
      this.manualForms += 1;
      return { action: "submit", values: { status: "passed", evidence: "ok" }, by: "ana" };
    }
    if (offers("approve_deploy")) {
      return { action: this.rejectDeploy ? "reject_deploy" : "approve_deploy", values: {}, by: "ana" };
    }
    return { action: "approve", values: {}, by: "ana" };
  }
}

const coded = (value: string) => ({ connection: "cw", value, capabilities: ["code", "pipelines"] });

const tracker = () => ({ connection: "cj", value: "T", capabilities: ["tracker"] });

const tests = () => ({ connection: "cz", value: "T", capabilities: ["tests"] });

export function bareApplication(overrides: Json = {}): Json {
  const base = item(null).application;
  return { id: base.id, name: base.name, repositories: base.repositories, ...overrides };
}

export function item(issue: Json): Json {
  return {
    id: "i1",
    workflow: "entrega",
    title: "Corrigir x",
    labels: [],
    branch: null,
    issue,
    input: null,
    language: "pt-BR",
    checks: ["lint", "test"],
    application: {
      id: "app",
      name: "App",
      bindings: { tracker: tracker(), tests: tests() },
      repositories: [{ id: "r", directory: "/src", bindings: { code: coded("acme/web"), tests: tests() }, run: "bun dev", verify: ["lint", "test"] }],
    },
    git: { r: { head: "T-9", base: "develop", method: "squash", promote: [{ from: "develop", into: "release", method: "merge" }] } },
  };
}

export function applicationItem(): Json {
  const chosen = item(null);
  chosen.application = {
    id: "app",
    name: "Loja",
    repositories: [
      { id: "web", directory: "/src/web", bindings: { code: coded("acme/web"), tests: tests() }, run: "bun dev", verify: ["lint", "test"] },
      { id: "api", directory: "/src/api", bindings: { code: coded("acme/api") }, verify: ["cargo test"] },
      { id: "docs", directory: "/src/docs", verify: [] },
    ],
  };
  return chosen;
}

export function oneRepositoryItem(): Json {
  const chosen = item(null);
  chosen.application = {
    id: "app",
    name: "Loja",
    repositories: [{ id: "web", directory: "/src/web", bindings: { code: coded("acme/web") } }],
  };
  return chosen;
}

export function pullRequestItem(): Json {
  const chosen = oneRepositoryItem();
  chosen.input = { sources: [{ kind: "pull_request", connection: "cx", subject: "acme/web#42", repository: "web" }] };
  chosen.git = { web: { base: "main", head: "feature/y" } };
  chosen.branch = "feature/y";
  return chosen;
}

export function developed(args: Json): Json {
  const done = agent(args);
  if (args?.name === "developer") {
    done.repositories = [
      { id: "web", changed: true, commit: "c1", base: "base" },
      { id: "api", changed: true, commit: "c2", base: "base" },
    ];
  }
  return done;
}