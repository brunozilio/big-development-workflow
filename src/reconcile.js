const issue = { action: "tracker.issue", args: { issue: "$subject" } };
const pull = { action: "code.pull_request", args: { pr: "$subject" } };
const run = { action: "pipelines.run", args: { run: "$subject" } };

export const FINISHED_RUN = ["passed", "failed", "cancelled", "skipped"];

export const reconcile = {
  status: {
    on: "issue",
    local: "status",
    read: issue,
    remote: "/status",
    rule: "event",
    event: "tracker.status.changed",
    reapply: { action: "tracker.transition", args: { issue: "$subject", status: "$local" } },
  },
  impediment: {
    on: "issue",
    local: "impediment",
    read: issue,
    remote: "/impediment/on",
    rule: "local",
    event: "tracker.impediment.changed",
    reapply: { action: "tracker.set_impediment", args: { issue: "$subject", on: "$local", reason: "$reason" } },
  },
  pull_request: {
    on: "pull_request",
    local: "state",
    read: pull,
    remote: "/state",
    rule: "event",
    event: { merged: "code.pr.merged", closed: "code.pr.closed", "*": "code.pr.updated" },
    done: ["merged", "closed"],
  },
  pipeline: {
    on: "run",
    local: "state",
    when: "waiting",
    read: run,
    remote: "/state",
    rule: "event",
    event: Object.fromEntries([...FINISHED_RUN.map((state) => [state, "pipelines.run.finished"]), ["waiting", "pipelines.deployment.waiting"]]),
    done: FINISHED_RUN,
  },
};

export function reconcileWith(more = {}) {
  const fields = { ...reconcile };
  for (const [name, given] of Object.entries(more)) {
    if (given === null || given === false) delete fields[name];
    else if (typeof given === "string") fields[name] = { ...fields[name], rule: given };
    else fields[name] = { ...fields[name], ...given };
  }
  return fields;
}
