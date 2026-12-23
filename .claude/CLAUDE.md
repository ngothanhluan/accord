<!-- GSD:project-start source:PROJECT.md -->

## Project

**accord**

Accord is a contract for AI-assisted software delivery: a conventional folder in each repository where intent, EARS requirements, Gherkin acceptance criteria, and design references are recorded before an agent writes code, plus a CLI that checks that contract deterministically. Intent, approach, plan, build, review and verify are stages a ticket passes through, worked by one person or shared by a team; no gate reads who anyone is. Everyone works through a coding agent: Claude Code, Cursor, Codex, or Copilot. It is an open-source personal project (MIT); the author is the first user.

**Core Value:** An agent cannot start a story without captured intent and acceptance criteria, and cannot finish one without independent verification against them.

### Constraints

- **Tech stack**: TypeScript monorepo — `core` (pure), `cli`, `mcp`; skill definitions live in `core` as data; distributed via npx — matches how AI-tool users install things
- **Isomorphic core**: core must not import `node:fs` or `node:child_process` outside loaders — a pure core is testable and portable without a filesystem, and `mcp` stays an empty workspace after D-117
- **No API keys**: accord never calls a model itself — team members have subscriptions, not keys
- **Compatibility**: skill workflows are one definition per role, rendered for Claude Code, Cursor, Copilot, and Codex, and what is rendered today stays identical across them. Since 2026-11-22 new work is designed, built and proven in Claude Code first: nothing new is researched or built for the other three until the owner reopens it, and a behaviour that works only in Claude Code is declared as a parity exception in `docs/design.md`
- **Cross-platform**: CLI must run on Windows and POSIX — author develops on Windows; teams are mixed
- **Independence**: adapter `none` must be fully usable; nothing may require a tracker or Figma
- **Naming**: npm `accord` is held by an abandoned package; publish scoped unless the name is reclaimed
- **Attribution**: commits authored solely by the author

<!-- GSD:project-end -->

<!-- GSD:stack-start source:research/STACK.md -->

## Technology Stack

## Decisions

### 1. CLI framework: commander 15 (confidence: MEDIUM)

| Code | Meaning |
|------|---------|
| 0 | Gate PASS / lint clean (warnings allowed) |
| 1 | Gate FAIL or lint errors; reasons printed; deterministic |
| 2 | Usage or environment error: bad args, no accord folder, unreadable config, schema file missing |

### 2. YAML: `yaml` 2.9 core schema with numerics kept as strings (confidence: HIGH, verified by running)

| Input | Default core schema | Core + `customTags` filter | YAML 1.1 (`version: '1.1'`) |
|-------|--------------------|----------------------------|-----------------------------|
| `2026-08-12` | `"2026-08-12"` (string) | string | `Date` object |
| `confirmed: no` | `"no"` | `"no"` | `false` |
| `id: 1e3` | `1000` | `"1e3"` | `1000` |
| `id: 0123` | `123` | `"0123"` | `83` (octal) |
| `0x1F` | `31` | `"0x1F"` | `31` |
| `b: true` / `n: ~` | boolean / null | boolean / null | boolean / null |

### 6. Build and publish (confidence: HIGH for facts, MEDIUM for choices)

| Item | Decision | Rationale |
|------|----------|-----------|
| Version pin | `init` writes `.github/workflows/accord.yml` with `npx --yes @<scope>/accord@<version>` using the CLI's own `package.json` version, and writes the same version into `config.yml`. A mismatch is a hard refusal on every repository-reading command (`lint`, `gate ready`, `gate done`, `status`, `new ticket`): exit 2, with a message naming the pinned version, the running version, and the fix command. Comparison is exact string equality — no semver range, no tolerance. There is no bypass flag and no environment variable; only `--version` and `--help` are exempt, because `--version` is what a person types to diagnose the mismatch. | D-94, D-95. PITFALLS.md §11, whose "(or warns, per profile)" parenthetical is superseded: a warning is what an agent ignores, and D-88 makes `maintain` the looser profile everywhere else, so a profile-dependent pin inverted the semantics. The CLI itself never spawns npm/npx (§12). |
| `.gitattributes` | `* text=auto eol=lf` plus `test/fixtures/**/crlf-* -text` | Source is LF on every OS; CRLF fixtures are byte-preserved on Windows checkout. |

### 7. Tests: vitest 5, fixture repos, JSON goldens, two-OS matrix (confidence: HIGH for API, MEDIUM for approach)

- **Runner:** vitest 5.0.0, `test.environment: 'node'`, `pool: 'forks'` (forks isolate `process.chdir`-style state and are the safer choice on Windows).
- **Goldens:** `await expect(result).toMatchFileSnapshot('test/__golden__/<fixture>.<command>.json')` on the structured `GateResult` / `Finding[]` / `StatusRow[]`, never on ANSI text. `vitest -u` regenerates. A handful of text-render tests run with `NO_COLOR=1`.
- **In-process runner:** `runCli(argv, { cwd, stdout, stderr })`; commander `exitOverride` + `configureOutput` make it possible. `cwd` is passed explicitly into `load/`, never read from `process.cwd()` in core.
- **One real spawn:** `execFile(process.execPath, ['dist/cli.js', 'status'], { cwd: tmp })`. Spawning `node` by absolute path sidesteps the `.cmd` EINVAL problem entirely; never spawn `accord.cmd` or `npx`.
- **Write-path tests:** copy a fixture into `fs.mkdtemp`, run `init` / `new`, compare a sorted directory listing plus file contents to a golden; re-run and assert the "already exists" refusal.
- **Path invariant:** a test asserts no `\` appears in any `Finding.path` or `status` output on Windows (`path.posix` everywhere in core).
- **CI:** `strategy.matrix: { os: [ubuntu-latest, windows-latest], node: [22, 24] }`, `fail-fast: false`; rely on `.gitattributes` (not `core.autocrlf`) so local Windows clones behave like the runner.

## What NOT to Use

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| gray-matter | js-yaml 3 (YAML 1.1 date/boolean coercion), no release since 2019, CRLF handling issues | `yaml` 2.9 + hand-rolled split |
| js-yaml | YAML 1.1 by default (Norway problem, dates become `Date`) | `yaml` |
| `yaml` with `schema: 'json'` | Throws on any unquoted plain scalar; BAs write those constantly | core schema + `customTags` filter |
| picocolors / chalk | picocolors colours unconditionally on win32 and under `CI`; chalk adds size for nothing | `node:util` `styleText` |
| cli-table3 / table | Unicode box drawing breaks legacy Windows consoles; extra deps | ASCII `padEnd` table |
| `child_process.spawn('npx' \| 'npm')` | EINVAL on Windows since Node 20.12.2 without `shell: true`; never needed | Read own `package.json` version; spawn only `node` (by `process.execPath`) or `.exe` binaries if ever required |
| `__dirname` for templates | Undefined in ESM | `new URL('../templates/x', import.meta.url)` + `fileURLToPath` |
| `path.join` for stored or printed paths | Backslashes on Windows leak into files and break POSIX teammates | `path.posix.join` |
| TypeScript 7.x | typescript-eslint 8.69 peers on `<6.1` | TypeScript 5.9.3 until the lint toolchain supports 7 |
| Node 20 in `engines` | EOL 2026-04-30; commander 15 and vitest 5 refuse it | `>=22.12.0` |
| zod as the schema source | JSON output is lossy for refinements; the team-facing contract should be JSON | Hand-written JSON Schema 2020-12 |
| A Markdown parser in v0.1 | 25+ transitive packages to answer two questions the scanner answers | Fence-aware scanner behind a `sections()` interface |

<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->

<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->

<!-- GSD:architecture-end -->

<!-- GSD:skills-start source:skills/ -->

<!-- GSD:skills-end -->

<!-- GSD:profile-start -->

<!-- GSD:profile-end -->
