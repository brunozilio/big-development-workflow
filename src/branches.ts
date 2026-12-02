import { flow } from "./flow.js";

const gitflow = flow({
  branch: "{issue}",
  base: "develop",
  method: "squash",
  byType: {
    Bug: { branch: "{issue}" },
    Hotfix: { branch: "{issue}", base: "main", method: "merge" },
  },
  promote: [
    { from: "develop", into: "release", method: "merge" },
    { from: "release", into: "main", method: "merge" },
  ],
});

const trunk = flow({
  branch: "{issue}",
  method: "squash",
  byType: {
    Bug: { branch: "{issue}" },
    Hotfix: { branch: "{issue}" },
  },
});

export function branches(asked) {
  if (asked.repository?.kind === "configuration") return trunk(asked);
  return gitflow(asked);
}
