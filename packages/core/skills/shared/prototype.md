---
kind: reference
---

# Producing a prototype

A `ui: true` ticket needs something a reviewer can look at before the code
exists. In the `maintain` profile that something is
`accord/assets/<id>/prototype.html`, and it is derived from what the project
already looks like, not from a fresh idea of what it could look like. Every
visual option of the approach stage is built through steps 1 and 2 the same
way. This file is done when step 5
no longer reports the missing design reference; before the owner's approval
its command still fails for the approval itself.

## 1. Find the styles the project already has

Before writing any markup, find where the look of this project is defined: the
path named under `design.tokens` in `accord/config.yml`, a stylesheet or
variables file the application loads on every page, a utility-class
configuration, a components or design-system folder. Read what you find. You
are looking for the names the project uses for its colours, spacing, radii, and
type: the prototype spends those names, and inventing new ones is a redesign the
ticket did not ask for.

If you find nothing, say so on the `Derived from:` line and to the owner, and keep
going: a prototype built from nothing has to record what it was built from
instead.

## 2. Start from a single HTML file

One HTML file: a comment block at the top, an empty body. The comment block
names the ticket, a `Derived from:` line for what step 1 found, and the owner.
Build the page underneath it. The file needs no build step and no assets
folder, and it loads nothing from outside: no remote script, stylesheet, font
or image, because the owner opens it from a disk or a branch.

## 3. Put it where the gate looks

`accord/assets/<id>/prototype.html`, with `<id>` the ticket id. That folder is
this stage's own; nothing else writes into it.

## 4. Run `accord lint` and fix what it reports

Do not work from memory of the rules — run it, read the reasons, and fix what
it names.

A finding you disagree with is a question, not a licence: write it into the
ticket's `## Open questions` and stop, rather than working around the rule.

## 5. Re-run the gate

`accord gate ready <id>` is the only thing that says whether the ticket now
has what it was missing.
