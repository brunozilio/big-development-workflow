import { describe, expect, test } from "bun:test";

import { FINISHED_RUN, reconcile, reconcileWith } from "../reconcile.js";

describe("what the development workflows keep in step", () => {
  test("every field names the reference kind it reads, how to read it and what is local", () => {
    for (const field of Object.values(reconcile) as any[]) {
      expect(typeof field.on).toBe("string");
      expect(typeof field.read.action).toBe("string");
      expect(field.read.args).toBeDefined();
      expect(["status", "impediment", "state"]).toContain(field.local);
    }
    expect(reconcile.status.reapply).toEqual({ action: "tracker.transition", args: { issue: "$subject", status: "$local" } });
    expect(reconcile.impediment.reapply.args).toEqual({ issue: "$subject", on: "$local", reason: "$reason" });
  });

  test("a pull request ends merged or closed and a run is only read while something waits for it", () => {
    expect(reconcile.pull_request.done).toEqual(["merged", "closed"]);
    expect(reconcile.pull_request.event.merged).toBe("code.pr.merged");
    expect(reconcile.pipeline.when).toBe("waiting");
    expect(reconcile.pipeline.done).toEqual(FINISHED_RUN);
    expect(reconcile.pipeline.event.waiting).toBe("pipelines.deployment.waiting");
    expect(reconcile.pipeline.event.running).toBeUndefined();
  });

  test("a workflow can change a rule, drop a field or add its own", () => {
    const changed = reconcileWith({ status: "remote", pipeline: null, size: { on: "issue", local: "/size", read: reconcile.status.read, remote: "/fields/size" } });
    expect(changed.status.rule).toBe("remote");
    expect(changed.status.read).toEqual(reconcile.status.read);
    expect(changed.pipeline).toBeUndefined();
    expect(changed.size.local).toBe("/size");
    expect(reconcile.status.rule).toBe("event");
  });
});
