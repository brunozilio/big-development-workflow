import { type ConfigSchema, type Creds, type Language, pick, words, textOf, tokenAlternative, tokenField, unknownAction } from "sdk/connectors/index.ts";
import { type Condition, bestMatch, binding, labelled, namesOf, options } from "sdk/connectors/contracts.ts";
import { code, conditioned, pipelines } from "../../catalog.ts";
import { LABELS } from "../labels.ts";
import { api, get } from "./api.ts";
import * as reviews from "./code.ts";
import * as runs from "./pipelines.ts";
import { changeView, runView } from "./view.ts";

export { poll } from "./events.ts";
export { events } from "./catalog.ts";

export const config: ConfigSchema = {
  client_id: { required: true, default: "178c6fc778ccc68e1d6a", description: "The OAuth app used by the device sign-in" },
  device_endpoint: { required: true, default: "https://github.com/login/device/code", description: "Where the device sign-in starts" },
  token_endpoint: { required: true, default: "https://github.com/login/oauth/access_token", description: "Where the device sign-in gets the token" },
  scopes: { required: true, default: "repo read:org workflow", description: "The OAuth scopes, separated by spaces" },
  api: { required: true, default: "https://api.github.com", description: "The REST API used when the connection names none" },
};

const CONDITIONS: Record<string, Condition> = {
  "code.merge": { arg: "expected", from: { "code.pull_request": "/result/sha" }, atomic: true },
};

export function provider(_: unknown, ctx) {
  return {
    schema_version: 2,
    name: "GitHub",
    logo: "logo.svg",
    capabilities: ["code", "pipelines"],
    auth: {
      kind: "device",
      client_id: ctx.config.client_id,
      device_endpoint: ctx.config.device_endpoint,
      token_endpoint: ctx.config.token_endpoint,
      scopes: words(ctx.config.scopes),
      dialect: "form",
    },
    actions: labelled(conditioned([...code(), ...pipelines(), options("code")], CONDITIONS), LABELS),
  };
}

export function presentation({ language }: { language: Language }) {
  return {
    description: pick(language, "Your GitHub account", "Tu cuenta de GitHub", "Sua conta GitHub"),
    group: "code",
    group_label: pick(language, "Code", "Código", "Código"),
    button: pick(language, "Sign in with GitHub", "Entrar con GitHub", "Entrar com GitHub"),
    site: pick(language, "GitHub", "de GitHub", "do GitHub"),
    choose_title: pick(language, "Organization", "Organización", "Organização"),
    hidden: false,
    bindings: [binding("code", "repository", "GitHub", { section: pick(language, "Code", "Código", "Código"), order: 30, suggests: true })],
  };
}

export function alternatives({ language }: { language: Language }) {
  const help = pick(
    language,
    "On GitHub, open Settings, Developer settings, Personal access tokens and create a token with access to the repositories, the organization and the workflows.",
    "En GitHub, abre Settings, Developer settings, Personal access tokens y genera un token con acceso a los repositorios, a la organización y a los workflows.",
    "No GitHub, abra Settings, Developer settings, Personal access tokens e gere um token com acesso aos repositórios, à organização e aos workflows.",
  );
  const label = pick(language, "GitHub personal access token", "Personal access token de GitHub", "Personal access token do GitHub");
  const way = pick(language, "Use a personal access token", "Usar un personal access token", "Usar personal access token");
  const site = pick(language, "GitHub", "de GitHub", "do GitHub");
  return [tokenAlternative(language, "api_token", way, site, [tokenField("token", label, help, true)], "bearer")];
}

const ACTIONS: Record<string, (connection: any, args: Record<string, any>, key: string) => unknown> = {
  "code.open_pull_request": reviews.openPullRequest,
  "code.update_pull_request": reviews.updatePullRequest,
  "code.pull_request": reviews.pullRequest,
  "code.files_diff": reviews.filesDiff,
  "code.review_comments": reviews.reviewComments,
  "code.submit_review": reviews.submitReview,
  "code.resolve_thread": reviews.resolveThread,
  "code.reopen_thread": reviews.reopenThread,
  "code.reply_thread": reviews.replyThread,
  "code.view": changeView,
  "code.merge": reviews.merge,
  "code.repos": reviews.repos,
  "code.options": codeOptions,
  "code.pull_requests": reviews.pullRequests,
  "code.branches": reviews.branches,
  "code.merge_branches": reviews.mergeBranches,
  "pipelines.runs": runs.runs,
  "pipelines.run": runs.run,
  "pipelines.view": runView,
  "pipelines.job_log": runs.jobLog,
  "pipelines.pending_deployments": runs.pendingDeployments,
  "pipelines.review_deployment": runs.reviewDeployment,
};

const hostOf = (url: string): string => (/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/:?#]+)/i.exec(url)?.[1] ?? "").toLowerCase();

function gitCredentials(creds: Creds, args: Record<string, any>, ctx) {
  const api = hostOf(String(ctx.config.api));
  const wanted = hostOf(String(args.url ?? ""));
  const host = api.replace(/^api\./, "");
  if (wanted === "" || (wanted !== host && wanted !== api)) return { username: "", password: "" };
  return { username: "x-access-token", password: creds.token };
}

const repoOptions = (connection, args) => reviews.repos(connection, args).map((repo: any) => ({ value: repo.ref, label: repo.ref }));

function codeOptions(connection, args) {
  const names = namesOf(args);
  if (names.length === 0) return repoOptions(connection, args);
  return bestMatch(repoOptions(connection, {}), names, (option) => [option.value, option.value.split("/").pop() ?? ""]);
}

export function call({ action, args, creds, idempotencyKey }: { action: string; args: Record<string, any>; creds: Creds; idempotencyKey: string }, ctx) {
  if (action === "code.git_credentials") return gitCredentials(creds, args ?? {}, ctx);
  const run = Object.prototype.hasOwnProperty.call(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (run === undefined) return unknownAction(action);
  return run(api(ctx, creds), args ?? {}, idempotencyKey ?? "");
}

export function accounts({ creds }: { creds: Creds }, ctx) {
  const login = textOf(get(api(ctx, creds), "/user"), ["login"]);
  return [{ id: login, label: login, settings: { login } }];
}
