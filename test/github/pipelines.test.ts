import { expect, test } from "bun:test";

import { FakeHttp, base64, bodyOf, call } from "./helpers.ts";

test("a run is the job graph with needs and steps", async () => {
  const yaml = "jobs:\n  build:\n    runs-on: x\n  test:\n    name: Test\n    needs: build\n";
  const run = { id: 5, path: ".github/workflows/ci.yml", head_sha: "abc", status: "in_progress" };
  const jobs = {
    jobs: [
      { id: 10, name: "build", status: "completed", conclusion: "success", steps: [{ number: 1, name: "checkout", status: "completed", conclusion: "success" }] },
      { id: 11, name: "Test (linux)", status: "queued", conclusion: null, steps: [] },
    ],
  };
  const http = new FakeHttp()
    .once("GET", "/actions/runs/5/jobs", 200, jobs)
    .once("GET", "/actions/runs/5", 200, run)
    .once("GET", "/contents/.github/workflows/ci.yml?ref=abc", 200, { content: base64(yaml) });
  const answer = await call(http, "pipelines.run", { run: "acme/app/runs/5" }, "");
  expect([answer.ref, answer.state]).toEqual(["acme/app/runs/5", "running"]);
  expect([answer.jobs[0].state, answer.jobs[1].state]).toEqual(["passed", "queued"]);
  expect(answer.jobs[0].steps[0].state).toBe("passed");
  expect(answer.jobs[0].steps[0].name).toBe("checkout");
  expect(answer.jobs[1].key).toBe("test");
  expect(answer.jobs[1].needs).toEqual(["build"]);
});

test("runs filter by status for the last good deploy", async () => {
  const http = new FakeHttp().once("GET", "/actions/workflows/deployment.yml/runs?per_page=1&branch=release&status=success", 200, {
    workflow_runs: [{ id: 4, status: "completed", conclusion: "success", head_sha: "abc" }],
  });
  const answer = await call(http, "pipelines.runs", { pipeline: "deployment.yml", ref: "release", status: "success", limit: 1 }, "");
  expect(answer[0].ref).toBe("acme/app/runs/4");
});

test("runs filter by branch or sha", async () => {
  const http = new FakeHttp()
    .once("GET", "/actions/runs?per_page=5&branch=big%2Fx", 200, {
      workflow_runs: [{ id: 1, status: "completed", triggering_actor: { login: "dependabot[bot]" } }],
    })
    .once("GET", "/actions/workflows/ci.yml/runs?per_page=20&head_sha=", 200, { workflow_runs: [] })
    .once("GET", "/actions/runs?per_page=1", 200, { workflow_runs: [] });
  const answer = await call(http, "pipelines.runs", { ref: "big/x", limit: 5 }, "");
  expect([answer[0].ref, answer[0].state]).toEqual(["acme/app/runs/1", "failed"]);
  expect(answer[0].actor).toBe("dependabot[bot]");
  expect(await call(http, "pipelines.runs", { ref: "a".repeat(40), pipeline: "ci.yml" }, "")).toEqual([]);
  expect(await call(http, "pipelines.runs", { limit: 1 }, "")).toEqual([]);
});

test("a job log keeps the tail", async () => {
  const http = new FakeHttp().once("GET", "/actions/jobs/10/logs", 200, "a\nb\nc\nd");
  const answer = await call(http, "pipelines.job_log", { run: "acme/app/runs/5", job: "10", tail: 2 }, "");
  expect(answer).toEqual({ text: "c\nd", truncated: true });
});

test("a deployment is reviewed once and nothing pending is already done", async () => {
  const pending = [
    { environment: { id: 42, name: "production" }, current_user_can_approve: true, wait_timer: 0 },
    { environment: { id: 43, name: "staging" }, current_user_can_approve: true, wait_timer: 0 },
  ];
  const http = new FakeHttp()
    .once("GET", "/actions/runs/5/pending_deployments", 200, pending)
    .once("POST", "/actions/runs/5/pending_deployments", 200, [])
    .once("GET", "/actions/runs/5/pending_deployments", 200, []);
  const args = { run: "acme/app/runs/5", decision: "approve", deployments: ["production"], comment: "ok" };
  expect(await call(http, "pipelines.review_deployment", args)).toEqual({ decision: "approve", deployments: ["42"], already: false });
  expect(bodyOf(http, 1)).toEqual({ environment_ids: [42], state: "approved", comment: "ok" });
  expect(await call(http, "pipelines.review_deployment", args)).toEqual({ decision: "approve", deployments: [], already: true });
});

test("the provider's states and every yaml form of needs are read", async () => {
  const yaml =
    'name: ci\non:\n  push:\n\njobs:\n  build:\n    name: Build app\n    runs-on: ubuntu-latest\n  test:\n    needs: build\n  # comment\n  deploy:\n    needs: [build, "test"]\n  notify:\n    needs:\n      - deploy\n      - test\nenv:\n  A: 1\n';
  const run = { id: 5, path: ".github/workflows/ci.yml", head_sha: "abc", status: "completed", conclusion: "timed_out" };
  const jobs = {
    jobs: [
      { id: 1, name: "Build app", status: "completed", conclusion: "neutral" },
      { id: 2, name: "test (a)", status: "waiting" },
      { id: 3, name: "deploy / call", status: "requested" },
      { id: 4, name: "notify", status: "completed", conclusion: "success" },
    ],
  };
  const http = new FakeHttp()
    .once("GET", "/actions/runs/5/jobs", 200, jobs)
    .once("GET", "/actions/runs/5", 200, run)
    .once("GET", "/contents/", 200, { content: base64(yaml) });
  const answer = await call(http, "pipelines.run", { run: "acme/app/runs/5" }, "");
  expect(answer.state).toBe("failed");
  expect(answer.jobs.map((job: any) => [job.key, job.state, job.needs])).toEqual([
    ["build", "skipped", []],
    ["test", "waiting", ["build"]],
    ["deploy", "queued", ["build", "test"]],
    ["notify", "passed", ["deploy", "test"]],
  ]);
});
