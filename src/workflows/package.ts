import { workflow, on } from "sdk";
import { admits, arrivals, release } from "../release/index.js";
import config from "../release.ts";
import { reconcile } from "../reconcile.js";

export default workflow({
  schema_version: 1,
  reconcile,
  name: "package",
  groups: { admits: admits(config) },
  triggers: arrivals(config).map((filter) => on("item.step.finished", filter, { route: "accepting", title: config.labels.title })),
  steps: [release(config)],
});
