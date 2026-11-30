import { expect, test } from "bun:test";

import { FakeHttp, creds, github } from "./helpers.ts";

test("events come from pulls, reviews and runs changed since the cursor and etags are kept", async () => {
  const cursor = JSON.stringify({ since: "2024-01-02T00:00:00Z", etags: {} });
  const pulls = [
    { number: 7, state: "closed", merged_at: "2024-01-02T05:00:00Z", updated_at: "2024-01-02T05:00:00Z", head: { ref: "big/x" } },
    { number: 6, state: "open", merged_at: null, updated_at: "2024-01-01T00:00:00Z" },
  ];
  const reviews = [{ id: 99, state: "APPROVED", user: { login: "ana" }, submitted_at: "2024-01-02T04:00:00Z" }];
  const runs = {
    workflow_runs: [
      { id: 5, run_attempt: 1, status: "completed", conclusion: "failure", updated_at: "2024-01-02T03:00:00Z" },
      { id: 6, run_attempt: 1, status: "in_progress", updated_at: "2024-01-02T03:00:00Z" },
    ],
  };
  const http = new FakeHttp()
    .respond("GET", "/pulls?state=all", { status: 200, body: JSON.stringify(pulls), headers: { etag: '"p1"' } })
    .once("GET", "/pulls/7/reviews", 200, reviews)
    .once("GET", "/actions/runs?per_page=50", 200, runs);
  const loaded = await github(http);
  expect(typeof loaded.module.poll).toBe("function");
  const batch = await loaded.invoke("poll", { creds: creds(), cursor, watch: [] });
  expect(batch.events.map((event: any) => event.kind)).toEqual(["github.run.finished", "github.review.submitted", "github.pr.merged"]);
  expect(batch.events[2].id).toContain(":code.pr.merged:");
  expect(batch.events[0].id.endsWith(":pipelines.run.finished")).toBe(true);
  expect(batch.events[2].subject).toBe("acme/app#7");
  expect(batch.events[2].data.state).toBe("merged");
  expect(batch.events[0].subject).toBe("acme/app/runs/5");
  expect([batch.events[0].data.run, batch.events[0].data.state]).toEqual(["acme/app/runs/5", "failed"]);
  expect(batch.events[0].capability).toBe("pipelines");
  expect(JSON.parse(batch.cursor).since).toBe("2024-01-02T05:00:00Z");

  const quietHttp = new FakeHttp().once("GET", "/pulls?state=all", 304, "").once("GET", "/actions/runs?per_page=50", 304, "");
  const again = await github(quietHttp);
  const quiet = await again.invoke("poll", { creds: creds(), cursor: batch.cursor, watch: [] });
  expect(quiet.events).toEqual([]);
  expect(quietHttp.sent[0].headers?.["if-none-match"]).toBe('"p1"');
});

test("a run event comes after the reads that show the run and carries what tells it from an earlier attempt", async () => {
  const run = { id: 5, run_attempt: 2, status: "completed", conclusion: "success", updated_at: "2024-01-02T03:00:00Z" };
  const running = { ...run, status: "in_progress", conclusion: null, updated_at: "2024-01-02T02:00:00Z" };
  const http = new FakeHttp()
    .once("GET", "/pulls?state=all", 304, "")
    .once("GET", "/actions/runs?per_page=50", 200, { workflow_runs: [run] })
    .once("GET", "/actions/runs?per_page=20", 200, { workflow_runs: [running] });
  const loaded = await github(http);
  const cursor = JSON.stringify({ since: "2024-01-02T00:00:00Z", etags: {} });
  const [finished] = (await loaded.invoke("poll", { creds: creds(), cursor, watch: [] })).events;
  const [read] = await loaded.call("pipelines.runs", {});
  expect([finished.subject, finished.data.updated]).toEqual([read.ref, "2024-01-02T03:00:00Z"]);
  expect(read.updated).toBe("2024-01-02T02:00:00Z");
  const specs = loaded.module.events({ language: "en" }).filter((spec: any) => spec.after);
  expect(specs.map((spec: any) => spec.name)).toEqual(["github.run.finished", "github.deployment.waiting"]);
  for (const spec of specs) {
    expect(spec.after.map((anchor: any) => [anchor.action, anchor.each])).toEqual([["pipelines.run", undefined], ["pipelines.runs", "/result"]]);
    expect(spec.after[0].same).toEqual({ "/subject": "/result/ref" });
  }
});
