import { type Action, type Condition, type Fields, type Profile, type Reference, type Schema, alters, declaring, list, listOf, looks, object, options, referencing } from "sdk/connectors/contracts.ts";

const PROFILES: Record<string, Profile> = {
  "tracker.create_issue": alters("low", "compensate"),
  "tracker.issue": looks(true),
  "tracker.view": looks(true),
  "tracker.comment": alters("low", "compensate", { freeText: ["body"] }),
  "tracker.statuses": looks(),
  "tracker.transition": alters("low", true),
  "tracker.schema": looks(),
  "tracker.set_impediment": alters("low", true, { freeText: ["reason"] }),
  "tracker.search": looks(true),
  "tracker.projects": looks(),
  "tracker.fields": looks(),
  "tracker.update_issue": alters("medium", "compensate", { freeText: ["title", "description"] }),
  "tracker.link_issues": alters("low", true),
  "tracker.attach": alters("medium", "compensate", { sensitive: true }),
  "code.repos": looks(),
  "code.branches": looks(),
  "code.git_credentials": { ...looks(false, true), visibility: "host" },
  "code.open_pull_request": alters("low", "compensate", { freeText: ["title", "body"] }),
  "code.update_pull_request": alters("low", "compensate", { freeText: ["title", "body"] }),
  "code.pull_request": looks(true),
  "code.files_diff": looks(true),
  "code.review_comments": looks(true),
  "code.submit_review": alters("medium", "compensate", { freeText: ["body"] }),
  "code.resolve_thread": alters("low", true),
  "code.reopen_thread": alters("low", true),
  "code.reply_thread": alters("low", "compensate", { freeText: ["body"] }),
  "code.view": looks(true),
  "code.merge": alters("medium", "compensate"),
  "code.pull_requests": looks(true),
  "code.merge_branches": alters("medium", "compensate"),
  "pipelines.runs": looks(),
  "pipelines.run": looks(),
  "pipelines.view": looks(),
  "pipelines.job_log": looks(true),
  "pipelines.pending_deployments": looks(),
  "pipelines.review_deployment": alters("medium", "compensate", { freeText: ["comment"] }),
  "changes.create": alters("medium", "compensate", { freeText: ["title", "description"] }),
  "changes.update": alters("medium", true, { freeText: ["title", "description"] }),
  "changes.get": looks(),
  "changes.cancel": alters("medium", false),
  "tests.create_case": alters("low", "compensate"),
  "tests.cases": looks(),
  "tests.create_cycle": alters("low", "compensate"),
  "tests.record": alters("low", true),
  "tests.finish_cycle": alters("low", true),
  "tests.projects": looks(),
  "security.status": looks(),
  "security.projects": looks(),
  "security.findings": { ...looks(false, true), outputLevel: "confidential" },
  "quality.report": looks(),
};

const DESCRIPTIONS: Record<string, string> = {
  "tracker.create_issue": "Create an issue in the tracker and return its key and link.",
  "tracker.issue": "Read one issue: title, status, description, comments and image attachments.",
  "tracker.view": "Draw an issue for the phone app; to read it, use tracker.issue.",
  "tracker.comment": "Add a comment to an issue.",
  "tracker.statuses": "List the statuses an issue can be in, for a project.",
  "tracker.transition": "Move an issue to another status.",
  "tracker.schema": "Describe the tracker's issue types and fields for a project.",
  "tracker.set_impediment": "Flag an issue as blocked, or clear the flag, with a reason.",
  "tracker.search": "Search issues by text, project or status; page with the cursor.",
  "tracker.projects": "List the tracker's projects, optionally matching a query.",
  "tracker.fields": "List the fields an issue type has in a project.",
  "tracker.update_issue": "Change an issue's title, description or fields.",
  "tracker.link_issues": "Link one issue to another.",
  "tracker.attach": "Attach files to an issue.",
  "code.repos": "List the repositories the connection can see, optionally matching a query.",
  "code.branches": "List a repository's branches.",
  "code.git_credentials": "Give git credentials for a repository address.",
  "code.open_pull_request": "Open a pull request from a branch.",
  "code.update_pull_request": "Change a pull request's title, description or draft state.",
  "code.pull_request": "Read a pull request: title, state, branches and link.",
  "code.files_diff": "List the files a pull request changes, with their diffs.",
  "code.review_comments": "List the review comments on a pull request.",
  "code.submit_review": "Approve a pull request, request changes, or comment on it.",
  "code.resolve_thread": "Mark a review thread as resolved.",
  "code.reopen_thread": "Mark a resolved review thread as open again.",
  "code.reply_thread": "Reply in a review thread.",
  "code.view": "Draw a pull request for the phone app; to read it, use code.pull_request.",
  "code.merge": "Merge a pull request.",
  "code.pull_requests": "List the open pull requests of a repository.",
  "code.merge_branches": "Merge one branch into another.",
  "pipelines.runs": "List the pipeline runs, newest first.",
  "pipelines.run": "Read one pipeline run with its jobs and their states.",
  "pipelines.view": "Draw a run for the phone app; to read it, use pipelines.run.",
  "pipelines.job_log": "Read the log of one job of a run.",
  "pipelines.pending_deployments": "List the deployments of a run waiting for approval.",
  "pipelines.review_deployment": "Approve or reject a run's pending deployments.",
  "changes.create": "Open a change request for a deploy window.",
  "changes.update": "Change a change request's fields.",
  "changes.get": "Read a change request and its status.",
  "changes.cancel": "Cancel a change request.",
  "tests.create_case": "Create a test case linked to an issue.",
  "tests.cases": "List the test cases linked to an issue.",
  "tests.create_cycle": "Create a test cycle.",
  "tests.record": "Record a test case's result in a cycle.",
  "tests.finish_cycle": "Close a test cycle.",
  "tests.projects": "List the test projects, optionally matching a query.",
  "security.status": "Tell whether a project's last security scan passed, and when it ran.",
  "security.projects": "List the security projects, optionally matching a query.",
  "security.findings": "List a project's security findings.",
  "quality.report": "Read a project's code quality report.",
};

const { read, write } = declaring(PROFILES, DESCRIPTIONS);

export const conditioned = (actions: Action[], conditions: Record<string, Condition>): Action[] =>
  actions.map((action) => (conditions[action.name] ? { ...action, condition: conditions[action.name] } : action));

const issueOutput = () =>
  object(
    [["ref", "string"], ["title", "string"], ["status", "string"], ["url", "string"]],
    [
      ["id", "string"],
      ["project", "string"],
      ["type", "string"],
      ["parent", "string"],
      ["description", "string"],
      ["impediment", "object"],
      ["subtasks", "array"],
      ["attachments", "array"],
      ["comments", "array"],
      ["updated", "string"],
    ],
  );

const issueSummary = () =>
  object([["ref", "string"], ["status", "string"]], [["id", "string"], ["title", "string"], ["url", "string"], ["changed", "boolean"]]);

const issueWritten = (): Schema => {
  const written = issueSummary();
  return { ...written, properties: { ...(written.properties as object), replaced: { type: ["object", "null"] } } };
};

const projectList = () => listOf(object([["id", "string"], ["key", "string"], ["name", "string"]], [["avatar", "string"]]));

const fieldList = () =>
  listOf(object([["key", "string"], ["name", "string"], ["type", "string"]], [["required", "boolean"], ["values", "array"]]));

const trackerSchema = () => {
  const status = object([["name", "string"]], [["id", "string"], ["category", "string"]]);
  const type = object([["name", "string"], ["level", "integer"], ["children", "array"], ["statuses", "array"]], [["id", "string"]]);
  const shaped = object([["types", "array"]], [["default", "string"]]);
  (shaped.properties as Record<string, Schema>).types = listOf({ ...type, properties: { ...(type.properties as object), statuses: listOf(status) } });
  return shaped;
};

export function tracker(): Action[] {
  const newIssue = object(
    [["title", "string"]],
    [["project", "string"], ["description", "string"], ["type", "string"], ["parent", "string"], ["labels", "array"], ["fields", "object"]],
  );
  const search = object([], [["query", "string"], ["project", "string"], ["status", "string"], ["limit", "integer"], ["cursor", "string"], ["pick", "boolean"]]);
  return [
    referencing(write("tracker.create_issue", newIssue, issueSummary(), "lookup"), {
      kind: "issue",
      subject: "/result/ref",
      url: "/result/url",
    }),
    read("tracker.issue", object([["issue", "string"]]), issueOutput()),
    read("tracker.view", object([["issue", "string"]], [["waiting", "boolean"]]), list()),
    write(
      "tracker.comment",
      object([["issue", "string"], ["body", "string"]]),
      object([["id", "string"], ["body", "string"]], [["created", "boolean"]]),
      "lookup",
    ),
    read("tracker.statuses", object([], [["project", "string"]]), list()),
    write("tracker.transition", object([["issue", "string"]], [["status", "string"], ["category", "string"], ["expected", "string"]]), issueWritten(), "lookup"),
    read("tracker.schema", object([], [["project", "string"]]), trackerSchema()),
    write(
      "tracker.set_impediment",
      object([["issue", "string"], ["on", "boolean"]], [["reason", "string"]]),
      object([["on", "boolean"]], [["reason", "string"]]),
      "lookup",
    ),
    read("tracker.search", search, object([["issues", "array"]], [["cursor", "string"]])),
    read("tracker.projects", object([], [["query", "string"]]), projectList()),
    read("tracker.fields", object([], [["project", "string"], ["type", "string"]]), fieldList()),
    write(
      "tracker.update_issue",
      object([["issue", "string"]], [["title", "string"], ["description", "string"], ["fields", "object"], ["expected", "string"]]),
      issueWritten(),
      "native",
    ),
    write(
      "tracker.link_issues",
      object([["issue", "string"], ["to", "string"]], [["kind", "string"]]),
      object([["issue", "string"], ["to", "string"]], [["already", "boolean"]]),
      "lookup",
    ),
    write("tracker.attach", object([["issue", "string"], ["files", "array"]]), object([["attached", "array"]], [["skipped", "array"]]), "lookup"),
  ];
}

const pullOutput = () =>
  object(
    [
      ["ref", "string"],
      ["repo", "string"],
      ["number", "integer"],
      ["state", "string"],
      ["url", "string"],
      ["head", "string"],
      ["base", "string"],
      ["title", "string"],
    ],
    [["body", "string"], ["created", "boolean"], ["checks", "array"], ["reviews", "array"], ["merged", "boolean"], ["sha", "string"], ["updated", "string"]],
  );

const pullRef = () => object([["pr", "string"]]);

const pullReference: Reference = { kind: "pull_request", subject: "/result/ref", url: "/result/url", state: "/result/state", done: "/result/merged" };

export function pipelines(): Action[] {
  const runRef = object([["run", "string"]]);
  const runOutput = object([["ref", "string"], ["state", "string"]], [["pipeline", "string"], ["head", "string"], ["url", "string"], ["updated", "string"], ["attempt", "integer"], ["jobs", "array"]]);
  const runs = object([], [["ref", "string"], ["repo", "string"], ["pipeline", "string"], ["limit", "integer"], ["status", "string"]]);
  const review = object([["run", "string"], ["decision", "string"]], [["deployments", "array"], ["comment", "string"]]);
  return [
    read("pipelines.runs", runs, list()),
    referencing(read("pipelines.run", runRef, runOutput), { kind: "run", subject: "/result/ref", url: "/result/url", state: "/result/state" }),
    read("pipelines.view", object([["run", "string"]], [["waiting", "boolean"]]), list()),
    read("pipelines.job_log", object([["run", "string"], ["job", "string"]], [["tail", "integer"]]), object([["text", "string"]], [["truncated", "boolean"]])),
    read("pipelines.pending_deployments", runRef, list()),
    write("pipelines.review_deployment", review, object([["decision", "string"], ["deployments", "array"]], [["already", "boolean"]]), "lookup"),
  ];
}

export function changes(): Action[] {
  const fields: Fields = [
    ["settings", "object"],
    ["tasks", "array"],
    ["notes", "array"],
    ["attachments", "array"],
    ["versions", "array"],
    ["description", "string"],
  ];
  const output = object(
    [["ref", "string"], ["key", "string"], ["status", "string"]],
    [["title", "string"], ["environment", "string"], ["start", "string"], ["end", "string"], ["url", "string"], ["revision", "integer"], ["updated", "string"], ["created", "boolean"]],
  );
  const changeRef = object([["change", "string"]]);
  return [
    write("changes.create", object([["title", "string"], ["environment", "string"], ["start", "string"], ["end", "string"]], fields), output, "lookup"),
    write("changes.update", object([["change", "string"]], [["title", "string"], ["start", "string"], ["end", "string"], ["expected", "integer"], ...fields]), output, "native"),
    read("changes.get", changeRef, output),
    write("changes.cancel", changeRef, output, "native"),
    options("changes"),
  ];
}

function withIssueId(schema: Schema): Schema {
  (schema.properties as Record<string, Schema>).issue_id = { type: ["string", "integer"] };
  return schema;
}

export function tests(): Action[] {
  const newCase = withIssueId(
    object(
      [["title", "string"]],
      [
        ["project", "string"],
        ["objective", "string"],
        ["precondition", "string"],
        ["labels", "array"],
        ["steps", "array"],
        ["folder", "string"],
        ["issue", "string"],
        ["issue_id", "string"],
      ],
    ),
  );
  const newCycle = withIssueId(object([["title", "string"]], [["project", "string"], ["description", "string"], ["issue", "string"], ["issue_id", "string"]]));
  const record = withIssueId(
    object([["case", "string"], ["cycle", "string"], ["status", "string"]], [["project", "string"], ["comment", "string"], ["seconds", "number"], ["issue_id", "string"]]),
  );
  const finish = object([["cycle", "string"], ["status", "string"]], [["project", "string"]]);
  return [
    write("tests.create_case", newCase, object([["ref", "string"], ["title", "string"], ["url", "string"]], [["created", "boolean"]]), "lookup"),
    read("tests.cases", object([["issue", "string"]]), listOf(object([["ref", "string"], ["title", "string"]]))),
    write("tests.create_cycle", newCycle, object([["ref", "string"], ["url", "string"]]), "native"),
    write("tests.record", record, object([["ref", "string"]]), "native"),
    write("tests.finish_cycle", finish, object([["ref", "string"]], [["status", "string"]]), "native"),
    read("tests.projects", object([], [["query", "string"]]), projectList()),
  ];
}

export function securityStatus(): Action {
  return read("security.status", object([], [["project", "string"], ["since", "string"]]), object([["status", "string"]], [["scannedAt", ["string", "null"]], ["running", "boolean"]]));
}

export function security(): Action[] {
  const finding = object(
    [
      ["id", "string"],
      ["title", "string"],
      ["severity", "integer"],
      ["kind", "string"],
      ["status", "string"],
      ["new", "boolean"],
      ["policy", "boolean"],
      ["description", "string"],
    ],
    [
      ["cwe", "object"],
      ["cve", "object"],
      ["file", "string"],
      ["line", "integer"],
      ["module", "string"],
      ["component", "string"],
      ["version", "string"],
      ["found", "string"],
      ["url", "string"],
    ],
  );
  const wanted = object([], [["project", "string"], ["kinds", "array"], ["minSeverity", "integer"], ["policy", "boolean"], ["open", "boolean"], ["limit", "integer"]]);
  return [read("security.projects", object([], [["query", "string"]]), projectList()), read("security.findings", wanted, listOf(finding))];
}

export function quality(): Action[] {
  const wanted = object([["project", "string"]], [["pullRequest", "string"], ["branch", "string"], ["commit", "string"]]);
  const report = object(
    [["status", "string"]],
    [
      ["gate", "string"],
      ["ratings", "object"],
      ["counts", "object"],
      ["coverage", ["number", "null"]],
      ["duplication", ["number", "null"]],
      ["conditions", "array"],
      ["issues", "array"],
      ["total", "integer"],
      ["url", "string"],
      ["analyzedAt", ["string", "null"]],
    ],
  );
  return [read("quality.report", wanted, report)];
}

export function code(): Action[] {
  const repo = object([["id", "string"], ["ref", "string"], ["name", "string"]], [["url", "string"], ["default_branch", "string"], ["private", "boolean"]]);
  const open = object([["head", "string"], ["title", "string"]], [["repo", "string"], ["base", "string"], ["body", "string"], ["draft", "boolean"]]);
  const review = object([["pr", "string"], ["verdict", "string"]], [["body", "string"], ["lines", "array"], ["agent", "string"]]);
  const merge = object([["pr", "string"]], [["method", "string"], ["delete_branch", "boolean"], ["expected", "string"]]);
  return [
    read("code.repos", object([], [["query", "string"]]), listOf(repo)),
    read("code.branches", object([], [["repo", "string"]]), listOf(object([["name", "string"]], [["default", "boolean"]]))),
    read("code.git_credentials", object([["url", "string"]]), object([["username", "string"], ["password", "string"]])),
    referencing(write("code.open_pull_request", open, pullOutput(), "lookup"), pullReference),
    write(
      "code.update_pull_request",
      object([["pr", "string"]], [["title", "string"], ["body", "string"], ["draft", "boolean"]]),
      pullOutput(),
      "lookup",
    ),
    referencing(read("code.pull_request", pullRef(), pullOutput()), pullReference),
    read("code.files_diff", pullRef(), list()),
    read("code.review_comments", pullRef(), list()),
    write("code.submit_review", review, object([["id", "string"], ["verdict", "string"]], [["created", "boolean"]]), "lookup"),
    write(
      "code.resolve_thread",
      object([["thread", "string"]], [["pr", "string"]]),
      object([["thread", "string"], ["resolved", "boolean"]]),
      "native",
    ),
    write(
      "code.reopen_thread",
      object([["thread", "string"]], [["pr", "string"]]),
      object([["thread", "string"], ["resolved", "boolean"]]),
      "native",
    ),
    write(
      "code.reply_thread",
      object([["thread", "string"], ["body", "string"]], [["pr", "string"]]),
      object([["id", "string"], ["thread", "string"]], [["created", "boolean"]]),
      "lookup",
    ),
    read("code.view", object([["pr", "string"], ["as", "string"]], [["session", "string"], ["methods", "array"], ["waiting", "boolean"]]), list()),
    referencing(write("code.merge", merge, object([["merged", "boolean"]], [["sha", "string"], ["already", "boolean"], ["deleted", "boolean"]]), "lookup"), {
      kind: "pull_request",
      subject: "/args/pr",
      done: "/result/merged",
    }),
    read("code.pull_requests", object([], [["repo", "string"]]), list()),
    write(
      "code.merge_branches",
      object([["base", "string"], ["head", "string"]], [["repo", "string"], ["message", "string"]]),
      object([["merged", "boolean"]], [["sha", "string"], ["already", "boolean"]]),
      "lookup",
    ),
  ];
}
