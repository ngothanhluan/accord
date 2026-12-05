---
on_finding: block
---

- A changed behaviour with no test: the change adds or alters what the code does and no test in the change would fail if that behaviour broke; a failing case is the behaviour that can regress with every test still green
- A test that cannot fail: it asserts something true whatever the code does, catches the failure it should report, or is skipped; a failing case is the change to the code under test that leaves the test green
- A test that restates the implementation: it repeats the code's own steps or constants in the expected value; a failing case is a correct change to the code that breaks the test, or a wrong one that does not
- A test of a getter or a setter, or one that only asserts on mocks: it checks that a stored value comes back or that a stub was called, and observes no behaviour; a failing case is a test that stays green when the behaviour it is named for is deleted
- An edge the description names with no test: a case the description of the change lists (an empty input, a limit, a failure) that no test in the change runs; a failing case is the listed edge, quoted, with no test that reaches it
