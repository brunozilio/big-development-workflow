export type Iso = string;

export type StepState = 'pending' | 'running' | 'waiting_human' | 'passed' | 'failed' | 'skipped';

export interface Person {
  id: string;
  name: string;
  avatar: unknown;
  you?: boolean;
  agent?: boolean;
}

export interface Command {
  name: string;
  state: 'todo' | 'running' | 'done' | 'failed';
  seconds: number | null;
  log: string;
  session?: string | null;
}

export interface Comment {
  id: string;
  author: Person;
  body: string;
  at: Iso;
  kind: 'comment' | 'approved' | 'changes';
  file?: string;
  line?: number;
  thread?: string;
  resolved?: boolean;
}


export interface DetailRow {
  label: string;
  text: string;
  person?: Person;
  mono?: boolean;
  url?: string;
  note?: string;
}

export interface TestCaseView {
  title: string;
  kind: 'api' | 'ui';
  objective: string | null;
  ref: string | null;
  url: string | null;
  given: string[];
  when: string[];
  then: string[];
}

export type MergeMethod = 'squash' | 'merge' | 'rebase';

export type FindingKind = 'static' | 'dependency' | 'dynamic' | 'manual';

export type FindingChoice = 'fix' | 'task' | 'ignore';

export type IgnoreReason = 'false_positive' | 'accepted_risk';

export interface LinkRef {
  key: string;
  url: string | null;
}

export interface FindingDecision {
  choice: FindingChoice;
  reason: IgnoreReason | null;
  task: LinkRef | null;
  pr: LinkRef | null;
}

export interface Finding {
  id: string;
  title: string;
  severity: number;
  kind: FindingKind;
  new: boolean;
  policy: boolean;
  cwe: { id: string; name: string } | null;
  cve: { id: string; cvss: number | null } | null;
  file: string | null;
  line: number | null;
  component: string | null;
  version: string | null;
  fixedIn: string | null;
  description: string;
  held: LinkRef | null;
  suggested: FindingChoice;
  decision: FindingDecision | null;
  url: string | null;
}

export type QualityGrade = 'A' | 'B' | 'C' | 'D' | 'E';

export interface QualityCondition {
  metric: string;
  label?: string;
  value: string;
  threshold: string;
  passed: boolean;
}

export interface QualityIssue {
  key: string;
  type: 'bug' | 'vulnerability' | 'code_smell' | 'hotspot';
  severity: 'blocker' | 'critical' | 'major' | 'minor' | 'info';
  message: string;
  file: string | null;
  line: number | null;
  url: string | null;
}

export interface QualityReport {
  gate: 'passed' | 'failed';
  ratings: { reliability: QualityGrade; security: QualityGrade; maintainability: QualityGrade }
  counts: { bugs: number; vulnerabilities: number; smells: number; hotspots: number; hotspotsReviewed: number }
  coverage: number | null;
  duplication: number | null;
  conditions: QualityCondition[];
  issues: QualityIssue[];
  total: number;
}


export interface StageAction {
  id: string;
  label: string;
  icon?: string;
  variant?: string;
  payload?: unknown;
  disabled?: boolean;
}

export interface StageView {
  id: string;
  label: string;
  short: string;
  icon: string;
  state: StepState;
  gate: 'none' | 'merge' | 'change';
  window: string | null;
  picker: boolean;
  change: { key: string; status: string; label: string; url: string | null } | null;
  busy: string | null;
  actions: StageAction[];
}

export interface TaskFile {
  name: string;
  size: number;
}

export interface TaskOwner {
  value: string;
  label: string;
}

export interface ChangeTaskView {
  id: string;
  kind: string;
  title: string;
  detail: string;
  owner: string | null;
  link: string | null;
  start: string;
  end: string;
  files: TaskFile[];
  service?: string;
  template?: string;
}

export interface TaskKindView {
  id?: string;
  kind: string;
  label?: string;
  icon: string;
  tone: string;
  attachable?: boolean;
  editable?: boolean;
}


export interface IssueSummary {
  key: string;
  title: string;
  status: string | null;
  type?: string | null;
  sprint?: boolean | null;
}

export interface TrackerProject {
  id: string;
  key: string;
  name: string;
  avatar: string | null;
}


export interface IssueData {
  key: string;
  url: string | null;
  title: string;
  status: string | null;
  type?: string | null;
  parent?: string | null;
  assignee: Person | null;
  description: string;
  attachments: { name: string; size: string; url?: string; picture?: { media_type: string; data: string } }[];
  subtasks: { key: string; title: string; done: boolean; byAgent: boolean; type?: string | null }[];
  comments: Comment[];
}

export interface FileDiff {
  path: string;
  additions: number;
  deletions: number;
  diff: string;
  firstLine: number;
}

export interface ChangeData {
  key: string;
  number: number;
  title: string;
  url: string | null;
  state: 'open' | 'merged' | 'closed';
  author: Person;
  head: string;
  base: string;
  body: string;
  files: FileDiff[];
  comments: Comment[];
}

export type JobState = 'queued' | 'running' | 'passed' | 'failed' | 'skipped' | 'waiting' | 'rejected';

export interface Job {
  id: string;
  name: string;
  stage: number;
  needs: string[];
  state: JobState;
  seconds: number | null;
  condition: string | null;
  gate: string | null;
  waitingSince: Iso | null;
  steps: Command[];
}

export interface PipelineRun {
  id: string;
  title: string;
  file: string;
  number: number;
  event: string;
  ref: string;
  url: string | null;
  state: JobState;
  jobs: Job[];
}
