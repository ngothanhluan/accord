---
on_finding: block
---

- What reaches the case: each Must or Should names what reaches it, one of a caller `path:line` in the exported head that can pass that input, a trust boundary the input enters through, or a quoted line of the description that describes the situation; `risk:` findings are always reported, and one nothing reaches says `no caller found`; a case nothing reaches is not reported, and the reply counts it on its closing `Not reported, nothing reaches them` line
- Error handling: a call that can fail whose failure is not handled, or is handled by dropping the error; a failing case is the input or state that makes the call fail and the result the caller then sees
- Retries and timeouts: a retry that repeats a call that is not safe to repeat, loops with no bound, or waits with no timeout; a failing case is the run that never ends or applies its effect twice
- Races and ordering: two steps that assume an order nothing enforces, a check followed by an act on a state that can change between them, or shared state written from two places; a failing case is the interleaving that gives a wrong or lost result
- Partial writes: a change that writes more than one file, record or field and leaves them out of step when it stops half way; a failing case is the failure at the second write and the state the first one leaves
- Resource clean-up: a file, handle, lock, process or temporary folder opened and not closed or removed on every path out, the failing ones included; a failing case is the path that leaves it behind
- Input at a trust boundary: a value that comes from outside the process (a file, an argument, an environment variable, a network reply, pull request text) used as a path, a command, a pattern or a size without a check; a failing case is the input that escapes the folder, runs as a command or exhausts memory
