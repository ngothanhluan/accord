---
on_finding: block
---

- A statement the code at head contradicts: a README, a page of the docs folder, a code comment, a help text or a skill text that the change edits, or whose behaviour the change alters, and that says something the code in the exported head does not do; give both lines, the statement as `<path>:<line>` and the code as `<path>:<line>`; a failing case is a reader who follows the text and gets another result
- A changed behaviour whose text is left behind: a flag, a default, a name, an output line or a step that the change alters while the text that describes it still holds the old form; a failing case is the old form, quoted from the text, that no longer exists in the code
- A text the change adds that names what does not exist: a command, option, file or section named in new text that the code at head does not hold; a failing case is the name that a reader types and the answer they get
