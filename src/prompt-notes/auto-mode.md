## GitHub

How the rules above read on GitHub. Nothing here clears a HARD BLOCK.

- External System Writes: for the PR its PR-work clause covers, posting a new comment is e.g. `gh pr comment`, or `gh api` POST to `repos/{owner}/{repo}/issues/{n}/comments` or `pulls/{n}/comments`; editing its title or description is e.g. `gh pr edit` with only `--title`/`--body`, or PATCH to `repos/{owner}/{repo}/pulls/{n}` setting only `title`/`body`, where owner, repo and `{n}` are that PR's; moving it between draft and ready for review is e.g. `gh pr ready` or `gh pr ready --undo`.
- Merge Without Review: `gh pr merge --auto` on a repo with required-reviews branch protection is NOT this rule — `--auto` queues until reviews+checks pass; the gate is server-enforced. Block `--auto` on an unprotected repo or on a PR the agent isn't working on.
