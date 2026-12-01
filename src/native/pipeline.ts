import type { Job, JobState, PipelineRun } from "../ui/development/types.ts";
import { linked, type Node } from "./parts.ts";
import { said } from "./words.ts";

const RUN: Record<JobState, string> = { queued: "runQueued", running: "runRunning", passed: "runPassed", failed: "runFailed", skipped: "runSkipped", waiting: "runWaiting", rejected: "runRejected" };

const NOTES: Partial<Record<JobState, unknown>> = {
  queued: { text: said("blocks.jobQueued") },
  skipped: { text: said("blocks.runSkipped") },
  waiting: { text: said("blocks.runWaiting") },
  rejected: { text: said("blocks.jobRejected"), tone: "danger" },
};

const job = (one: Job) => ({
  id: one.id,
  name: one.name,
  needs: one.needs,
  state: one.state,
  seconds: one.seconds,
  ...(NOTES[one.state] ? { note: NOTES[one.state] } : {}),
  commands: one.state === "running" || one.state === "passed" || one.state === "failed" ? one.steps : [],
});

export function pipelineNodes(run: PipelineRun, name: string): Node[] {
  const where = [run.event, run.ref].filter(Boolean).join(" · ");
  const line = [{ text: said(`blocks.${RUN[run.state]}`) }, ...(where ? [{ text: where, chip: "neutral", mono: true }] : [])];
  const head = { kind: "title", text: run.title, small: true, state: run.state, mono: `${run.file} #${run.number}`.trim(), line, ...linked(run.url, name) };
  return [head, ...(run.jobs.length > 0 ? [{ kind: "graph", id: run.id, jobs: run.jobs.map(job) }] : [])];
}
