// ST-LN-83 07-07 (D-05) `accord diff-package <base> <head> [--security]`: the review package of any two commits, for a review of code or a pull request accord
// did not build. It has no ticket, plan or round, so it is not `review-package <id>`; it prints what a reviewer reads, a deterministic changed-line count the size
// rule reads, and with `--security` the security sections review-package builds. git only, literal argument arrays, no shell, and nothing here writes to the repository.
// Phase 8.5 D-14, D-23, R-9: after the title the package carries the default branch's `## Conventions` and the range's own `## Product files changed` (the foreign reviewer's
// blocks), unless `--pr <url>` names another repository's pull request, which gets one line saying none; the CLI tells this repository's pull request from another's by comparing the
// link with origin's URL, and runs no network command: `--pr` alone prints where to fetch from. `--out <file>` writes only into the git-ignored report folder (`.accord-reports/_diff/`).
// Phase 10.1.1 D-05: with `--out` the head commit is also exported there (`load/export-head.ts`), and the package names that folder.
// Phase 10.1.1 D-01, D-02, D-03: right after the title the package lists `## Coverage` (every changed file a reviewer reply must cover, by full path from git's raw and numstat reads) and
// `## Exempt from coverage`; the main package then names `## Lenses`: the five core lenses and each team lens of the default branch whose paths match. The CLI decides both, never the model.
// After them `## Reviewers` lists everyone to dispatch: one per lens, the integration reviewer for a large change and the security reviewer when the second package has something to judge.
import { execFileSync } from 'node:child_process';
import {
  BUILT_IN_LENS_NAMES,
  coverageOf,
  coverageSection,
  exemptCounts,
  exemptSection,
  fetchLine,
  isRunnableLens,
  MAP_LAYOUTS,
  mapExcludes,
  mapLayoutOf,
  lensesSection,
  lensMatches,
  otherRepositoryLine,
  parseLens,
  productBlocks,
  pullRequestOf,
  repositoryOf,
  reviewersSection,
  unknownRepositoryLine,
} from '@accord-dev/accord-core';
import type { ChangedFile, ExemptFile, LensFile } from '@accord-dev/accord-core';
import { exportHead } from '../load/export-head.js';
import type { HeadExport } from '../load/export-head.js';
import { defaultRefOf, UsageError } from '../load/fs.js';
import { readLensFiles } from '../load/lens-files.js';
import { mapFilesLine, packageDiff, rereadBatches, why } from '../load/package-diff.js';
import { originUrl, productChange, readProductText } from '../load/product.js';
import { assertAgentFile, DIFF_FOLDER, writeAgentFile } from '../load/report.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { quote } from './brief.js';
import { NONE as NO_TRIGGER, securitySections, securityText } from './review-package.js';

/** The commit a ref names, as its full sha. A ref that starts with `-` is refused before any git call could read it as an option. */
function commitOf(root: string, ref: string): string {
  if (ref.startsWith('-')) throw new UsageError('not a git ref: ' + ref);
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    throw new UsageError('unknown ref: ' + ref);
  }
}

/** Lines added plus lines removed over `range`; a binary file's `-` counts 0. Renames are not followed, so a moved file counts as removed and added: the total never reads low. */
function changedLines(root: string, range: string, paths: readonly string[]): number {
  const out = execFileSync('git', ['diff', '--numstat', '--no-color', '--no-ext-diff', '--no-renames', range, '--', ...paths], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  let total = 0;
  for (const line of out.split('\n')) {
    if (line === '') continue;
    const [added, removed] = line.split('\t');
    total += (/^[0-9]+$/.test(added) ? Number(added) : 0) + (/^[0-9]+$/.test(removed) ? Number(removed) : 0);
  }
  return total;
}

/**
 * D-03: every change of `range` as git reports it, by full path: the modes and status from `git diff --raw -z`, and from `--numstat -z` whether the file is binary (`-` for both counts).
 * Renames are not followed, so a moved file is a deletion and an addition and both stay in the list. NUL-separated, so no name is quoted or cut.
 */
function changedFiles(root: string, range: string, paths: readonly string[]): ChangedFile[] {
  const git = (args: string[]): string =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  const binary = new Set<string>();
  for (const entry of git(['diff', '--numstat', '-z', '--no-color', '--no-ext-diff', '--no-renames', range, '--', ...paths]).split('\0')) {
    const first = entry.indexOf('\t');
    const second = first < 0 ? -1 : entry.indexOf('\t', first + 1);
    if (second >= 0 && entry.startsWith('-\t-\t')) binary.add(entry.slice(second + 1));
  }
  const parts = git(['diff', '--raw', '-z', '--no-color', '--no-ext-diff', '--no-renames', '--no-abbrev', range, '--', ...paths]).split('\0');
  const files: ChangedFile[] = [];
  for (let i = 0; i < parts.length; i++) {
    const meta = parts[i] as string;
    if (!meta.startsWith(':')) continue;
    const [oldMode, newMode, , , status] = meta.slice(1).split(' ');
    const path = parts[++i];
    if (path === undefined || path === '' || status === undefined) continue;
    files.push({ path, status, ...(oldMode === undefined ? {} : { oldMode }), ...(newMode === undefined ? {} : { newMode }), binary: binary.has(path) });
  }
  return files;
}

/** D-05: a required file the export left out (or whose folder it left out) is not one a reviewer can read from the export, so it moves to the exempt list as `not exported: <why>`. */
function applyExport(coverage: { required: string[]; exempt: ExemptFile[] }, exported: HeadExport | undefined): { required: string[]; exempt: ExemptFile[] } {
  if (exported === undefined || exported.notExported.length === 0) return coverage;
  const required: string[] = [];
  const exempt = [...coverage.exempt];
  for (const path of coverage.required) {
    const said = shown(path);
    const left = exported.notExported.find((n) => n.path === said || said.startsWith(n.path + '/'));
    if (left === undefined) required.push(path);
    else exempt.push({ path, reason: `not exported: ${left.why}` });
  }
  exempt.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { required, exempt };
}

/**
 * D-02, T-10.1.1-25: the team lenses of this repository's review: the lens files of the default branch (a branch cannot add or weaken a lens of its own review), the runnable ones that are not a built-in
 * name, kept when their `paths:` match a changed path, by name. A lens folder that cannot be read stops the command (WR-01): a package that names fewer lenses than the default branch holds is the silent loss to avoid.
 */
function teamLenses(root: string, changed: string[]): LensFile[] {
  const read = readLensFiles(root, defaultRefOf(root));
  if (read.error !== undefined) throw new UsageError(`cannot read the team lenses: ${read.error}`);
  return read.lenses
    .map((l) => parseLens(l.path, l.text))
    .filter((l) => isRunnableLens(l) && !(BUILT_IN_LENS_NAMES as readonly string[]).includes(l.name) && lensMatches(l, changed, []))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * R-9: `accord diff-package --pr <url>` with no base and head: where the pull request's commits come from, for the skill to fetch (the CLI fetches nothing): `repository: this` and
 * `fetch: origin pull/<n>/head`, `repository: other <owner>/<repo>` and `fetch: https://github.com/<owner>/<repo>.git pull/<n>/head`, or `repository: unknown - <why>` and no fetch line.
 */
function decision(ctx: CommandContext, link: string): number {
  const pull = pullRequestOf(link);
  const where = repositoryOf(pull, originUrl(ctx.root));
  const fetch = fetchLine(where, pull);
  const said = where.kind === 'this' ? 'this' : where.kind === 'other' ? `other ${where.owner}/${where.repo}` : `unknown - ${where.why}`;
  ctx.stdout.write(`repository: ${said}\n` + (fetch === undefined ? '' : `fetch: ${fetch}\n`));
  return 0;
}

export function diffPackage(ctx: CommandContext, base: string | undefined, head: string | undefined, options: { security?: boolean; pr?: string; out?: string }): number {
  if (base === undefined && head === undefined) {
    if (options.pr === undefined) throw new UsageError('give <base> and <head>, or --pr <url> alone to see where its commits are fetched from');
    if (options.security === true || options.out !== undefined) throw new UsageError('--pr with no <base> and <head> only says where to fetch from; give --security or --out with <base> and <head>');
    return decision(ctx, options.pr);
  }
  if (base === undefined || head === undefined) throw new UsageError('give both <base> and <head>, or neither with --pr <url>');
  if (options.out !== undefined) {
    assertAgentFile(DIFF_FOLDER, options.out);
    // review IN-08: `head-<12 hex>` and `head-<12 hex>.tar` are the head export's folder and its tar in the same report folder
    if (/^head-/i.test(options.out)) throw new UsageError(`--out never takes a name that starts with head-, the names of the head export: ${shown(options.out)}; nothing was written`);
  }
  const baseSha = commitOf(ctx.root, base);
  const headSha = commitOf(ctx.root, head);
  const range = `${baseSha}...${headSha}`;
  // whose review this is: this repository's (no link, or a link of this repository's own pull request), another repository's, or one accord cannot place; read from the link and origin's URL alone
  const where = options.pr === undefined ? ({ kind: 'this' } as const) : repositoryOf(pullRequestOf(options.pr), originUrl(ctx.root));
  // the committed system map is for the person: a package of a reviewer neither shows a line of the configured tool's committed map files nor counts them among the changes a reply must cover.
  // This repository's setting says nothing of another repository's files, so a pull request that is not known to be this repository's leaves nothing out.
  const mapLayout = where.kind === 'this' ? mapLayoutOf(ctx.snapshot) : MAP_LAYOUTS.none;
  const noMap = mapExcludes(mapLayout);
  let pkg;
  let lines: number;
  let changes: ChangedFile[];
  try {
    // def undefined: no merge from a default branch is left out, since these two commits are the whole question
    pkg = packageDiff(ctx.root, { base: baseSha, head: headSha, def: undefined, allowPlainLog: false, parts: true, mapLayout });
    // a path the package reads again by its literal name is shown, so its lines count and a reply covers it
    const again = rereadBatches(pkg.reread);
    lines = changedLines(ctx.root, range, noMap) + again.reduce((n, batch) => n + changedLines(ctx.root, range, batch), 0);
    changes = [...changedFiles(ctx.root, range, noMap), ...again.flatMap((batch) => changedFiles(ctx.root, range, batch))];
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw new UsageError(`cannot diff ${base}...${head}: ${why(e)}`);
  }
  // D-05: with `--out` the head is exported and the package names the folder (`Export:` after `Head:`) and what the export left out, before any other section; a stdout-only run exports nothing
  const exported = options.out === undefined ? undefined : exportHead(ctx.root, headSha);
  const title = `# Diff package ${base}...${head}\nBase: ${baseSha}\nHead: ${headSha}\n${exported === undefined ? '' : `Export: ${exported.dir}\n`}Changed lines: ${lines}`;
  // D-03: the files a reply must cover and those it need not, from git, in full; right after the title, before any repository text
  const coverage = applyExport(coverageOf(changes), exported);
  // the committed map files the package left out are named after the items, never listed as items: a reply need not cover them, and no line of them is shown
  const mapLine = mapFilesLine(pkg.mapFiles);
  const exemptCount = exemptCounts(coverage.exempt);
  const covered = [
    `## Coverage\n${coverageSection(coverage.required)}${mapLine === undefined ? '' : '\n\n' + mapLine}`,
    `## Exempt from coverage\n${exemptCount === undefined ? '' : exemptCount + '\n'}${exemptSection(coverage.exempt)}`,
  ];
  const notExported =
    exported === undefined
      ? []
      : [`## Not exported\n${exported.notExported.length === 0 ? '(none)' : exported.notExported.map((n) => `- ${n.path} — ${n.why}`).join('\n')}`];
  // D-23, R-5: with `--out` the text is written through the one writer of agent files and stdout says what a skill reads: the changed-line count, then the path, then the export folder.
  const emit = (text: string, after: string[] = []): number => {
    const file = options.out === undefined ? undefined : writeAgentFile(ctx.root, DIFF_FOLDER, options.out, text);
    ctx.stdout.write(file === undefined ? text : [`Changed lines: ${lines}`, `file: ${file}`, `export: ${exported?.dir ?? ''}`, ...after, ''].join('\n'));
    return 0;
  };
  // 8.5-ac-19: the security package holds the checklist and what it matches, and no product text.
  if (options.security === true) return emit(securityText([title, ...covered, ...notExported].join('\n\n'), securitySections(ctx.snapshot, pkg.diff, pkg.changed, true, { root: ctx.root, head: headSha }, pkg.unread)));
  // D-14: this repository's review gets the default branch's conventions and the range's change; another repository's gets one line.
  const product =
    where.kind === 'this'
      ? productBlocks('foreign-reviewer', {
          conventions: readProductText(ctx.root, { from: 'default', ref: defaultRefOf(ctx.root) }),
          changed: productChange(ctx.root, baseSha, headSha),
        })
      : [where.kind === 'other' ? otherRepositoryLine(where.owner, where.repo) : unknownRepositoryLine(where.why)];
  // D-01, D-02: the lenses to dispatch: the five core lenses always, and for this repository's review each team lens of the default branch that matches the change
  const team = where.kind === 'this' ? teamLenses(ctx.root, changes.map((c) => c.path)) : [];
  const lenses = `## Lenses\n${lensesSection(team)}`;
  // the security reviewer is listed on what the second package reads, over the same diff: anything but its "no pattern matched" line, so a pattern or a file that could not be read lists them too
  const secured = securitySections(ctx.snapshot, pkg.diff, pkg.changed, false, { root: ctx.root, head: headSha }, pkg.unread);
  const security = secured.triggers !== NO_TRIGGER;
  const reviewers = reviewersSection({ lenses: team, lines, security });
  const second = `security package: accord diff-package ${baseSha} ${headSha} --security --out security-package.md${options.pr === undefined ? '' : ` --pr ${quote(options.pr)}`}`;
  return emit(
    [title, ...covered, ...notExported, lenses, `## Reviewers\n${reviewers.body}`, ...product, '## Stat', pkg.stat || '(no changes)', '## Diff', pkg.diff || '(no changes)'].join('\n\n') + '\n',
    [`reviewers: ${reviewers.names.join(', ')}`, ...(security ? [second] : [])],
  );
}
