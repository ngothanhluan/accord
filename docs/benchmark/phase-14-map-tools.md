# Phase 14 map tools: two-tool run and choice

Date: 2026-12-09

## What this report says

The system map of a repository comes from a third-party tool, and two candidates exist: floorplan and archify. Before accord accepts either one, both are to be run on this repository and on a C# repository, so that the choice rests on what each tool wrote, how it refreshes, how it splits the map by part, what it costs and whether it runs on Windows. Until then the only description of either tool is its own documentation, and the committed layout that documentation suggests for floorplan (commit only `architecture.json` and `descriptions/*.json`) is an assumption that no run has confirmed.

Neither tool has been run yet. Each is third-party code, so each tool's upstream source has to be checked by a person before it is installed, and the C# repository is private code that no accord session touches. Every cell below therefore reads `not run`, and no tool is chosen. The tool-neutral half of the map work (the folder `accord/map/`, the loader skip, the stale check and the absence of any agent channel) does not depend on the choice and ships without it.

This note holds counts, yes or no answers and the tools' own file names only. When the runs are made, nothing of the C# repository is written here but counts.

Run date and tool versions: not run, so no date and no version.

## floorplan

| Question | This repository | A C# repository |
|---|---|---|
| 1. Files and folders written, each marked kept or rebuilt, and which hold local paths or remote URLs | not run | not run |
| 2. Can the output live under `accord/map/`, how, and what the tool's own ignore file does there | not run | not run |
| 3. Refresh after a one-file change: what is run, how many files change, whether a model is called | not run | not run |
| 4. Files that hold the map, and whether two changes in two parts touch different files | not run | not run |
| 5. Main business flows shown without help, and the file that keeps them | not run | not run |
| 6. Minutes and tokens of the first build and of one refresh | not run | not run |
| 7. Windows result | not run | not run |
| 8. Whether a fresh clone holding only the kept files rebuilds the page with no model call | not run | not run |

## archify

| Question | This repository | A C# repository |
|---|---|---|
| 1. Files and folders written, each marked kept or rebuilt, and which hold local paths or remote URLs | not run | not run |
| 2. Can the output live under `accord/map/`, how, and what the tool's own ignore file does there | not run | not run |
| 3. Refresh after a one-file change: what is run, how many files change, whether a model is called | not run | not run |
| 4. Files that hold the map, and whether two changes in two parts touch different files | not run | not run |
| 5. Main business flows shown without help, and the file that keeps them | not run | not run |
| 6. Minutes and tokens of the first build and of one refresh | not run | not run |
| 7. Windows result | not run | not run |
| 8. Whether a fresh clone holding only the kept files rebuilds the page with no model call | not run | not run |

## Choice

Chosen tool: none
Committed: none
Generated: none
Refresh: none yet
Flows: none
