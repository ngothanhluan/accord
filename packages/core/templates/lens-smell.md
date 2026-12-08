---
on_finding: block
---

- Comments that restate the code: a comment says what the next line already says, or what its name says; a failing case is a comment that repeats the code and will go stale when the code changes, so a reader trusts it over the code
- Defensive checks the types or callers rule out: a null check, a range check or a try block guards a value the type system or every caller already guarantees; a failing case is a branch that can never run, and the cost is a reader who believes the guarded case can happen
- A catch that swallows or re-wraps without context: the error is dropped, logged and ignored, or thrown again as a new error that loses the original message, the cause or the input; a failing case is a failure that surfaces later as a blank result or a message that names nothing
- An abstraction with one implementation outside a port: an interface, base class, factory or strategy with a single implementation that serves no port the project's architecture names; a failing case is a second file to read and keep in step for a choice no caller makes
- A wrapper that only forwards: a function or class whose body passes its arguments to one other call and adds nothing; the cost is one more name and one more hop between the caller and the code that does the work
- An option, parameter or flag nothing sets: every caller passes the same value, or none passes it at all; a failing case is a branch no test and no caller reaches, kept for a need nobody has stated
- A dead branch or code kept for later: unreachable code, an unused export, a commented-out block or a function with no caller; a failing case is code that is read, tested and maintained and never runs
- A near-duplicate of code that already exists: a new function or block that does what one already in the repository does, with a different name or a small change; a failing case is a fix made in one copy and missed in the other
- Logging that adds noise and no diagnosis: a line logged on every call, at every step, or with no value that tells a reader what failed or why; a failing case is a log in which the line that explains a failure cannot be found
- A magic value where the repository already holds a constant: a number, a string or a path written in place where a named constant of the project holds the same value; a failing case is a change to the constant that leaves the copy behind
- A name that drifts from the glossary: a new name for a concept the package's `## Glossary` block already names, or a name that means something else there; a package with no `## Glossary` block (a pull request review by the foreign reviewer, or a ticket claimed before the glossary was delivered) skips this check; a failing case is two names for one thing, or one name for two
- Every finding names its failing case or cost, or it is not reported: a smell with no case that goes wrong and no cost to name is a matter of taste, and taste is no finding
