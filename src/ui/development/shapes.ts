import { host } from "./host.ts";
import { changeShape, issueShape, items, listed, obj, opt, pipelineShape, text, type Raw } from "./raw.ts";
import { current } from "./text.ts";

import type { ChangeData, ChangeTaskView, Comment, DetailRow, Finding, Iso, IssueData, IssueSummary, Job, JobState, LinkRef, MergeMethod, Person, PipelineRun, QualityReport, StageView, TaskKindView, TaskOwner, TestCaseView, TrackerProject } from './types.ts'

export { changeShape, issueShape, pipelineShape } from "./raw.ts";

export type RawCall = (action: string, args: Record<string, unknown>) => Promise<unknown>

const projects = (found: unknown): TrackerProject[] =>
  items(found)
    .map((p) => ({ id: text(obj(p).id), key: text(obj(p).key), name: text(obj(p).name), avatar: opt(obj(p).avatar) }))
    .filter((p) => p.key !== '')

const filled = (args: Record<string, unknown>, names: string[]) =>
  Object.fromEntries(names.filter((name) => typeof args[name] === 'string' && args[name] !== '').map((name) => [name, args[name]]))

const you = (): Person => ({ id: 'you', name: current('blocks.you'), avatar: null, you: true })

const PROJECTS = new Set(['tracker.projects', 'tests.projects', 'security.projects'])

export async function composed(call: RawCall, action: string, args: Record<string, unknown>): Promise<unknown> {
  if (PROJECTS.has(action)) return projects(await call(action, filled(args, ['query'])))
  switch (action) {
    case 'tracker.search': {
      const found = await call(action, { query: args.query ?? '', limit: 20, pick: true, ...filled(args, ['project']) })
      return listed(found, 'issues').map((i): IssueSummary => {
        const r = obj(i)
        return { key: text(r.ref), title: text(r.title), status: opt(r.status), ...(typeof r.type === 'string' ? { type: r.type } : {}), ...(typeof r.sprint === 'boolean' ? { sprint: r.sprint } : {}) }
      })
    }
    case 'tracker.issue':
      return issueShape(await call(action, { issue: args.key }))
    case 'tracker.comment': {
      const made = obj(await call(action, { issue: args.key, body: args.body }))
      return { id: text(made.id), author: you(), body: text(args.body), at: new Date().toISOString(), kind: 'comment' } satisfies Comment
    }
    case 'tracker.create_issue': {
      const made = obj(await call(action, { title: args.title, ...filled(args, ['description', 'project']) }))
      const link: LinkRef = { key: text(made.ref), url: opt(made.url) }
      return link
    }
    case 'code.change': {
      const pr = { pr: args.change }
      const [pull, files, threads] = [await call('code.pull_request', pr), await call('code.files_diff', pr), await call('code.review_comments', pr)]
      return changeShape(text(args.change), pull, files, threads)
    }
    case 'ci.run':
      return pipelineShape(text(args.run), await call('pipelines.run', { run: args.run }))
    default:
      return call(action, args)
  }
}

export function callShaped(connection: string, action: string, args: Record<string, unknown>): Promise<any> {
  return composed((raw, rawArgs) => host.api.call(connection, raw, rawArgs), action, args)
}

export function useCall(connection: string, action: string, args: Record<string, unknown>, version: string | undefined): { data: any; error: string | null; loading: boolean } {
  const key = JSON.stringify(args)
  return host.useLoad(() => callShaped(connection, action, args), [connection, action, key, version])
}

export const MERGE_ACTION = 'merge'
export const TRIAGE_ACTION = 'findings.triage'

export type Shaped =
  | { type: 'issue'; connection: string; key: string; comment: boolean }
  | { type: 'change'; connection: string; change: string }
  | { type: 'review'; connection: string; change: string; editable: boolean; session: string | null }
  | { type: 'pipeline'; connection: string; run: string; gate: { approve: string; reject: string } | null }
  | { type: 'merge'; connection: string; change: string; ready: boolean; methods: MergeMethod[]; action: string; checks: DetailRow[]; result: DetailRow[] | null }
  | { type: 'cases'; cases: TestCaseView[]; session: string | null; editable: boolean; approve: string | null; changes: string | null }
  | { type: 'findings'; connection: string; project: string; scannedAt: Iso | null; url: string | null; triage: string | null; findings: Finding[] }
  | { type: 'quality'; connection: string; project: string; branch: string; analyzedAt: Iso | null; url: string | null; report: QualityReport }
  | { type: 'stages'; stages: StageView[]; live: boolean }
  | { type: 'tasks'; tasks: ChangeTaskView[]; kinds: TaskKindView[]; locked: boolean; environment: string | null; owners: TaskOwner[] }

export type BlockType = Shaped['type']

export type ShapedOf<T extends BlockType> = Extract<Shaped, { type: T }>


const plain = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const optional = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
const clauses = (v: unknown): string[] => list<unknown>(v).map(text).filter((line) => line.trim() !== '')

export function shapedCase(raw: unknown): TestCaseView {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Raw
  return {
    title: plain(c.title),
    kind: c.kind === 'ui' ? 'ui' : 'api',
    objective: optional(c.objective),
    ref: optional(c.ref),
    url: optional(c.url),
    given: clauses(c.given),
    when: clauses(c.when),
    then: clauses(c.then),
  }
}

function changed(b: Raw): { connection: string; change: string } {
  return { connection: plain(b.connection), change: plain(b.change ?? b.pr) }
}

const DEV: Record<BlockType, (b: Raw, waiting: boolean) => Shaped> = {
  issue: (b) => ({ type: 'issue', connection: plain(b.connection), key: plain(b.key ?? b.ref), comment: b.comment !== false }),
  change: (b) => ({ type: 'change', ...changed(b) }),
  review: (b, waiting) => ({ type: 'review', ...changed(b), editable: waiting, session: optional(b.session) }),
  pipeline: (b) => ({ type: 'pipeline', connection: plain(b.connection), run: plain(b.run), gate: (b.gate as ShapedOf<'pipeline'>['gate']) ?? null }),
  merge: (b, waiting) => ({
    type: 'merge',
    ...changed(b),
    ready: waiting,
    methods: list<MergeMethod>(b.methods),
    action: optional(b.action) ?? MERGE_ACTION,
    checks: list<DetailRow>(b.checks),
    result: Array.isArray(b.result) ? (b.result as DetailRow[]) : null,
  }),
  cases: (b, waiting) => {
    const approve = optional(b.approve)
    return { type: 'cases', cases: list<unknown>(b.cases).map(shapedCase), session: optional(b.session), editable: waiting && approve !== null, approve, changes: optional(b.changes) }
  },
  findings: (b, waiting) => ({
    type: 'findings',
    connection: plain(b.connection),
    project: plain(b.project),
    scannedAt: optional(b.scannedAt),
    url: optional(b.url),
    triage: typeof b.triage === 'string' ? b.triage : waiting && b.triage === true ? TRIAGE_ACTION : null,
    findings: list<Finding>(b.findings),
  }),
  quality: (b) => ({ type: 'quality', connection: plain(b.connection), project: plain(b.project), branch: plain(b.branch), analyzedAt: optional(b.analyzedAt), url: optional(b.url), report: b.report as QualityReport }),
  stages: (b, waiting) => ({ type: 'stages', stages: list<StageView>(b.stages), live: typeof b.live === 'boolean' ? b.live : waiting }),
  tasks: (b, waiting) => ({
    type: 'tasks',
    tasks: list<ChangeTaskView>(b.tasks),
    kinds: list<TaskKindView>(b.kinds),
    locked: !waiting || b.locked === true,
    environment: optional(b.environment),
    owners: list<TaskOwner>(b.owners),
  }),
}

export function shaped(block: Raw & { type: string }): Shaped {
  const raw = block as Raw
  const make = DEV[block.type as BlockType]
  const waiting = typeof raw.waiting === 'boolean' ? raw.waiting : raw.editable === true || raw.ready === true || raw.live === true || raw.locked === false
  return make ? make(raw, waiting) : (block as unknown as Shaped)
}
