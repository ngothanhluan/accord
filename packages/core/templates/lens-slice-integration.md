---
on_finding: block
---

- The package lists, under `## Earlier slices touched`, each earlier slice whose delivered files this slice changed, with the acceptance criteria that slice covers. For each criterion, check that it still holds after this slice's change to those files
- A step the criterion relies on was removed, reordered or made conditional: read the changed lines of the file and follow the scenario's Given, When and Then through them
- An interface the criterion calls or returns changed: a parameter, a return value, a thrown error, an exported name or a file format that the earlier slice's code or tests still use in the old form
- A test of that criterion was changed or deleted in this slice: a test the earlier slice wrote for the criterion now asserts less, asserts something else, or is gone
- Every finding names the criterion `ac-<n>`, the changed `path:line` of this slice, and the input or state where the criterion now fails; a finding with no changed line and no failing input is a suspicion, and a suspicion is not reported
