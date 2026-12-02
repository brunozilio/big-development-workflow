import { bindingOf } from "sdk/bindings.js";
import { attempt, defined, effects, gitOf, object, repositoriesOf, source, sourcesOf, tail, writableOf } from "workflows/steps/context.js";

export function issueOf(ctx, opts) {
  const named = object(opts.sources).issue;
  const provided = named ? object(ctx.output(named)).issue : ctx.provided("issue");
  return opts.issue ?? provided ?? ctx.item.issue ?? sourcesOf(ctx, "issue")[0]?.subject ?? null;
}

export const FINISHED = ["passed", "failed", "cancelled", "skipped"];
export const SUCCEEDED = ["passed", "skipped"];

const HEADINGS = {
  description: ["description", "descrição", "descricao", "descripción", "descripcion"],
  criteria: ["acceptance criteria", "critérios de aceite", "criterios de aceite", "criterios de aceptación", "criterios de aceptacion"],
  subtasks: ["subtasks", "subtarefas", "subtareas"],
  infra: ["infrastructure", "infraestrutura", "infraestructura", "manual tasks", "tarefas manuais", "tareas manuales"],
};

const CRITERIA = { en: "Acceptance criteria", es: "Criterios de aceptación", "pt-BR": "Critérios de aceite" };

function heading(found, kind) {
  return HEADINGS[kind].map((name) => found[name]).find((text) => text !== undefined) ?? "";
}

export function lanesOf(ctx) {
  const git = object(ctx && ctx.item ? ctx.item.git : null);
  return Object.values(git).flatMap((entry) => {
    const first = Array.isArray(object(entry).promote) ? entry.promote[0] : null;
    return first && typeof first.from === "string" && first.from !== "" ? [first.from] : [];
  });
}

export function environmentOf(environments, base, lanes) {
  const listed = Array.isArray(environments) ? environments : [];
  const landed = Array.isArray(lanes) && lanes.includes(base);
  const found = listed.find((env) => env && ((env.branch && env.branch === base) || (env.lane === true && landed)));
  return found ? found.id : undefined;
}

export const CLOUD = "cloud";

export function cloudFor(opts, base, lanes) {
  if (!opts.cloud) return undefined;
  const asked = opts.cloud && typeof opts.cloud === "object" ? opts.cloud : typeof opts.cloud === "string" ? { connection: opts.cloud } : {};
  const environment = asked.environment ?? opts.environment ?? environmentOf(opts.environments, base, lanes);
  return environment ? { capability: CLOUD, ...asked, environment } : { capability: CLOUD, ...asked };
}

function sections(body) {
  const found = {};
  let name = "";
  for (const line of body.split("\n")) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      name = heading[1].toLowerCase();
      found[name] = [];
    } else if (name) {
      found[name].push(line);
    }
  }
  return Object.fromEntries(Object.entries(found).map(([key, lines]) => [key, lines.join("\n").trim()]));
}

function subtasksOf(text) {
  return String(text ?? "")
    .split(/^###\s+/m)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [first, ...rest] = part.split("\n");
      return { title: first.trim(), details: rest.join("\n").trim() };
    });
}

const KEYWORDS = {
  en: { given: "Given", when: "when", then: "then", as: "As", want: "I want", so: "so that" },
  "pt-BR": { given: "Dado", when: "quando", then: "então", as: "Como", want: "eu quero", so: "para que" },
  es: { given: "Dado", when: "cuando", then: "entonces", as: "Como", want: "quiero", so: "para que" },
};

const SPOKEN = {
  given: "given|dado(?: que)?",
  when: "when|quando|cuando",
  then: "then|ent[aã]o|entonces",
  as: "as(?: an?)?|como(?: um| uma| un| una)?",
  want: "i want|eu quero|quero|quiero|yo quiero",
  so: "so that|para que",
};

function spoken(kind, at) {
  const words = SPOKEN[kind];
  return new RegExp(`${at}\\**(${words})\\**(?=[\\s,:]|$)`, "iu");
}

function keyword(line, kind, at, named) {
  return line.replace(spoken(kind, at), (_, lead, word) => {
    const english = /^(as|given)\b/i.test(word);
    const kept = !english || named === KEYWORDS.en[kind];
    const article = (kind === "as" || kind === "given") && kept ? word.replace(/^\S+/, "") : "";
    return `${lead}**${named}**${article}`;
  });
}

function scenario(line, named) {
  let shaped = keyword(line, "given", "^(\\s*[-*]\\s+)", named.given);
  if (shaped === line) return line;
  shaped = keyword(shaped, "when", "(,\\s*)", named.when);
  return keyword(shaped, "then", "(,\\s*)", named.then);
}

function storyLine(line, named) {
  let shaped = keyword(line, "as", "^(\\s*)", named.as);
  if (shaped === line) return line;
  shaped = keyword(shaped, "want", "(,\\s*)", named.want);
  return keyword(shaped, "so", "(\\s+|,\\s*)", named.so);
}

export function localizeStory(text, language) {
  const named = KEYWORDS[language] ?? KEYWORDS["pt-BR"];
  return String(text ?? "")
    .split("\n")
    .map((line) => storyLine(scenario(line, named), named))
    .join("\n");
}

export function parsePlan(text, language) {
  const lines = localizeStory(text, language).split("\n");
  const at = lines.findIndex((line) => /^# \S/.test(line));
  if (at < 0) return { title: "", story: "", subtasks: [], infra: [], text: String(text ?? "").trim() };
  const title = lines[at].slice(2).trim();
  const found = sections(lines.slice(at + 1).join("\n"));
  const description = heading(found, "description");
  const criteria = heading(found, "criteria");
  const named = CRITERIA[language] ?? CRITERIA["pt-BR"];
  const story = [description, criteria ? `## ${named}\n${criteria}` : ""].filter(Boolean).join("\n\n");
  const subtasks = subtasksOf(heading(found, "subtasks"));
  return { title, story, subtasks, infra: subtasksOf(heading(found, "infra")), text: lines.slice(at).join("\n").trim() };
}

export function planOf(ctx, opts) {
  const found = source(ctx, opts, "plan");
  return {
    title: opts.title ?? found.title ?? ctx.item.title ?? "",
    text: opts.plan ?? found.plan ?? "",
    story: found.story ?? "",
    subtasks: Array.isArray(found.subtasks) ? found.subtasks : [],
    infra: Array.isArray(found.infra) ? found.infra : [],
    designs: Array.isArray(found.designs) ? found.designs.filter((link) => typeof link === "string") : [],
  };
}

export function branchOf(ctx, opts) {
  return opts.branch ?? source(ctx, opts, "bootstrap").branch ?? source(ctx, opts, "develop").branch ?? ctx.item.branch ?? null;
}

export function pullRequestsOf(ctx, opts) {
  if (typeof opts.pr === "string") return [{ ...source(ctx, opts, "pr"), prs: undefined, pr: opts.pr }];
  const found = source(ctx, opts, "pr");
  if (Array.isArray(found.prs) && found.prs.length > 0) return found.prs.filter((entry) => entry && entry.pr);
  if (found.pr) return [found];
  const boot = source(ctx, opts, "bootstrap");
  if (boot.pr) return [{ ...boot }];
  return sourcePullRequests(ctx);
}

function belongs(entry, repository) {
  return entry.repository === repository.id || (Boolean(repository.code) && entry.repository === repository.code.repo);
}

export function sourcePullRequestOf(ctx, target) {
  const found = sourcesOf(ctx, "pull_request");
  const known = object(target);
  const sole = found.length === 1 && !found[0].repository && repositoriesOf(ctx).length <= 1 ? found[0] : null;
  if (!known.id) return found.length === 1 ? found[0] : null;
  return found.find((entry) => belongs(entry, known)) ?? sole;
}

function fromSource(ctx, entry) {
  const repositories = repositoriesOf(ctx);
  const sole = !entry.repository && repositories.length === 1 ? repositories[0] : null;
  const repository = repositories.find((known) => belongs(entry, known)) ?? sole;
  const coded = repository && repository.code ? repository.code : null;
  const code = entry.connection ? { ...(coded ?? {}), connection: entry.connection } : coded;
  const git = gitOf(ctx, repository ? repository.id : entry.repository);
  return defined({ repository: repository ? repository.id : entry.repository, name: repository ? repository.name : undefined, code, pr: entry.subject, head: git.head, base: git.base });
}

export function sourcePullRequests(ctx) {
  return sourcesOf(ctx, "pull_request").map((entry) => fromSource(ctx, entry));
}

function touched(changes, target) {
  const found = changes.find((entry) => entry.id === target.id);
  return !found || found.changed !== false;
}

export function codeTargets(ctx, opts) {
  const repositories = writableOf(ctx);
  if (repositoriesOf(ctx).length === 0) return [{ id: "", name: "", code: null }];
  const coded = repositories.filter((repository) => repository.code && repository.code.repo);
  if (coded.length === 0) return repositories.length === 1 ? [{ ...repositories[0], code: null }] : [];
  const changes = source(ctx, opts, "develop").repositories;
  if (!Array.isArray(changes)) return coded;
  const changed = coded.filter((target) => touched(changes, target));
  return changed.length > 0 ? changed : coded;
}

export function codeOptions(opts, target) {
  const code = object(object(target).code);
  return { ...opts, connection: opts.connection ?? code.connection };
}

export function pipelineOptions(opts, target) {
  const code = object(object(target).code);
  return { ...opts, connection: opts.connection ?? (code.pipelines ? code.connection : undefined) };
}

export function repoOf(target) {
  return object(object(target).code).repo ?? undefined;
}

export function targetFields(target) {
  return defined({ repository: target.id || target.repository, name: target.name, code: target.code });
}

export const DEPENDABOT = "dependabot[bot]";

function ours(ctx, run) {
  if (!run || run.event === "dynamic" || String(run.file ?? "").startsWith("dynamic/")) return false;
  return run.actor !== DEPENDABOT;
}

async function neverRan(ctx, opts, wanted) {
  try {
    const ever = await ctx.call("pipelines", "runs", defined({ repo: wanted.repo, pipeline: opts.pipeline, limit: 20 }), effects(opts));
    return Array.isArray(ever) && !ever.some((run) => ours(ctx, run));
  } catch {
    return false;
  }
}

export async function findRun(ctx, opts, wanted) {
  const args = defined({ ref: wanted.ref, repo: wanted.repo, pipeline: opts.pipeline, limit: 10 });
  const patience = opts.patience ?? 10;
  for (let tries = 1; ; tries += 1) {
    const runs = await ctx.call("pipelines", "runs", args, effects(opts));
    const fresh = (Array.isArray(runs) ? runs : []).find((run) => ours(ctx, run) && !wanted.seen.includes(run.ref));
    if (fresh) return fresh;
    if (wanted.optional && tries >= patience) return null;
    if (wanted.optional && tries === 2 && (await neverRan(ctx, opts, wanted))) return null;
    await ctx.sleep(opts.every ?? 30000);
  }
}

export async function settle(ctx, opts, run, until, events) {
  const target = defined({ capability: "pipelines", action: "run", args: { run }, connection: opts.connection });
  for (;;) {
    const waits = events.map((kind) => ctx.event(kind, { run }));
    const polled = ctx.poll(target, opts.every ?? 30000, defined({ until: { state: until }, timeout: opts.timeout }));
    const raced = await ctx.race([...waits, polled]);
    const current = raced.kind === "event" ? await ctx.call("pipelines", "run", { run }, effects(opts)) : raced.value;
    if (until.includes(current.state)) return current;
  }
}

export async function failedLogs(ctx, opts, run) {
  const failed = (Array.isArray(run.jobs) ? run.jobs : []).filter((job) => job.state === "failed");
  const texts = [];
  for (const job of failed) {
    const log = await ctx.call("pipelines", "job_log", { run: run.ref, job: job.id }, effects(opts));
    texts.push(`## ${job.name}\n${tail(object(log).text, 4000)}`);
  }
  return texts.join("\n\n");
}

export function boundPullRequests(ctx, opts, capability) {
  const repositories = repositoriesOf(ctx);
  const commits = source(ctx, opts, "develop");
  return pullRequestsOf(ctx, opts).flatMap((entry) => {
    const sole = repositories.length === 1 ? repositories[0] : null;
    const repository = repositories.find((known) => known.id === entry.repository) ?? sole;
    const bound = repository ? bindingOf(repository, capability) : null;
    if (!bound) return [];
    const changed = (Array.isArray(commits.repositories) ? commits.repositories : []).find((tree) => object(tree).id === repository.id);
    const commit = object(changed).commit ?? (repositories.length === 1 ? commits.commit : undefined);
    const number = entry.number ?? String(entry.pr ?? "").split("#").pop();
    return [defined({ ...entry, repository: repository.id, name: entry.name ?? repository.name, bound, number: number ? String(number) : undefined, commit })];
  });
}

export function trackerOptions(ctx, opts) {
  const connection = opts.trackerConnection ?? ctx.item.connection ?? sourcesOf(ctx, "issue")[0]?.connection ?? undefined;
  return { ...effects({ ...opts, connection }), ...(connection ? {} : { optional: true }) };
}

function listed(value) {
  return Array.isArray(value) ? value.map(object) : [];
}

function subtaskLines(found) {
  return listed(found.subtasks).map((task) => `- ${task.ref ?? ""} ${task.title ?? ""}${task.status ? ` (${task.status})` : ""}`.trim());
}

function commentLines(found) {
  return listed(found.comments)
    .filter((comment) => String(comment.body ?? "").trim())
    .map((comment) => `**${object(comment.author).name ?? ""}**${comment.at ? ` · ${comment.at}` : ""}\n${String(comment.body).trim()}`);
}

export function issueBrief(found) {
  const issue = object(found);
  if (!issue.ref && !issue.title) return "";
  const facts = [
    issue.type ? `Type: ${issue.type}` : "",
    issue.status ? `Status: ${issue.status}` : "",
    issue.parent ? `Parent: ${issue.parent}` : "",
    Array.isArray(issue.labels) && issue.labels.length > 0 ? `Labels: ${issue.labels.join(", ")}` : "",
    issue.url ? `Link: ${issue.url}` : "",
  ].filter(Boolean);
  const parts = [`## Issue ${issue.ref ?? ""}: ${issue.title ?? ""}`.trim(), facts.join("\n")];
  if (String(issue.description ?? "").trim()) parts.push(`### Description\n\n${String(issue.description).trim()}`);
  const subtasks = subtaskLines(issue);
  if (subtasks.length > 0) parts.push(`### Subtasks\n\n${subtasks.join("\n")}`);
  const comments = commentLines(issue);
  if (comments.length > 0) parts.push(`### Comments\n\n${comments.join("\n\n")}`);
  const attachments = listed(issue.attachments).map((file) => `- ${String(file.name ?? "").trim()}`).filter((line) => line !== "-");
  if (attachments.length > 0) parts.push(`### Attachments\n\n${attachments.join("\n")}`);
  return parts.filter(Boolean).join("\n\n");
}

const MOST_PICTURES = 3;

function pictured(file) {
  const picture = object(file.picture);
  return typeof picture.media_type === "string" && typeof picture.data === "string" && picture.data !== "";
}

export function shotNames(found) {
  return listed(object(found).attachments)
    .filter(pictured)
    .map((file) => String(file.name ?? ""))
    .filter((name) => name !== "")
    .slice(0, MOST_PICTURES);
}

export function shotsOf(found) {
  return listed(object(found).attachments)
    .filter(pictured)
    .slice(0, MOST_PICTURES)
    .map((file) => {
      const picture = object(file.picture);
      return { media_type: picture.media_type, data: picture.data };
    });
}

export function bundled(found, frames) {
  const shots = shotsOf(found);
  const screens = picturesOf(frames).slice(0, Math.max(0, MOST_PICTURES - shots.length));
  return { images: [...shots, ...screens] };
}

export async function readIssue(ctx, opts, issue) {
  if (!issue) return null;
  const found = await attempt(() => ctx.call("tracker", "issue", { issue: String(issue) }, trackerOptions(ctx, opts)));
  return found && typeof found === "object" ? found : null;
}

const MOST_LINKS = 5;

export function linksIn(...texts) {
  const found = texts.flatMap((text) => String(text ?? "").match(/https?:\/\/[^\s<>()\]"'`]+/g) ?? []);
  return [...new Set(found.map((link) => link.replace(/[.,;:!?*_]+$/, "")))].slice(0, MOST_LINKS);
}

function unreadable(url, error) {
  const why = String(object(error).message ?? error ?? "").trim();
  return why.includes(url) ? [] : [{ url, why }];
}

export async function readDesigns(ctx, opts, links, unread = []) {
  const read = [];
  for (const url of links) {
    try {
      const found = await ctx.call("design", "frame", { url }, { ...effects(opts), optional: true });
      if (found && typeof found === "object" && found.ref) read.push(found);
    } catch (error) {
      unread.push(...unreadable(url, error));
    }
  }
  return read;
}

export const DESIGNED = "These designs are linked from the item and were read for you from the design tool. Use their texts and structure as the source of truth for the screens.";

export const PICTURED = "The rendered screens are attached as images, in the same order. An image can be an older preview: where it disagrees with the texts, the texts are current.";

export function picturesOf(frames) {
  return frames
    .map((frame) => object(frame.picture))
    .filter((picture) => typeof picture.media_type === "string" && typeof picture.data === "string" && picture.data !== "")
    .slice(0, MOST_PICTURES)
    .map((picture) => ({ media_type: picture.media_type, data: picture.data }));
}

export const UNREAD_DESIGNS = "These linked designs could not be read, for the reason given. Tell the person the reason, so they can fix the connection.";

export function designNote(frames, unread = []) {
  const brief = designBrief(frames);
  const read = brief ? [picturesOf(frames).length > 0 ? `${DESIGNED} ${PICTURED}` : DESIGNED, brief] : [];
  const missed = unread.length > 0 ? [UNREAD_DESIGNS, unread.map(({ url, why }) => `- ${url}${why ? `: ${why}` : ""}`).join("\n")] : [];
  return [...read, ...missed].join("\n\n");
}

export function designBrief(frames) {
  return frames
    .map((frame) => {
      const texts = Array.isArray(frame.texts) ? frame.texts.filter(Boolean) : [];
      const parts = [`## Design: ${frame.name || frame.ref}${frame.file ? ` (${frame.file})` : ""}`, `Link: ${frame.url}`];
      if (frame.image) parts.push(`Rendered image: ${frame.image}`);
      if (texts.length > 0) parts.push(`### Texts on the screen\n\n${texts.map((line) => `- ${line.replace(/\n+/g, " ")}`).join("\n")}`);
      if (frame.outline) parts.push(`### Structure\n\n${frame.outline}`);
      return parts.join("\n\n");
    })
    .join("\n\n");
}
