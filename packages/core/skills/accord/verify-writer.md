---
kind: reference
---

# Who writes verification.md

Only a fresh `accord-verifier` subagent writes `accord/tickets/<id>/verification.md`,
dispatched as step 3 says. Resume mode (`./resume.md`) is a fresh dispatch too:
the verifier is dispatched again with the words `resume mode`, and it writes.
The main session never writes or edits the file. It only commits it, and it
removes it when `./resume.md` says to start the verifier over. The file's `## Proposed` section is the verifier's too: the session reads its lines
as `./verify-product.md` says and records the owner's answers in the ledger, never in the file.

Its `## Intent` section is the verifier's too: show each `Gap:` line of it to the owner in the step-4 report, as a finding the owner decides; a gap never becomes a criterion and never changes a `Result:`.

## Claude Code

In Claude Code a PreToolUse hook, which `accord init` and `accord skills sync`
install in `.claude/settings.json`, refuses a Write, Edit or MultiEdit of the
file from anything but an `accord-verifier` subagent. On a refusal, dispatch
the verifier as step 3 says and never write the file another way. When the
refusal says Claude Code does not name subagents to hooks, update Claude Code.

## Cursor, Codex and Copilot

In Cursor, Codex and Copilot the rule is not enforced in this tool: no hook
there can tell which agent writes a file. Follow it anyway.

## Known gaps

- A shell command that writes the file is not stopped.
- A verifier continued with `SendMessage` is not told apart from a fresh one.

Neither is a way to verify.
