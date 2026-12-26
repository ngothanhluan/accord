// Phase 10.1.1 D-01, D-02, D-03: the five narrow pull request lenses as core data (the checklists of templates/pr-lens-<id>.md, read through parseLens), the `## Lenses` block that names them beside a team's
// own lenses, and the `Coverage:` contract (which changed files every reviewer reply must cover, which are exempt and why, and the check that names the files a reply left out). Rulings followed: the blocks
// are labelled `(core)` and `(team)` so a team lens named like a core one stays apart (Finding 13); the `design` lens holds the smell checklist after its own items (D-18 Ruling), so the five lenses stay five
// and the smell items are written once; coverage is by full path, from the host's raw and numstat reads and never from the abbreviated `## Stat` (D-03 Ruling). Pure: the host hands core the changes and the text.
import { normaliseText } from '../load/frontmatter.js';
import { templates } from '../generated/templates.js';
import { LENS_DIR, parseLens, SMELL_LENS } from './spec.js';
import type { LensFile } from './spec.js';

/** D-01: the five pull request lenses, in the order a package prints them and a reviewer is dispatched. */
export const PR_LENS_IDS = ['intent', 'failure-paths', 'tests', 'docs', 'design'] as const;
export type PrLensId = (typeof PR_LENS_IDS)[number];

const templateOf = (id: PrLensId): LensFile => parseLens(`${LENS_DIR}pr-lens-${id}.md`, templates[`pr-lens-${id}.md`]);

/**
 * D-01, D-02: the five lenses as shipped text, no `paths`, mode `block`, no problem. Each is read through the same parser as a team lens under the stem `pr-lens-<id>`, because `intent` is a built-in name that
 * `parseLens` refuses for a file; the lens is then named `<id>`. D-18 Ruling: the `design` body is its own items, a blank line, then the SMELL_LENS items.
 */
export const PR_LENSES: LensFile[] = PR_LENS_IDS.map((id) => {
  const read = templateOf(id);
  const body = id === 'design' ? `${read.body.trim()}\n\n${SMELL_LENS.body.trim()}\n` : read.body;
  return { ...read, name: id, body };
});

const edge = (text: string): string => text.replace(/^\n+|\n+$/g, '');

/** A team lens's name in a package: one named like a core lens is told apart by `team:`. */
const teamLabel = (l: LensFile): string => ((PR_LENS_IDS as readonly string[]).includes(l.name) ? `team:${l.name}` : l.name);

/**
 * D-02: the blocks of `## Lenses`, without the heading. Each core lens as `### Lens <id> (core)`, a line naming the agent and the lens to dispatch it with, a blank line and the checklist; then each team lens, in
 * the order given, as `### Lens <name> (team)`, a line with its `on_finding` (kept on each finding), its paths and the same dispatch, a blank line and its checklist untouched. A blank line between blocks.
 * A team lens named like a core lens is printed as `team:<name>`, so its reviewer, its replay row and its owner-facing lines stay apart from the core lens.
 */
export function lensesSection(team: LensFile[]): string {
  const core = PR_LENSES.map((l) => `### Lens ${l.name} (core)\ndispatch accord-foreign-reviewer with lens ${l.name}\n\n${edge(l.body)}`);
  const own = team.map((l) => {
    const paths = l.paths === undefined || l.paths.length === 0 ? 'every change' : l.paths.join(', ');
    const label = teamLabel(l);
    return `### Lens ${label} (team)\non_finding: ${l.mode}, kept on each finding; paths: ${paths}; dispatch accord-foreign-reviewer with lens ${label}\n\n${edge(l.body)}`;
  });
  return [...core, ...own].join('\n\n');
}

/** D-03: lock files by exact base name, never by pattern, so a file named to look like one (`x.lock`, `Cargo.lock.md`) stays required. */
export const LOCK_FILES: readonly string[] = [
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'Gemfile.lock',
  'composer.lock',
  'poetry.lock',
  'Pipfile.lock',
  'uv.lock',
  'go.sum',
  'packages.lock.json',
  'pubspec.lock',
  'mix.lock',
  'flake.lock',
  'Podfile.lock',
  'gradle.lockfile',
];

/** One change of a pull request as the host reads it from git: the raw status letter, the modes (the new one is the mode at head), and whether numstat showed `-` for it. */
export interface ChangedFile {
  path: string;
  status: string;
  oldMode?: string;
  newMode?: string;
  binary: boolean;
}

export interface ExemptFile {
  path: string;
  reason: string;
}

/** A control character (C0, DEL or C1) in a name: it could break a line of the package or forge a heading in it. */
const unprintable = (text: string): boolean =>
  [...text].some((ch) => {
    const n = ch.codePointAt(0) ?? 0;
    return n < 0x20 || (n >= 0x7f && n <= 0x9f);
  });

/** Code point order, the same on every runtime. */
const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const exemptReason = (c: ChangedFile): string | undefined => {
  if (c.status.startsWith('D')) return 'deleted at head';
  if (c.newMode === '160000') return 'submodule';
  if (c.newMode === '120000') return 'symlink';
  if (c.binary) return 'binary';
  if (LOCK_FILES.includes(c.path.slice(c.path.lastIndexOf('/') + 1))) return 'lock file';
  if (unprintable(c.path)) return 'name not printable';
  return undefined;
};

/**
 * D-03: split the changes into the full paths every reply must cover and the exempt ones with their reason, each list sorted by code point. The first reason, in the order deleted at head, submodule, symlink,
 * binary, lock file, name not printable, wins; every other change is required.
 */
export function coverageOf(changes: readonly ChangedFile[]): { required: string[]; exempt: ExemptFile[] } {
  const required: string[] = [];
  const exempt: ExemptFile[] = [];
  for (const c of changes) {
    const reason = exemptReason(c);
    if (reason === undefined) required.push(c.path);
    else exempt.push({ path: c.path, reason });
  }
  required.sort(byCodePoint);
  exempt.sort((a, b) => byCodePoint(a.path, b.path));
  return { required, exempt };
}

/** The two ways a line says a path was not read; the reason follows. */
const SKIPPED = [' — skipped: ', ' - skipped: '];

/** Every way to read the rest of a block line as a path and what follows it: the whole text, a path before a skipped marker, and the same inside backticks. */
function candidates(rest: string): { path: string; tail: string | undefined }[] {
  const out: { path: string; tail: string | undefined }[] = [];
  out.push({ path: rest, tail: undefined });
  for (const sep of SKIPPED) {
    for (let at = rest.indexOf(sep); at !== -1; at = rest.indexOf(sep, at + 1)) out.push({ path: rest.slice(0, at), tail: rest.slice(at + sep.length) });
  }
  if (rest.startsWith('`')) {
    const inner = rest.slice(1);
    for (let at = inner.indexOf('`'); at !== -1; at = inner.indexOf('`', at + 1)) {
      const after = inner.slice(at + 1);
      if (after === '') out.push({ path: inner.slice(0, at), tail: undefined });
      else {
        const sep = SKIPPED.find((s) => after.startsWith(s));
        if (sep !== undefined) out.push({ path: inner.slice(0, at), tail: after.slice(sep.length) });
      }
    }
  }
  return out;
}

/**
 * D-03: whether `reply` covers every path of `required`. The reply must open with the line `Coverage:` (leading blank lines allowed, a byte order mark and CRLF read as LF); the block is the lines starting
 * with `- ` that follow, blank lines before the first of them skipped, up to the first blank or other line after it. A line covers a path when it is `- <path>` or `` - `<path>` ``, optionally followed by ` — skipped: <reason>` (or ` - skipped: `); a skip is
 * listed to the owner, never counted as read. A line for a path that is not required is ignored, and text after the block counts for nothing. `missing` keeps the order of `required`.
 */
export function checkCoverage(reply: string, required: readonly string[]): { started: boolean; missing: string[]; skipped: ExemptFile[] } {
  const lines = normaliseText(reply).split('\n');
  const first = lines.findIndex((l) => l.trim() !== '');
  if (first === -1 || lines[first] !== 'Coverage:') return { started: false, missing: [...required], skipped: [] };
  const wanted = new Set(required);
  const covered = new Set<string>();
  const skipped: ExemptFile[] = [];
  let items = 0;
  for (const line of lines.slice(first + 1)) {
    // review IN-05: blank lines between `Coverage:` and the first item are skipped; after an item a blank line ends the block
    if (items === 0 && line.trim() === '') continue;
    if (!line.startsWith('- ')) break;
    items++;
    const hit = candidates(line.slice(2)).find((c) => wanted.has(c.path));
    if (hit === undefined) continue;
    covered.add(hit.path);
    if (hit.tail !== undefined) skipped.push({ path: hit.path, reason: hit.tail.trim() });
  }
  return { started: true, missing: required.filter((p) => !covered.has(p)), skipped };
}

/** The name as the package prints it: a control character becomes `\uXXXX`, so no name can break a line or open a heading in the package (T-10.1.1-21). */
const printable = (text: string): string =>
  [...text].map((ch) => (unprintable(ch) ? `\\u${(ch.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}` : ch)).join('');

/** D-03: the body of `## Coverage`, one `- <path>` per required path, or `(none)`. The host writes the heading. */
export const coverageSection = (required: readonly string[]): string => (required.length === 0 ? '(none)' : required.map((p) => `- ${printable(p)}`).join('\n'));

/** D-03: the body of `## Exempt from coverage`, one `- <path> — <reason>` per exempt change, or `(none)`. A name with a control character is printed escaped. The host writes the heading. */
export const exemptSection = (exempt: readonly ExemptFile[]): string => (exempt.length === 0 ? '(none)' : exempt.map((e) => `- ${printable(e.path)} — ${e.reason}`).join('\n'));

/** The reasons an exempt file can carry, in the order a count line prints them; `not exported: <why>` all count as `not exported`. */
const EXEMPT_REASONS: readonly string[] = ['deleted at head', 'submodule', 'symlink', 'binary', 'lock file', 'name not printable', 'not exported'];

/**
 * The line that opens the exempt section: `exempt: <n> <reason>, ...`, the number of exempt files per reason in the fixed order of `EXEMPT_REASONS` (any other reason after them, in code point
 * order), or undefined when no file is exempt. It lets a reader see at a glance how many changed files no reviewer reads, per reason. It holds reason words and numbers only and names no path, so a
 * crafted file name cannot reach it.
 */
export function exemptCounts(exempt: readonly ExemptFile[]): string | undefined {
  const counts = new Map<string, number>();
  for (const e of exempt) {
    const reason = e.reason.startsWith('not exported') ? 'not exported' : e.reason;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  if (counts.size === 0) return undefined;
  const others = [...counts.keys()].filter((r) => !EXEMPT_REASONS.includes(r)).sort(byCodePoint);
  const parts = [...EXEMPT_REASONS.filter((r) => counts.has(r)), ...others].map((r) => `${counts.get(r)} ${r}`);
  return `exempt: ${parts.join(', ')}`;
}

/** The list items of the first section headed `heading`, the section ending at the next `## ` line; undefined when no such heading. `(none)` is no item. */
function itemsOf(lines: readonly string[], heading: string): string[] | undefined {
  const at = lines.findIndex((l) => l.trimEnd() === heading);
  if (at === -1) return undefined;
  const items: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.startsWith('## ')) break;
    if (line.startsWith('- ')) items.push(line.slice(2));
  }
  return items;
}

/**
 * D-03: the required and exempt lists a package carries, read back from its own `## Coverage` and `## Exempt from coverage` sections. Only the first such heading of the text counts: the CLI writes them
 * before any repository text, so a later heading a conventions block or a diff could hold forges nothing (T-10.1.1-21). A package with no `## Coverage` heading gives an error string; a missing exempt
 * section reads as no exempt file.
 */
export function readCoverage(packageText: string): { required: string[]; exempt: ExemptFile[] } | string {
  const lines = normaliseText(packageText).split('\n');
  const required = itemsOf(lines, '## Coverage');
  if (required === undefined) return 'the package has no ## Coverage section: make it with accord diff-package';
  const exempt = (itemsOf(lines, '## Exempt from coverage') ?? []).map((item) => {
    const at = item.lastIndexOf(' — ');
    return at === -1 ? { path: item, reason: '' } : { path: item.slice(0, at), reason: item.slice(at + 3) };
  });
  return { required, exempt };
}

/** A change over this many changed lines also gets the integration reviewer, and its five core lenses run per area. */
export const INTEGRATION_LINES = 1500;

/**
 * Every reviewer to dispatch for a package, as the names and the body of its `## Reviewers` section: one per lens of `## Lenses`, then the integration reviewer over INTEGRATION_LINES changed lines,
 * then the security reviewer when `security` says the patterns matched or could not be read. A closing round's threads reviewer is not listed: `accord review-rounds` decides the round.
 */
export function reviewersSection({ lenses, lines, security }: { lenses: readonly LensFile[]; lines: number; security: boolean }): { names: string[]; body: string } {
  const rows: [string, string][] = [...PR_LENS_IDS, ...lenses.map(teamLabel)].map((name) => [name, 'this package']);
  if (lines > INTEGRATION_LINES) {
    rows.push(['integration', `this package; over ${INTEGRATION_LINES} changed lines the five core lenses run per area, and this reviewer reads only the interfaces and links between the areas`]);
  }
  if (security) rows.push(['security', 'the second package (--security)']);
  return { names: rows.map(([name]) => name), body: rows.map(([name, reads]) => `- ${name} — ${reads}`).join('\n') };
}
