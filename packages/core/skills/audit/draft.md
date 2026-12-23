---
kind: reference
---

# Drafting conventions: `/accord-audit`

The draft is yours; the owner decides every line. You never edit code or linter configuration, and you never merge the pull request.

1. Run `accord audit` and read its `fact:` lines. `layout` and `languages` say where the code is and what it is written in; `linter-rules` lists the rules the linter config turns on.
2. Read sample code from the folders `layout` names, in the languages `languages` names: enough files to see how names, errors, helpers, imports and tests are written. Do not read what the facts already settle.
3. Propose 10-20 convention lines on naming, error handling, where helpers live, imports and test style, and also layers and ports (which folder may import which) and which pattern the code uses for what, read from the folder layout and the sample code. Each line has evidence: how many tracked files follow it and how many break it, counted with a search, and one `file:line` that follows it and, only when the count of breaking files is more than zero, one `file:line` that breaks it. Do not propose a line you cannot count.
4. Give each line an `enforced by:` value. Write a rule id only when that id is in the `linter-rules` fact read in step 1 and the rule enforces the line; any other id is never written. Otherwise write `prose`, and offer to queue a draft ticket through `/accord queue <idea>` that turns the rule on, because the old code may break it in many places. Never turn a rule on here.
5. Ask the owner one line at a time, as `./ask.md` says. Show the line, its evidence and its `enforced by:` value, then offer yes (recommended when the evidence holds), an edited line, or no. A no drops the line from this draft. Never ask about two lines at once.
6. Write only the accepted lines to a file outside the repository, each as `- <convention> — enforced by: <rule id or prose>` on one line of at most 300 characters, and run `accord conventions write <file>`. On exit 2 show the message, fix the line it names with the owner, and run it again. It prints `branch:`, `base:` and `title:` and pushes a branch of its own; nothing else changes.
7. Open the pull request when `gh` is available with `gh pr create --head <branch> --base <base> --title "<title>" --body "Convention lines the owner accepted in /accord-audit."`, using the lines it printed; otherwise show the `branch:` line and ask the owner to open it.
8. Say the pull request waits for the owner. Do not merge it, with or without admin rights: once merged these lines reach every executor brief.

## Folder scan: observed behaviour

When the owner names a folder, draft what its code does today. A line from the scan is behaviour seen, never a rule: it may be a bug, and no agent receives it.

1. Read the files of that folder only, and the tests that name them. Do not read the rest of the repository.
2. Draft up to 10 lines, each a behaviour in your own words with `evidence: <path>#<symbol>` and `seen: <YYYY-MM-DD>`, written `<behaviour> — evidence: <path>#<symbol> — seen: <YYYY-MM-DD>`, with ` — test: <path>` added when a test pins it. Give the path and symbol only: copy no literal value, key, customer name or code line.
3. Ask about one line at a time, as `./ask.md` says. Show the line and offer yes (recommended when the code shows it), an edited line, or no.
4. Write each yes line as `add: <line>` to a file outside the repository and run `accord candidates write <file>`. Write each no as `not a rule: <text> — <reason>` with the owner's own reason, and run `accord rules write <file>`, so the line is not drafted again. Put every line of one kind in one file and run each command once: its branch holds one run a day, and when it says the branch already exists on origin, stop until the owner merges or closes that pull request, and never delete the branch. Each command prints `branch:`, `base:` and `title:` and pushes a branch of its own; on any other exit 2 show the message, fix the line it names with the owner, and run it again.
5. Open the pull request of each as step 7 above says, saying the pull request waits for the owner. A separate pull request carries each file; a scan never edits a ticket.
