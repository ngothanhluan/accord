---
on_finding: block
---

- The conventions in force: each rule of the `## Conventions` block of the package, which holds the rules of the default branch, is kept by the change; a failing case is a changed line that breaks a rule, quoted, with the rule it breaks
- Layers and ports: a change that crosses a layer or uses a port the conventions name in a way they do not allow, such as a call from a lower layer into a higher one or a module reached around its port; a failing case is the import or call that crosses, with the rule it crosses
- The nearest existing pattern: a new pattern, helper or structure where the repository already has one for the same job; name that file; a failing case is two ways to do one thing in the same repository
