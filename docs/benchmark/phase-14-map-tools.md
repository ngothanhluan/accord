# Phase 14 map tools: two-tool run and choice

Date: 2026-12-09

## What this report says

The system map of a repository comes from a third-party tool, and two candidates exist: floorplan and archify. Before accord accepts either one, both are to be run on this repository and on a C# repository, so that the choice rests on what each tool wrote, how it refreshes, how it splits the map by part, what it costs and whether it runs on Windows.

Both tools have now been run on this repository. Each tool's upstream source was read first, and nothing was installed into a user setting: each run used a read copy of the tool's skill, in a throwaway worktree of this repository, with every network prompt and update check turned off. A Claude Code session did the model-written parts, as a user's session would. Neither tool has been run on a C# repository yet, so that column still reads `not run`, and no tool is chosen: floorplan is the candidate, and the choice waits for the C# run.

This note holds counts, yes or no answers and the tools' own file names only. When the C# run is made, nothing of the C# repository is written here but counts.

Run date and tool versions: 2026-12-09, on this repository at the merge of pull request #530. floorplan at upstream commit `94f81b46`, archify 3.3.5 at upstream commit `6aeebd39`. Windows 11, Node 24, Git Bash.

## What neither tool does on this repository

Neither tool found a business flow by itself. floorplan draws flows from HTTP routes and screens, and this repository has neither; archify's code analysis draws a module graph and no flow. Every flow on either map was written by the model, from the code it read. Both tools also miss or misplace the link from the CLI package to the core package: floorplan sends every import to the core package's index file, and archify counts the core package as an outside dependency.

## floorplan

| Question | This repository | A C# repository |
|---|---|---|
| 1. Files and folders written, each marked kept or rebuilt, and which hold local paths or remote URLs | 95 files, all in `floorplan/`. Kept: `architecture.json`, 43 files in `descriptions/`, `recent-work.json`. Rebuilt: `.gitignore`, `graph.json`, `index.html`, `serve.mjs`, `query.mjs`, `page-safety.mjs`, `.cache/` with 44 files. `graph.json`, `index.html` and `.cache/scan.json` hold the local root path and the origin URL; the kept files hold neither | not run |
| 2. Can the output live under `accord/map/`, how, and what the tool's own ignore file does there | No, not without changing the tool. Only `build.mjs` takes `--out`; the other seven scripts always use `floorplan/`. The tool writes a `.gitignore` of `*` into its folder and rewrites it on every build, so kept files can be committed only with `git add -f`, and the scan skips only a folder named `floorplan/`, so a map under `accord/map/` would be scanned as code | not run |
| 3. Refresh after a one-file change: what is run, how many files change, whether a model is called | `refresh.mjs` (25 s, no model) flags the one changed entry, then the model rewrites that one description entry and `build.mjs` runs. 4 of 51 files changed: 2 kept (one description file, `recent-work.json`) and 2 rebuilt (`graph.json`, `index.html`). `architecture.json` did not change. A revert is not undone: refresh flags the entries again and the model rewrites them | not run |
| 4. Files that hold the map, and whether two changes in two parts touch different files | `architecture.json` (parts, links, flows) and one description file per part. A change in the core package and one in the CLI package touched two different description files and left `architecture.json` alone. Two branches that refresh always conflict on `recent-work.json`, which is rewritten whole, and conflict when both add a file to the same part, because new entries go at the end of the file | not run |
| 5. Main business flows shown without help, and the file that keeps them | None found by the tool (0 routes, 0 screens). The three flows on the map (`gate ready`, `gate done`, a review round) were written by the model into `architecture.json`. 40 links marked `http` come from URL strings, 34 of them in tests | not run |
| 6. Minutes and tokens of the first build and of one refresh | First build: 7.5 minutes; about 1.3 million tokens over 8 subagents, because the tool has the model describe all 979 code files. One refresh: under 1 minute; about 6 to 8 thousand new tokens, an estimate, not a count | not run |
| 7. Windows result | Every script exited 0; the only blemish is a backslash in one printed path | not run |
| 8. Whether a fresh clone holding only the kept files rebuilds the page with no model call | Yes: `scan.mjs` and `build.mjs` exited 0 in 16 s with all 979 files described. A refresh in that clone needs one build first, because refresh compares against the rebuilt `graph.json` | not run |

## archify

| Question | This repository | A C# repository |
|---|---|---|
| 1. Files and folders written, each marked kept or rebuilt, and which hold local paths or remote URLs | One folder per diagram in `.archify/`. Kept: one `candidate.json` per diagram, holding the origin URL and no local path. Rebuilt: the page and four receipt files beside it; the receipts hold local paths, the page holds the origin URL. The code analysis writes 7 more files, one of them 68.7 MB with all source text, and its page embeds local paths. No ignore file is written | not run |
| 2. Can the output live under `accord/map/`, how, and what the tool's own ignore file does there | Yes: `finalize` with an output path under `accord/map/` passed every check and wrote the same page. One receipt with local paths always stays beside the page. The tool writes no ignore file | not run |
| 3. Refresh after a one-file change: what is run, how many files change, whether a model is called | `code-analysis drift` (102 s), the code analysis again (43 s), then the model updates the pinned commit and the cited line ranges by hand and runs `finalize`. Nothing reported the moved lines: `finalize` passed with ranges 4 lines off, because it checks that a range exists, not what it holds. A change no diagram cites leaves the map stale with no warning. 13 files changed and 9 were added under `.archify/` | not run |
| 4. Files that hold the map, and whether two changes in two parts touch different files | One `candidate.json` per diagram. A change in the core package and one in the CLI package both landed in the same architecture `candidate.json`. Two branches that refresh always conflict on its pinned-commit line | not run |
| 5. Main business flows shown without help, and the file that keeps them | None: the code analysis found 40 modules, 156 links and 2 import cycles, no flow. The architecture and the `gate ready` workflow diagrams were written by the model into their `candidate.json` files, 12,740 bytes in all | not run |
| 6. Minutes and tokens of the first build and of one refresh | First map (two diagrams and the code analysis): 7.2 minutes, about 0.2 million tokens for the whole session. One refresh: 6.5 minutes; the session that ran three refreshes used about 0.13 million tokens | not run |
| 7. Windows result | Every step ran, the real-browser check included. Three flags in the tool's own documentation were refused with exit 2 or 1 | not run |
| 8. Whether a fresh clone holding only the kept files rebuilds the page with no model call | Yes, given a checkout that holds the pinned commit: `deliver` rebuilt both pages byte for byte. Without that checkout it refuses with exit 1 | not run |

## Choice

Chosen tool: none
Committed: none
Generated: none
Refresh: none yet
Flows: none

Candidate: floorplan. Its refresh names the entries a change made stale, its map splits into one file per part, and it reads C# routes, which archify does not. The choice waits for the C# run. Before `map.tool` can accept floorplan, two gaps found here need an answer: floorplan's fixed `floorplan/` folder with its `*` ignore file against accord's committed `accord/map/`, and `recent-work.json`, which conflicts on every pair of branches that refresh.
