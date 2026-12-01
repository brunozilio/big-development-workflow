import { expect, test } from "bun:test";

import { failure } from "../connector.ts";
import { FakeHttp, bodyOf, call, carries, marked, pull, reposPage } from "./helpers.ts";

test("an open pull request of the branch is reused", async () => {
  const http = new FakeHttp().once("GET", "/repos/acme/app/pulls?head=acme%3Abig%2Fx", 200, [pull("open", null)]);
  const answer = await call(http, "code.open_pull_request", { repo: "acme/app", head: "big/x", base: "main", title: "T" });
  expect([answer.ref, answer.created]).toEqual(["acme/app#7", false]);
  expect([answer.repo, answer.number]).toEqual(["acme/app", 7]);
  expect(http.sent).toHaveLength(1);
  expect(http.sent[0].headers?.authorization).toBe("Bearer ght");
});

test("a new pull request carries the invisible marker", async () => {
  const http = new FakeHttp().once("GET", "/pulls?head=", 200, []).once("POST", "/repos/acme/app/pulls", 201, pull("open", null));
  const answer = await call(http, "code.open_pull_request", { head: "big/x", base: "main", title: "T", body: "corpo" }, "k1");
  expect(answer.created).toBe(true);
  const sent = bodyOf(http, 1);
  expect(carries(sent.body ?? "", "k1")).toBe(true);
  expect(sent.head).toBe("big/x");
});

test("a race on create finds the pull request that won", async () => {
  const http = new FakeHttp()
    .once("GET", "/pulls?head=", 200, [])
    .once("POST", "/pulls", 422, { message: "A pull request already exists for acme:big/x." })
    .once("GET", "/pulls?head=", 200, [pull("open", null)]);
  const answer = await call(http, "code.open_pull_request", { repo: "acme/app", head: "big/x", base: "main", title: "T" });
  expect(answer.created).toBe(false);
});

test("merging a merged pull request is a success", async () => {
  const http = new FakeHttp().once("GET", "/repos/acme/app/pulls/7", 200, pull("closed", "2024-01-01T00:00:00Z"));
  const answer = await call(http, "code.merge", { pr: "acme/app#7", delete_branch: false });
  expect(answer).toEqual({ merged: true, already: true, sha: "m1", deleted: false });
  expect(http.sentTo("PUT", "/merge")).toHaveLength(0);
  expect(http.sentTo("DELETE", "/git/refs")).toHaveLength(0);
});

test("merge deletes the head branch and a failed delete keeps the merge", async () => {
  const http = new FakeHttp()
    .once("GET", "/pulls/7", 200, pull("open", null))
    .once("PUT", "/pulls/7/merge", 200, { merged: true, sha: "s9" })
    .once("DELETE", "/repos/acme/app/git/refs/heads/big/x", 204, "")
    .once("GET", "/pulls/7", 200, pull("closed", "2024-01-01T00:00:00Z"))
    .once("DELETE", "/git/refs/heads/big/x", 422, { message: "Reference does not exist" });
  const answer = await call(http, "code.merge", { pr: "acme/app#7" });
  expect(answer).toEqual({ merged: true, already: false, sha: "s9", deleted: true });
  const again = await call(http, "code.merge", { pr: "acme/app#7" });
  expect(again.deleted).toBe(false);
});

test("a branch from a fork is not deleted", async () => {
  const forked = pull("open", null);
  forked.head.repo.full_name = "someone/app";
  const http = new FakeHttp().once("GET", "/pulls/7", 200, forked).once("PUT", "/pulls/7/merge", 200, { merged: true, sha: "s9" });
  const answer = await call(http, "code.merge", { pr: "acme/app#7" });
  expect(answer.deleted).toBe(false);
  expect(http.sentTo("DELETE", "/git/refs")).toHaveLength(0);
});

test("merge sends the method and the head it saw and a moved head is a conflict", async () => {
  const http = new FakeHttp()
    .once("GET", "/pulls/7", 200, pull("open", null))
    .once("PUT", "/pulls/7/merge", 200, { merged: true, sha: "s9" })
    .once("GET", "/pulls/7", 200, pull("open", null))
    .once("PUT", "/pulls/7/merge", 409, { message: "Head branch was modified" });
  const args = { pr: "acme/app#7", method: "squash", delete_branch: false };
  expect(await call(http, "code.merge", args)).toEqual({ merged: true, already: false, sha: "s9", deleted: false });
  expect(bodyOf(http, 1)).toEqual({ merge_method: "squash", sha: "abc" });
  expect((await failure(call(http, "code.merge", args))).kind).toBe("conflict");
});

test("a pull request reads checks and reviews", async () => {
  const checks = {
    check_runs: [
      { name: "ci", status: "completed", conclusion: "success" },
      { name: "lint", status: "in_progress", conclusion: null },
    ],
  };
  const reviews = [{ id: 1, user: { login: "ana" }, state: "APPROVED", body: marked("ok", "k/review/0/1"), submitted_at: "2024-01-01T00:00:00Z" }];
  const http = new FakeHttp()
    .once("GET", "/pulls/7", 200, pull("open", null))
    .once("GET", "/commits/abc/check-runs", 200, checks)
    .once("GET", "/pulls/7/reviews", 200, reviews);
  const answer = await call(http, "code.pull_request", { pr: "acme/app#7" }, "");
  expect(answer.checks[0]).toEqual({ name: "ci", state: "passed", url: null });
  expect(answer.checks[1].state).toBe("running");
  expect(answer.reviews[0].author).toBe("ana");
  expect(answer.reviews[0].verdict).toBe("approve");
  expect(answer.reviews[0].body).toBe("ok");
  expect([answer.state, answer.ref]).toEqual(["open", "acme/app#7"]);
});

test("a review already carrying the key is not submitted again", async () => {
  const http = new FakeHttp().once("GET", "/pulls/7/reviews", 200, [{ id: 3, state: "APPROVED", body: marked("lgtm", "rk") }]);
  const answer = await call(http, "code.submit_review", { pr: "acme/app#7", verdict: "approve" }, "rk");
  expect(answer).toEqual({ id: "3", verdict: "approve", created: false });
});

test("a verdict on one's own pull request goes as a comment with the same text", async () => {
  const refused = { message: "Unprocessable Entity", errors: ["Review Can not request changes on your own pull request"] };
  const http = new FakeHttp()
    .once("GET", "/pulls/7/reviews", 200, [])
    .once("POST", "/pulls/7/reviews", 422, refused)
    .once("POST", "/pulls/7/reviews", 200, { id: 5, state: "COMMENTED" });
  const args = { pr: "acme/app#7", verdict: "request_changes", body: "corrija", lines: [{ path: "src/a.rs", line: 3, body: "aqui" }] };
  const answer = await call(http, "code.submit_review", args, "rk3");
  expect(answer).toEqual({ id: "5", verdict: "request_changes", created: true, as: "comment" });
  const again = bodyOf(http, 2);
  expect(again.event).toBe("COMMENT");
  expect(String(again.body).startsWith("corrija")).toBe(true);
  expect(again.comments[0].body).toBe("aqui");
});

test("a review with lines is submitted with its event", async () => {
  const http = new FakeHttp().once("GET", "/pulls/7/reviews", 200, []).once("POST", "/pulls/7/reviews", 200, { id: 4, state: "CHANGES_REQUESTED" });
  const args = { pr: "acme/app#7", verdict: "request_changes", body: "veja", lines: [{ path: "src/a.rs", line: 3, body: "aqui" }] };
  const answer = await call(http, "code.submit_review", args, "rk2");
  expect(answer.created).toBe(true);
  const sent = bodyOf(http, 1);
  expect(sent.event).toBe("REQUEST_CHANGES");
  expect(sent.comments[0]).toEqual({ path: "src/a.rs", line: 3, body: "aqui", side: "RIGHT" });
  const wrong = await failure(call(http, "code.submit_review", { pr: "acme/app#7", verdict: "nah" }, ""));
  expect(wrong.kind).toBe("permanent");
});

test("an agent's review comes back with the agent as its author", async () => {
  const first = new FakeHttp().once("POST", "/pulls/7/reviews", 200, { id: 5, state: "COMMENTED" });
  const args = { pr: "acme/app#7", verdict: "comment", agent: "reviewer", lines: [{ path: "src/a.rs", line: 3, body: "aqui" }] };
  await call(first, "code.submit_review", args, "");
  const said = String(bodyOf(first, 0).comments[0].body ?? "");
  const threads = {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            nodes: [
              {
                id: "T1",
                isResolved: false,
                isOutdated: false,
                path: "src/a.rs",
                line: 3,
                comments: { nodes: [{ id: "C1", body: said, createdAt: "x", author: { login: "ana" } }] },
              },
            ],
          },
        },
      },
    },
  };
  const http = new FakeHttp().once("POST", "/graphql", 200, threads);
  const read = await call(http, "code.review_comments", { pr: "acme/app#7" }, "");
  expect([read[0].agent, read[0].body]).toEqual(["reviewer", "aqui"]);
});

test("review threads and their resolution go through graphql", async () => {
  const threads = {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            nodes: [
              {
                id: "T1",
                isResolved: false,
                isOutdated: false,
                path: "a.rs",
                line: 2,
                comments: { nodes: [{ id: "C1", body: "x", createdAt: "2024-01-01T00:00:00Z", author: { login: "ana" } }] },
              },
            ],
          },
        },
      },
    },
  };
  const http = new FakeHttp()
    .once("POST", "/graphql", 200, threads)
    .once("POST", "/graphql", 200, { data: { resolveReviewThread: { thread: { id: "T1", isResolved: true } } } })
    .once("POST", "/graphql", 200, { errors: [{ message: "Could not resolve to a node" }] });
  const read = await call(http, "code.review_comments", { pr: "acme/app#7" }, "");
  expect([read[0].author, read[0].thread]).toEqual(["ana", "T1"]);
  expect([read[0].path, read[0].line, read[0].resolved]).toEqual(["a.rs", 2, false]);
  expect(bodyOf(http, 0).variables).toEqual({ owner: "acme", name: "app", number: 7 });
  expect(await call(http, "code.resolve_thread", { thread: "T1" })).toEqual({ thread: "T1", resolved: true });
  expect((await failure(call(http, "code.resolve_thread", { thread: "T9" }))).kind).toBe("permanent");
});

test("files diff lists every changed file", async () => {
  const http = new FakeHttp().once("GET", "/pulls/7/files?per_page=100&page=1", 200, [
    { filename: "a.rs", status: "modified", additions: 1, deletions: 2, patch: "@@" },
  ]);
  const answer = await call(http, "code.files_diff", { pr: 7 }, "");
  expect([answer[0].path, answer[0].change]).toEqual(["a.rs", "modified"]);
});

test("a bad repo never reaches the api", async () => {
  const http = new FakeHttp();
  expect((await failure(call(http, "code.pull_request", { pr: "../x#1" }, ""))).kind).toBe("permanent");
  expect(http.sent).toHaveLength(0);
});

test("merging a branch into another reports when there was nothing to merge", async () => {
  const http = new FakeHttp().once("POST", "/repos/acme/app/merges", 201, { sha: "f00" }).once("POST", "/repos/acme/app/merges", 204, "");
  const args = { base: "release", head: "develop" };
  expect(await call(http, "code.merge_branches", args, "m1")).toEqual({ merged: true, already: false, sha: "f00" });
  expect(await call(http, "code.merge_branches", args, "m1")).toEqual({ merged: true, already: true });
  await failure(call(http, "code.merge_branches", { base: "release", head: "a..b" }, "m2"));
});

test("a rate limited answer is classified with its wait", async () => {
  const http = new FakeHttp().respond("GET", "/pulls/7", { status: 429, body: "{}", headers: { "retry-after": "12" } });
  const refused = await failure(call(http, "code.merge", { pr: "acme/app#7" }));
  expect([refused.kind, refused.retryAfter]).toEqual(["rate_limited", 12000]);
});

test("the repositories are listed page by page until a short page", async () => {
  const http = new FakeHttp()
    .once("GET", "/user/repos?per_page=100&page=1&", 200, reposPage(0, 100))
    .once("GET", "/user/repos?per_page=100&page=2&", 200, reposPage(100, 3));
  const listed = await call(http, "code.repos", {});
  expect(listed).toHaveLength(103);
  expect(listed[101]).toEqual({ id: "101", ref: "acme/r101", name: "r101", url: "https://github.com/acme/r101", default_branch: "main", private: false });
  expect(http.sent).toHaveLength(2);
});

test("the repositories can be filtered by name", async () => {
  const http = new FakeHttp().once("GET", "/user/repos?per_page=100&page=1&", 200, reposPage(0, 12));
  const listed = await call(http, "code.repos", { query: "R1" });
  expect(listed.map((repo: any) => repo.ref)).toEqual(["acme/r1", "acme/r10", "acme/r11"]);
});

test("the suggestion for a folder is the exact remote or else the repository named like it", async () => {
  const http = new FakeHttp().always("GET", "/user/repos?per_page=100&page=1&", 200, reposPage(0, 12));
  expect(await call(http, "code.options", { names: ["acme/r10", "r1"] })).toEqual([{ value: "acme/r10", label: "acme/r10" }]);
  expect(await call(http, "code.options", { names: ["other/r11", "r11"] })).toEqual([{ value: "acme/r11", label: "acme/r11" }]);
  expect(await call(http, "code.options", { names: ["nada"] })).toEqual([]);
  expect(http.sent).toHaveLength(3);
});

test("the open pull requests of a repository are listed", async () => {
  const http = new FakeHttp().once("GET", "/repos/acme/app/pulls?state=open", 200, [pull("open", null)]);
  const answer = await call(http, "code.pull_requests", { repo: "acme/app" });
  expect(answer[0].ref).toBe("acme/app#7");
  expect(answer[0].head).toBe("big/x");
});

test("the branches mark the default one", async () => {
  const http = new FakeHttp()
    .once("GET", "/repos/acme/app/branches", 200, [{ name: "dev" }, { name: "main" }])
    .once("GET", "/repos/acme/app", 200, { default_branch: "main" });
  expect(await call(http, "code.branches", {})).toEqual([
    { name: "dev", default: false },
    { name: "main", default: true },
  ]);
});

test("refs name the repository and fall back to the connection's repository", async () => {
  const found = { number: 12, state: "open", head: { sha: "s" } };
  const http = new FakeHttp()
    .always("GET", "/repos/o/r/pulls/12", 200, found)
    .always("GET", "/repos/acme/app/pulls/7", 200, found)
    .always("GET", "/check-runs", 200, { check_runs: [] })
    .always("GET", "/reviews", 200, []);
  expect((await call(http, "code.pull_request", { pr: "o/r#12" }, "")).repo).toBe("o/r");
  expect((await call(http, "code.pull_request", { pr: 7 }, "")).repo).toBe("acme/app");
  await failure(call(http, "pipelines.run", { run: "o/r/runs/x" }, ""));
});

test("a merge that expects another head is refused by GitHub and nothing is deleted", async () => {
  const http = new FakeHttp().once("GET", "/pulls/7", 200, pull("open", null)).once("PUT", "/pulls/7/merge", 409, { message: "Head branch was modified" });
  const refused = await failure(call(http, "code.merge", { pr: "acme/app#7", expected: "seen" }));
  expect(refused.kind).toBe("conflict");
  expect(JSON.parse(http.sentTo("PUT", "/merge")[0].body ?? "null").sha).toBe("seen");
  expect(http.sentTo("DELETE", "/git/refs")).toHaveLength(0);
});

test("a thread opens again and takes a reply once", async () => {
  const http = new FakeHttp()
    .once("POST", "/graphql", 200, { data: { unresolveReviewThread: { thread: { id: "T1", isResolved: false } } } })
    .once("POST", "/graphql", 200, { data: { node: { comments: { nodes: [{ id: "C1", body: "x" }] } } } })
    .once("POST", "/graphql", 200, { data: { addPullRequestReviewThreadReply: { comment: { id: "C2" } } } });
  expect(await call(http, "code.reopen_thread", { thread: "T1" })).toEqual({ thread: "T1", resolved: false });
  expect(await call(http, "code.reply_thread", { thread: "T1", body: "Feito", pr: "acme/app#7" }, "k9")).toEqual({ id: "C2", thread: "T1", created: true });
  const sent = bodyOf(http, 2).variables;
  expect([sent.thread, carries(sent.body, "k9")]).toEqual(["T1", true]);
  const again = new FakeHttp().once("POST", "/graphql", 200, { data: { node: { comments: { nodes: [{ id: "C2", body: marked("Feito", "k9") }] } } } });
  expect(await call(again, "code.reply_thread", { thread: "T1", body: "Feito" }, "k9")).toEqual({ id: "C2", thread: "T1", created: false });
});

test("the review is drawn from the pull request, its files and its threads", async () => {
  const thread = { id: "T1", isResolved: false, path: "a.rs", line: 2, comments: { nodes: [{ id: "C1", body: "x", createdAt: "2024-01-01T00:00:00Z", author: { login: "ana" } }] } };
  const http = new FakeHttp()
    .once("POST", "/graphql", 200, { data: { repository: { pullRequest: { reviewThreads: { nodes: [thread] } } } } })
    .once("GET", "/repos/acme/app/pulls/7", 200, pull("open", null))
    .once("GET", "/check-runs", 200, { check_runs: [] })
    .once("GET", "/pulls/7/reviews", 200, [])
    .once("GET", "/pulls/7/files", 200, [{ filename: "a.rs", status: "modified", additions: 1, deletions: 0, patch: "@@ -1 +1,2 @@\n a\n+b" }]);
  const nodes = await call(http, "code.view", { pr: "acme/app#7", as: "review", waiting: true }, "");
  expect(nodes.map((one) => one.kind)).toEqual(["title", "tabs", "fold"]);
  expect(nodes[1].tabs[0].nodes.at(-1).files[0].threads[0]).toMatchObject({ id: "T1", line: 2, resolved: false });
  expect((await failure(call(new FakeHttp(), "code.view", { pr: "acme/app#7", as: "x" }, ""))).kind).toBe("permanent");
});
