---
on_finding: ask
---

- The stance: argue against the code as built. Assume it fails, and find the input or state where it does; the reasons the builder gave are not in this package, and none of them excuses a failure you can show
- One hostile or malformed item stops the queue, batch or loop behind it: a single bad record, message, file or row makes the code throw, hang or return early, and every item after it is lost or never processed; a failing case is a batch of 100 where item 3 is malformed and items 4 to 100 are never handled
- A small input expands without bound: memory, time, output or calls grow far faster than the input, with no cap, limit or timeout; a failing case is one short value that makes the code allocate, loop, recurse or call out thousands of times
- A value read from a library or shared object after later calls changed it: the code keeps a reference, a view or a cached result, and a later call to the same object, a retry or another request changes what it points at; a failing case is a value read after the next call that mutates or reuses the same buffer, handle or object
- A crash between two writes: the code writes in two or more steps that must stay together, and a failure after the first leaves state that a retry then duplicates or loses; name the state left behind and say what the retry does with it
- A claim true for one and false for two or more: the code is right for one item, peer, request, session or server, and wrong when there are two or more at once or in a row; a failing case names the second one and what the first one's state does to it
- The real unhappy path of each library or system API the code calls: for each call, read what its documentation says it returns or throws on an error, a timeout, a partial result, an empty input or a missing value, and check that the code handles that case and not only the case in the example
- Every finding names the way in from code, a caller as `path:line` or the trust boundary the input crosses, and one concrete input that breaks it; a finding with no way in and no input is a suspicion, and a suspicion is not reported
