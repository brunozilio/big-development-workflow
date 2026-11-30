Issue trackers and code hosts:
- The tool is usually the one that reads one issue or one pull request (e.g. `mcp__server__get_issue`), as in "tell me when KAN-1 is done".
- In Jira the path is `data.fields.status.name` or `fields.statusCategory.key`; prefer the category key, which does not change with the language.
