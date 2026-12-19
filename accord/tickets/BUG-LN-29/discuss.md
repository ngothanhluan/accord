# Discuss: BUG-LN-29

## Gray areas
- failure and data loss — which folder the verifier is handed when the plan also has a slice in the ui_repo repository: that slice's worktree, or always the clone (ac-3) — D-03
- measurement rules — a screen word does not count when it touches an underscore, sits between two letters or digits joined by a dot, or is inside an outline placeholder; a hyphen and a slash do not join, so `show-more` still counts (ac-1) — Ruling: as stated — a real screen step loses its warning, or an API step written with a hyphen or slash keeps one
- measurement rules — only double quotes, backticks and doc strings count as values; single quotes stay prose because an English apostrophe would otherwise hide a real screen word (ac-1) — Ruling: as stated — a team that writes API values in single quotes keeps a warning it can turn off
- scope edges — the new ready refusal of an undeclared ui_repo name applies to every lane with no claim cut-off, since lanes M, L and P are already refused at done and ui_repo exists only from 0.36.0 (ac-2) — Ruling: as stated — a lane S or R ticket with a wrong name gets one error at ready that 0.36.0 did not give, fixed by one frontmatter edit
- interfaces — the new ready refusal is a new rule id that is LOCKED in the floor and listed in ready only, so no strictness key is added and done keeps its finding inside gate.ui-evidence-missing (ac-2) — Ruling: as stated — a team cannot lower a ready error that done would raise later anyway
