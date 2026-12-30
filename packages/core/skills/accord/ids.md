---
kind: reference
---

# Ticket ids, people, dropping, and moving to lane S

Gives a ticket its id, drops a ticket whose type changed, and moves a lane M ticket to lane S, each without losing work that exists only in a worktree. `## Assigning` and the two sections after it apply when config.yml has `people`; register only when `people` exists, never create it.

## Assigning

Fetch first with
`git -c credential.interactive=never -c core.sshCommand="ssh -o BatchMode=yes" fetch`;
on failure say so and continue, since only refs already in the clone are read.
Then run `accord new ticket --type <story|bug> --lane <lane> --title "<title>"` with no id, the title the route that creates the ticket made, adding `--worktree` when the lane is M, S or R, and use the id it prints.
Never retry with an id.

## When your email is not registered

When `accord new ticket` says you are not registered, look for an older entry with
`git -c credential.interactive=never -c core.sshCommand="ssh -o BatchMode=yes" log --all -S "<email>" --oneline -- accord/config.yml`
and `git show <commit>:accord/config.yml` (the same prefix, since reading blobs can fetch in a partial clone),
and reuse those initials. If that lookup fails or finds nothing, ask the owner for initials, 2 to 4 capital
letters, suggested from `git config user.name`. Add `"<email>": <INITIALS>` under `people` in `accord/config.yml` here, in a session that works a ticket too when the route is the queue; when the file has
`people: {}`, write `people:` with the entry on the next line, indented two spaces, in its place.
Recognition names tickets and is never a gate. When the command says the initials belong to someone else,
ask for other initials.

The queue route needs no carry: its command commits your entry with the draft when origin's default branch does not list you, and prints a `people:` line.
When that line says to remove the entry here, remove it, and only it, leaving every other line of the file as it is. After `accord new ticket --worktree`, carry the entry as the `worktree.md` of the skill that ran it says.

## Merge conflicts under `people`

Keep each email once, comparing emails without regard to case. When the two sides give one email different
initials, or two different emails the same initials, ask the owner which to keep.

## Dropping instead of renaming

A ticket's type never changes and its id is never renamed. To change the type:

1. When the ticket has a worktree, first commit every change in the ticket's worktree on its claim branch and
   push it with `git push -u origin <claim branch>`, so that the next `accord worktree clean` finds nothing that
   exists only there. Then offer the owner, as `./ask.md` says, the line `Rejected: <the ticket's title> — <the reason>`
   for the team's conventions; add `--rejected` to the command below only on an explicit yes (the drop commit
   then appends `- Rejected: <title> — <reason>` to `accord/product/conventions.md`; without it that file stays as it is).
   Then run `accord drop <id> --reason "<reason>"` with the owner's reason. It pushes a branch
   made from the default branch that holds the ticket file, set to dropped with that reason, and each record the
   ticket lists under `research:` that the default branch lacks, and prints
   `branch:`, `base:` and `title:` lines (and `rejected:` with the flag). Open that pull request with
   `gh pr create --head <branch> --base <base> --title "<title>" --body "<reason>"` when `gh` is available,
   otherwise ask the owner to open it; it waits for the owner's merge like other ticket work. When a rule
   accepted in the ticket is not in the conventions yet, `accord drop` also prints a `not written:` line for it,
   or a `cannot be written:` line with the reason, which you show the owner, and, when any can be written,
   `write them:` with a command. Run that command before the drop's pull request is merged, open its pull request
   like the drop's, and let the owner merge it. Tell the owner to
   close this session once the pull request is opened, because `accord worktree clean` keeps a worktree that a
   live session holds. Never delete a claim branch to drop a ticket: once the pull request is merged,
   `accord worktree clean` deletes it and its worktree.
2. Create the new ticket with `accord new ticket --type <the other type> --lane <lane> --title "<the dropped ticket's title>" --related <the dropped ticket's id>`, always passing
   `--lane`: the dropped ticket's lane, except `L` for a new epic and `M` for a story or bug made from an epic.
3. Copy into it the dropped ticket's frontmatter keys `title`, `ui`, `ui_repo`, `design`, `parent`, `depends_on`,
   `research` and `tracker`, where present, and every section below its frontmatter except `## Dropped`; the
   copied sections replace the template's sections.
4. Never copy `id`, `type`, `status`, `lane`, `approved_hash`, `ac_hash`, `verified`, `verified_hash` or
   `verified_commit`. When the change is between an epic and a story or bug, do not copy `parent` either.
5. In the copied sections, remove every `@test:<id>` tag from the scenarios and change the gherkin
   `Feature: <old id>` line to the new id.
6. The owner approves the new ticket again.

In a session that works the dropped ticket, `accord new ticket` is refused: run step 1 there, then say to
open a new session in the main checkout and do steps 2 to 6 there.

## Moving to lane S

Only during the intent interview of a lane M ticket, on the owner's yes, as the intent stage of `/accord` says. The ticket keeps its
id, branch and worktree, and this same session goes on with it.

1. Refuse the move, say why and that the ticket stays lane M, and stop, when `## Open questions` holds an unchecked
   `- [ ]` item, when the ticket's frontmatter holds an uncommented `approved_hash:` line, or when
   `git log --full-history -G '^approved_hash:' --format=%h <origin's default branch>..HEAD -- accord/tickets/<id>.md`
   prints a commit.
2. In the ticket's worktree, run `git status --porcelain --untracked-files=all`. When it lists a path other than
   `accord/tickets/<id>.md`, paths under `accord/tickets/<id>/` and `.md` records under `accord/research/` that the
   ticket lists under `research:` and origin's default branch does not hold, do not move: name those paths, say the
   ticket stays lane M, and stop. Otherwise commit only those records: run `git add -A`, which that check limits to them,
   and `git commit -m "<subject>"` when anything is staged, `<subject>` being the line `accord subject intent <id> before the move to lane S` prints.
3. First move every line of evidence in the `## Intent`, `## Acceptance criteria`, `## Open questions` and
   `## Approach` sections, verbatim, into a new record under `accord/research/`, listed under the ticket's `research:`
   key, as the intent stage of `/accord` says; skip this when they hold none. Then, in `accord/tickets/<id>.md`,
   replace the `lane:` line with `lane: "S"`, and replace the `## Intent`,
   `## Acceptance criteria`, `## Open questions` and `## Approach` sections, headings included, with `## Understood`
   and `## Done when`, one line each, written from the intent interview already held, with no new interview, then
   `## Scope`, written as step 1 of the accord skill's lane S steps says. Keep `## Vetoes`, `## Decisions` and
   `## Corrections` verbatim, and every other frontmatter key as it is.
4. Commit the ticket file and any record step 3 made with
   `git commit -m "<subject>" -- accord/tickets/<id>.md` (the line `accord subject intent <id> moved to lane S` prints) followed by the path of each such record, push with
   `git push -u origin <claim branch>`, then follow the Continue steps of `/accord` for `<id>` and go on at its step 2 in this same
   session, where the anchor prints `Lane: S` and the lane S steps go on from step 1 on the same id, branch and
   worktree.

Done when the ticket file reads `lane: "S"` on the claim branch, pushed, and no path outside the ticket's own was left uncommitted.
