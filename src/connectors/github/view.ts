import { fail, listIn, optionalText, text } from "sdk/connectors/index.ts";
import { changeNodes, mergeNodes, reviewNodes } from "../../native/change.ts";
import { pipelineNodes } from "../../native/pipeline.ts";
import { changeShape, pipelineShape } from "../../ui/development/raw.ts";
import type { MergeMethod } from "../../ui/development/types.ts";
import { type Api } from "./api.ts";
import { filesDiff, pullRequest, reviewComments } from "./code.ts";
import { run } from "./pipelines.ts";

const NAME = "GitHub";

type Args = Record<string, any>;

export function changeView(api: Api, args: Args) {
  const pr = text(args, "pr");
  const as = text(args, "as");
  const waiting = args?.waiting === true;
  if (as !== "change" && as !== "review" && as !== "merge") return fail("permanent", `${JSON.stringify(as)} is not change, review or merge`);
  const threads = as === "review" ? reviewComments(api, { pr }) : [];
  const change = changeShape(pr, pullRequest(api, { pr }), as === "merge" ? [] : filesDiff(api, { pr }), threads);
  if (as === "review") return reviewNodes(change, { editable: waiting, session: optionalText(args, "session") });
  if (as === "merge") return mergeNodes(change, { ready: waiting, methods: listIn(args?.methods) as MergeMethod[] });
  return changeNodes(change, NAME);
}

export function runView(api: Api, args: Args) {
  const ref = text(args, "run");
  return pipelineNodes(pipelineShape(ref, run(api, { run: ref })), NAME);
}
