---
kind: reference
---

# What the dashboard's setup items mean

`accord dashboard` ends its actions line with one `[set up: ...]` item for each step this machine still lacks, and with `[team settings: /accord-config]` when it prints any. Say each item to the owner with its one fix below, in the words the dashboard printed, and change nothing yourself. When the dashboard prints no `[set up:` item, say nothing about setup.

- `[set up: accord trust]`: the config declares a team script that this person has not allowed for its current command text. Show the owner `accord trust`, which lists each script with its digest and allows nothing; the owner runs `accord trust <kind>@<digest>` for each script they have read. Never run it for them, and never allow a script for the person. A record binds the command text, so each person runs `accord trust` again after an accord upgrade or when the script's command changes.
- `[set up: your people entry, asked at your first ticket]`: nothing is needed now. The first ticket asks for initials and adds the entry, as the `/accord` skill's `ids.md` says; no flag about the person is stored.
- `[set up: the Linear MCP server]`, `[set up: the Jira MCP server]` and `[set up: the GitHub MCP server]`: the tracker is set but this session has no MCP server for it. The person adds that tracker's MCP server to their coding agent and starts a new session. Then give the once-only text below.
- `[team settings: /accord-config]`: a team setting is changed with `/accord-config`, which walks the settings area by area.

## Once: the tracker's own GitHub integration

Say this once in the session: after the MCP server item, and in `/accord-onboard` when `accord config get tracker.adapter` prints `linear`, `jira` or `github-issues`. The team switches on the tracker's own GitHub integration and its status automation, which accord cannot check. Accord puts the key in the branch name and the pull request title, and for GitHub Issues a closing line in the pull request body; moving the issue through its statuses is the tracker's job. Write nothing, and say nothing more about it afterwards.

- Linear: switch on Linear's GitHub integration and the workflow automation of the team that owns the issues.
- Jira: either an automation rule on "Pull request merged", which works with Jira Cloud and github.com only (self-hosted source tools are not supported), or, for self-hosted GitHub, a workflow trigger of a company-managed project. That trigger looks for the key in commit messages, and the person who merges needs a commit under the email on their profile, so say whether accord's own commit subjects carry the key. Every default commit subject holds `{id}`, so with `ids.mode: tracker`, where the id is the Jira key, accord's own commits carry it and the trigger can see them; with any other id mode only the pull request's title and branch carry the key, and the automation rule on the pull request is the supported route. A team that changed `commits.subjects` checks its own subject text.
- GitHub Issues: the closing line accord writes in the pull request body is enough; GitHub closes the issue when the pull request merges into the default branch.
