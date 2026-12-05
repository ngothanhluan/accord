# Code-graph spike: which command lists the files that import or call a file

Recorded on 2026-12-05 for Phase 9 plan 08 (CG-05, 9-ac-10), before `scripts/codegraph.mjs` was written. Everything below was run by hand on this machine against a real index; no shape is assumed.

## The tool, how it was installed, telemetry

| Fact | Value |
| --- | --- |
| Package | `@colbymchenry/codegraph`, version 1.6.7 (`node <shim> --version` prints `1.6.7`) |
| Install form | global npm install by the owner (`npm i -g`), not by this plan; no install script, platform bundles are optional dependencies, npm provenance present (checked read-only before the run) |
| File the script runs | `C:/Users/Luan Ngo/AppData/Roaming/npm/node_modules/@colbymchenry/codegraph/npm-shim.js`, run as `process.execPath <shim> ...` (the path holds a space, so it is one argument and never goes through a shell) |
| Telemetry, saved choice | off: `codegraph telemetry off` was run by the owner; `telemetry status` with no environment variable set prints `Telemetry: disabled (your saved choice)` and `~/.codegraph/telemetry.json` holds `"enabled": false` |
| Telemetry, per run | every command below ran with `CODEGRAPH_TELEMETRY=0`, `DO_NOT_TRACK=1` and `CODEGRAPH_NO_DAEMON=1`; `telemetry status` then prints `Telemetry: disabled (DO_NOT_TRACK environment variable)` |
| Node | v24.21.0 (the shim starts the tool's own bundled launcher) |

## Where the index lives

`codegraph init -y <dir>` builds the index in `<dir>/.codegraph/codegraph.db` and writes nothing else into the tree (`git status --short` afterwards shows `?? .codegraph/` only). The spike used a detached worktree of ST-LN-30's base, `a5506c0a3b16b4b00c562462c95e9d89ce3a6a3d` ("claim: ST-LN-30"), under `C:/Work/accord-bench/rescore/a5506c0a3b16`: 656 tracked files, 211 of them indexed.

| Command line | Exit | Time | Output |
| --- | ---: | ---: | --- |
| `init -y .` | 0 | 23.7 s | `Indexed 211 files`, `2,808 nodes, 11,774 edges in 10.5s` (text) |

The worktree and its `.codegraph/` folder are removed after the spike (`git worktree remove --force`); the measurement run does the same for every base it indexes.

## Commands that were run (seed `packages/core/src/load/config.ts`), each with the three environment variables

| Command line (after `<shim>`) | Exit | Time | Output shape | Answers "who imports or calls this file"? |
| --- | ---: | ---: | --- | --- |
| `files -p . --json` | 0 | 0.3 s | array of `{ path, isTest, language, nodeCount, size, errors }`, one per indexed file | no: no edges |
| `query loadConfig -p . --json` | 0 | 0.3 s | array of `{ node: { id, kind, name, filePath, startLine, isExported, ... }, score }` | no: finds the symbol only |
| `callers loadConfig -p . -f <seed> --json -l 500` | 0 | 0.3 s | `{ symbol, targets, definitions: [{ definition, roots, callers: [{ id, name, kind, filePath, startLine, relationships, lines }], total, truncated }], callers, total, limit, truncated }` | partly: per symbol, needs the symbol's name; its files, without the seed itself, are the importers below (checked on two seeds) |
| `impact loadConfig -p . -f <seed> -d 1 --json` | 0 | 0.5 s | `{ symbol, depth, targets, definitions: [{ definition, affected: [{ id, name, kind, filePath, startLine }], edges, ... }], affected }`; `kind` is `file` for an importing file | partly: per symbol; depth 2 (the default) returns 128 nodes for this one symbol |
| `node -p . -f <seed> --symbols-only` | 0 | 1.2 s | markdown text: `**<file>** — 1 symbol, used by 6 files: a, b, ...`, the list cut after 8 files with `+15 more` | yes, but text and truncated |
| `affected <seed> -p . --json` (default filter, depth 5) | 0 | 0.3 s | `{ changedFiles, affectedTests, totalDependentsTraversed }`; `affectedTests` holds 108 test files, reached transitively | tests only, transitive |
| `affected <seed> -p . --json -d 1` (default filter) | 0 | 0.3 s | same shape; `affectedTests` holds the 2 test files that import the seed directly | tests only |
| `affected <seed> -p . --json -d 1 -f <glob>` | 0 | 0.3 s | same shape; `affectedTests` holds the direct importers whose path matches `<glob>`, whatever kind of file | yes, with the glob below |

### The answering command

`affected` is file based, takes the seed's path (no symbol name), and with `-f <glob>` the files that count as "tests" are whichever files the glob matches, so a glob that matches every file except the seed returns every file that imports (or calls into) the seed. Findings that make that work:

- `-d 1` is the direct dependents only. On `packages/core/src/load/config.ts` it returns exactly the 6 files `node` calls "used by 6 files" (`packages/cli/src/commands/init.ts`, `packages/cli/src/commands/worktree.ts`, `packages/cli/test/worktree.test.ts`, `packages/core/src/index.ts`, `packages/core/src/load/snapshot.ts`, `packages/core/test/frontmatter.test.ts`). On `packages/core/src/index.ts` it returns 71 files, as `node` says (71); on `packages/core/src/load/frontmatter.ts` it returns 16, as `node` says (16).
- Files that call a symbol the seed exports are inside that set: the union of `callers`' `filePath` over the seed's functions is inside the `-d 1` list on both seeds, and equal to it once the seed's own file is left out (6 files for `config.ts`, 16 for `frontmatter.ts`).
- A seed that matches the glob is returned as itself and nothing is traversed (`-f "*"` gave `affectedTests: [seed]`, `totalDependentsTraversed: 0`). So the glob must exclude the seed, and the command takes one seed per call.
- The glob that excludes exactly one path is the complement of its segments: for `a/b/c.ts` it is `/{!(a)/**,!(a),a/!(b)/**,a/!(b),a/b/!(c.ts)}`. It matches the whole path from the project root and dot folders are matched. `/**/!(config.ts)` also works, but it drops every other file named `config.ts`, so it is not used.
- A seed the index does not hold (a `.yml`, a missing path) gives `affectedTests: []` and exit 0.
- Text commands and `-q` print one path per line and are not used.

Recorded output of the answering command, seed `packages/core/src/load/config.ts` (trimmed to its shape):

```json
{
  "changedFiles": ["packages/core/src/load/config.ts"],
  "affectedTests": [
    "packages/cli/src/commands/init.ts",
    "packages/cli/src/commands/worktree.ts",
    "packages/cli/test/worktree.test.ts",
    "packages/core/src/index.ts",
    "packages/core/src/load/snapshot.ts",
    "packages/core/test/frontmatter.test.ts"
  ],
  "totalDependentsTraversed": 6
}
```

Assumption A1 (some command lists the importers or callers of a file) holds: `affected <seed> -d 1 --json -f <complement glob>`. The adapter therefore runs `init -y <dir>` once per base and `affected` once per seed; it reads `affectedTests` only.

## What the adapter must tolerate

- JSON on stdout only; stderr is not parsed. Paths come back in `/` form, relative to the indexed folder; the adapter still turns every `\` into `/`, makes each path relative to the worktree, and keeps it only when git tracks it at the base.
- A seed whose path has a character that is special in a glob (`! ( ) * ? [ ] { } , @ + \`) is not queried: the adapter cannot build an exact complement for it and says so in its return value instead of guessing.
- Exit code other than 0, output that does not parse, or no `affectedTests` array is an error that names the command, its exit code and the first line of what it printed, never an empty list.
- Each command has a time limit. `init` took 23.7 s for 211 indexed files; `affected` took 0.3 s.
