import { type Language, pick } from "sdk/connectors/index.ts";
import { type Anchor, MAYBE_TEXT, NUMBER, TEXT, event } from "sdk/connectors/events.ts";

export const REVIEWED = "github.review.submitted";
export const MERGED = "github.pr.merged";
export const CLOSED = "github.pr.closed";
export const UPDATED = "github.pr.updated";
export const FINISHED = "github.run.finished";
export const WAITING = "github.deployment.waiting";

const LEGACY: Record<string, string> = {
  [REVIEWED]: "code.review.submitted",
  [MERGED]: "code.pr.merged",
  [CLOSED]: "code.pr.closed",
  [UPDATED]: "code.pr.updated",
  [FINISHED]: "pipelines.run.finished",
  [WAITING]: "pipelines.deployment.waiting",
};

export function legacyKind(kind: string): string {
  return LEGACY[kind] ?? kind;
}

const PULL = { pr: TEXT, repo: TEXT, number: NUMBER, head: TEXT, base: TEXT, title: MAYBE_TEXT };
const PULL_REQUIRED = ["pr", "repo", "number", "head", "base"];
const RUN = { run: TEXT, repo: TEXT, pipeline: MAYBE_TEXT, head: MAYBE_TEXT, sha: MAYBE_TEXT, state: TEXT, attempt: NUMBER, updated: MAYBE_TEXT };

const READ_RUN: Pick<Anchor, "same" | "version"> = {
  same: { "/subject": "/result/ref" },
  version: {
    event: "/data/updated",
    read: "/result/updated",
    ties: [
      { event: "/data/attempt", read: "/result/attempt" },
      { event: "/data/state", read: "/result/state", order: [["queued", "running", "waiting"], ["passed", "failed", "cancelled", "skipped"]] },
    ],
  },
};

const AFTER_RUN: Anchor[] = [
  { action: "pipelines.run", ...READ_RUN },
  { action: "pipelines.runs", each: "/result", ...READ_RUN },
];

const READ_PULL: Pick<Anchor, "same" | "version"> = {
  same: { "/subject": "/result/ref" },
  version: {
    event: "/at",
    read: "/result/updated",
    ties: [{ event: "/data/state", read: "/result/state", order: ["open", ["merged", "closed"]] }],
  },
};

const AFTER_PULL: Anchor[] = [
  { action: "code.pull_request", ...READ_PULL },
  { action: "code.pull_requests", each: "/result", ...READ_PULL },
];

const AFTER_REVIEWS: Anchor[] = [
  { action: "code.pull_request", same: READ_PULL.same, version: { event: "/at", read: "/result/updated" } },
];

function pull(language: Language, name: string, label: [string, string, string]) {
  return event(name, {
    label: pick(language, ...label),
    capability: "code",
    source: "pull_request",
    aliases: [LEGACY[name]],
    properties: { ...PULL, state: TEXT },
    required: [...PULL_REQUIRED, "state"],
    filters: ["repo", "base", "head"],
    after: AFTER_PULL,
  });
}

function run(language: Language, name: string, label: [string, string, string]) {
  return event(name, {
    label: pick(language, ...label),
    capability: "pipelines",
    aliases: [LEGACY[name]],
    properties: RUN,
    required: ["run", "repo", "state"],
    filters: ["repo", "pipeline", "head", "state"],
    after: AFTER_RUN,
  });
}

export function events({ language }: { language: Language }) {
  return [
    event(REVIEWED, {
      label: pick(language, "Review submitted", "Revisión enviada", "Revisão enviada"),
      capability: "code",
      source: "pull_request",
      aliases: [LEGACY[REVIEWED]],
      properties: { ...PULL, verdict: TEXT, author: TEXT, body: TEXT },
      required: [...PULL_REQUIRED, "verdict"],
      filters: ["verdict", "repo", "base", "author"],
      after: AFTER_REVIEWS,
    }),
    pull(language, MERGED, ["Pull request merged", "Pull request fusionado", "Pull request integrado"]),
    pull(language, CLOSED, ["Pull request closed", "Pull request cerrado", "Pull request fechado"]),
    pull(language, UPDATED, ["Pull request updated", "Pull request actualizado", "Pull request atualizado"]),
    run(language, FINISHED, ["Pipeline run finished", "Ejecución terminada", "Execução terminada"]),
    run(language, WAITING, ["Deployment waiting", "Despliegue en espera", "Deploy aguardando"]),
  ];
}
