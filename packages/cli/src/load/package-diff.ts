// ST-LN-36 (05-04): the review package's diff of any head. `accord review-package` calls it for HEAD; the security record rule (plan 05-06) calls it for the head
// each recorded round names, so the package a reviewer read and the one the gate checks are built by the same git commands. git only, literal argument
// arrays, no shell, and nothing here writes.
import { execFileSync } from 'node:child_process';
import { diffFiles, mapExcludes, mapPathOf, mapPathspecs, plainMapMode, stageOff, TESTS_BASELINE, workOf } from '@accord-dev/accord-core';
import type { MapLayout, RepoSnapshot } from '@accord-dev/accord-core';
import { baselineAppendOnly, baselineAppendsEach, defaultRefOf, UsageError } from './fs.js';
import { shown } from './script-trust.js';

// No leading '-', so a ref can never be read as a git option; no spaces or shell metacharacters.
// `~` and `^` after the first character admit HEAD~3 and main^.
export const REF = /^[A-Za-z0-9][A-Za-z0-9._/~^-]*$/;

/**
 * The base of the first round of a ticket: the default ref for lane S, else the plan's `baseline:`, else, with the plan stage off, the default ref;
 * undefined when none. `known` hands over a default ref the caller already read, so no extra `git for-each-ref` runs.
 */
export function roundOneBase(root: string, snapshot: RepoSnapshot, id: string, known?: { defaultRef: string | undefined }): string | undefined {
  const defaultRef = (): string | undefined => (known === undefined ? defaultRefOf(root) : known.defaultRef);
  if (snapshot.tickets[id]?.frontmatter?.lane === 'S') return defaultRef();
  const baseline = workOf(snapshot, id)?.plan?.baseline;
  if (baseline !== undefined) return baseline;
  return stageOff(snapshot, id, 'plan') ? defaultRef() : undefined;
}

/** The record files accord itself writes in a ticket's folder `accord/tickets/<id>/`, by name: the stage records and the verifier's, scout's and planner's files. Any other file there is code, a script or a note, and a reviewer reads it. */
const RECORD_NAMES: readonly string[] = ['approach-review', 'debug', 'direction', 'discuss', 'ledger', 'plan-review', 'plan', 'review', 'scout', 'verification'];
/** The screenshots the verifier writes under `accord/tickets/<id>/evidence/`. */
const EVIDENCE_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'webp'];

/**
 * accord's own ticket records: the ticket file `accord/tickets/<id>.md`, the record files `RECORD_NAMES` names, the evidence screenshots and the scout's run files (`scout-runs/*.json`) of a ticket's folder. A reviewer
 * reads them from their files (the ticket, its ledger), never as diff hunks, so the printed `## Diff` of a review package leaves them out (#522). Git pathspecs, for the second read `shownDiff` makes; `isRecordPath` is
 * the same list for a path already read. Every other file under `accord/tickets/` stays in the diff.
 */
export const RECORD_PATHSPECS: readonly string[] = [
  ':(exclude,glob)accord/tickets/*.md',
  ...RECORD_NAMES.map((n) => `:(exclude,glob)accord/tickets/*/${n}.md`),
  ...EVIDENCE_EXTENSIONS.map((e) => `:(exclude,glob)accord/tickets/*/evidence/ac-*.${e}`),
  ':(exclude,glob)accord/tickets/*/scout-runs/*.json',
];

const RECORD_PATH = new RegExp(
  String.raw`^accord/tickets/(?:[^/]+\.md|[^/]+/(?:${RECORD_NAMES.join('|')})\.md|[^/]+/evidence/ac-[^/]*\.(?:${EVIDENCE_EXTENSIONS.join('|')})|[^/]+/scout-runs/[^/]+\.json)$`,
);

/** True for a path the review package leaves out of its printed `## Diff` (#522): one of the record files `RECORD_PATHSPECS` names. */
export const isRecordPath = (path: string): boolean => RECORD_PATH.test(path);

/** The pathspec that leaves the test baseline out of a read, added only when the range's change of it is an exact marked append. */
const BASELINE_PATHSPEC = ':(exclude,glob)' + TESTS_BASELINE;

/**
 * Whether the test baseline's change from the merge base of `base` and `head` to `head` is an exact marked append (core's `appendedBlocks`: the lines `accord tests baseline --from-default-branch --yes` writes),
 * and every single-parent commit of the range that touches it is one too (`baselineAppendsEach`), which a review package leaves out of `## Diff` like a ticket record (#522). False for any other change of it and
 * when git cannot say, so the diff keeps it.
 */
export function baselineAppended(root: string, base: string, head: string): boolean {
  if (!REF.test(base) || !REF.test(head)) return false;
  try {
    const from = execFileSync('git', ['merge-base', base, head], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return from !== '' && baselineAppendOnly(root, from, head) && baselineAppendsEach(root, from, head);
  } catch {
    return false;
  }
}

export interface PackageDiffOptions {
  base: string;
  /** a commit-ish: `HEAD` for the package of the branch, a recorded round's head for that round's package. */
  head: string;
  /** the default ref a merge from it is left out against; undefined when the repository has none. */
  def: string | undefined;
  /** a record that predates the loop rounds falls back to a plain `git log -p` where git cannot `--remerge-diff` (git < 2.36). */
  allowPlainLog: boolean;
  /** also read the commit list and the stat. */
  parts?: boolean;
  /** the buffer of the `--text` read of the files the diff reports as binary, in bytes (default 64 MiB, the cap of every git read here); a test passes a small one. */
  textLimit?: number;
  /** the configured system map, whose committed files no package of a reviewer carries: the caller's snapshot's layout, or the none layout for another repository's clone. */
  mapLayout: MapLayout;
  /** also read `shownDiff`, the diff text without the ticket records (#522); only the review package and the lens package ask, so no other caller runs the second read. */
  withoutRecords?: boolean;
  /** with `withoutRecords`: the test baseline is left out of `shownDiff` too; the caller sets it only when `baselineAppended` says the change is an exact marked append. */
  withoutBaseline?: boolean;
}

export interface PackageDiffResult {
  /** the diff text with ten lines of context, trailing whitespace removed; empty when there is none. */
  diff: string;
  /**
   * with `withoutRecords`: the diff text with the ticket records left out (and the test baseline, with `withoutBaseline`), read with the same range, mode and steps as `diff`. `diff`, `stat` and `changed` keep the
   * records, so every scan reads what `accord gate done` reads (#522).
   */
  shownDiff?: string;
  /** the changed paths, read NUL-separated. */
  changed: string[];
  /** a merge from the default branch is left out of the package (ST-LN-26). */
  excluded: boolean;
  /** the default ref without `refs/remotes/` or `refs/heads/`. */
  short: string | undefined;
  /** the files git reports as binary whose `--text` read was over the buffer: they keep their `Binary files differ` line and are handed to the trigger reader as unreadable. Absent when none. */
  unread?: string[];
  /** with `parts`: the commit lines and the stat, trailing whitespace removed. */
  commits?: string;
  stat?: string;
  /** the configured map's committed files the range changes, left out of the diff, the stat and the changed list, sorted; only their names are ever printed. */
  mapFiles: string[];
  /**
   * the paths git's map pathspecs leave out that the package reads again by their literal names and shows as code, sorted: every path they select that the matcher rejects (a name a tool reads
   * by itself, one the tool never writes, a path under a map file's name), and every map path the range repairs (a symlink, an executable or a submodule at the base made a regular
   * non-executable file or deleted).
   */
  reread: string[];
}

/** The one line a package prints for the committed map files it left out: their names, never their content; undefined when the range changes none. */
export const mapFilesLine = (paths: readonly string[]): string | undefined =>
  paths.length === 0 ? undefined : 'Map files changed (content left out): ' + paths.map((p) => shown(p)).join(', ');

/** Pathspecs in batches of under 16,000 characters, so a change with many paths never puts an unbounded list on one command line (conventions.md); none for none. */
export function pathBatches(specs: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < specs.length; ) {
    let size = 0;
    const batch: string[] = [];
    while (i < specs.length && (batch.length === 0 || size + (specs[i] as string).length < 16_000)) {
      size += (specs[i] as string).length + 1;
      batch.push(specs[i++] as string);
    }
    out.push(batch);
  }
  return out;
}

/** The literal pathspecs of the paths a package shows although the map's pathspecs leave them out, in batches: each read a package makes with those pathspecs is made once more with these. */
export const rereadBatches = (reread: readonly string[]): string[][] => pathBatches(reread.map((p) => ':(literal)' + p));

/** A short reason for the one failure that explains itself, else git's own first stderr line. */
export function why(e: unknown): string {
  const err = e as { code?: string; stderr?: string };
  if (err.code === 'ENOBUFS') return 'the diff is larger than 64 MiB';
  const line = (err.stderr ?? '').split('\n').find((l) => l.trim() !== '');
  return line === undefined ? 'git failed' : line.replace(/^fatal: /, '').trim();
}

/** The package diff of `head` over `base`. A git failure throws as git threw it; the caller words it (see `why`). */
export function packageDiff(root: string, o: PackageDiffOptions): PackageDiffResult {
  const { base, head, def } = o;
  if (!REF.test(base)) throw new UsageError('not a git ref: ' + base);
  if (!REF.test(head)) throw new UsageError('not a git ref: ' + head);
  const git = (args: string[], maxBuffer = 64 * 1024 * 1024) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer,
    });
  // Every git log passes the signature flags (conventions.md), so a signed head never changes the output. Every call whose text is read for paths
  // (log -p, diff -p, --stat) passes core.quotePath=false, so a non-ASCII name prints as it is and not as a quoted octal escape the reader cannot place.
  // The reader of a diff text knows added, deleted, modified and renamed files. A person's `diff.renames=copies` made git write copy headers it does not know, and a plain file copy then read as a
  // trigger, so the setting is fixed at git's own default. A call that passes --no-renames keeps it.
  const FIXED = ['-c', 'core.quotePath=false', '-c', 'diff.renames=true'];
  // WR-01: the paths of a diff are read from its a/ and b/ prefixes, so every diff and log -p call pins them; diff.noprefix, diff.srcPrefix and diff.dstPrefix of the user's config change nothing.
  const PREFIXES = ['--src-prefix=a/', '--dst-prefix=b/'];
  // the committed system map is for the person: no package of a reviewer carries a line of it, nor lists it among the files a reply must cover. Only the configured tool's committed files are left out,
  // so every other path in the tool's folder is shown as code.
  const NO_MAP = mapExcludes(o.mapLayout);
  const gitLog = (args: string[], max?: number) => git([...FIXED, '-c', 'log.showSignature=false', 'log', '--no-show-signature', ...args], max);
  const range = base + '...' + head;
  // ST-LN-26: a fix made after a merge from the default branch is reviewed without what that merge brought in.
  const short = def?.replace(/^refs\/(remotes|heads)\//, '');
  let excluded = false;
  if (def !== undefined) {
    try {
      git(['merge-base', '--is-ancestor', head, def]);
    } catch {
      try {
        const count = (extra: string[]) => git(['rev-list', '--count', base + '..' + head, ...extra, '--']).trim();
        excluded = count(['^' + def]) !== count([]);
      } catch {
        // a count that fails leaves today's package
      }
    }
  }
  // Each git log is tried with --remerge-diff first and once more without it (git < 2.36).
  const overBuffer = (e: unknown): boolean => (e as { code?: string }).code === 'ENOBUFS';
  const log = (args: string[], paths: string[] = NO_MAP, max?: number): string => {
    const full = (extra: string[]) => gitLog([...args, ...extra, base + '..' + head, '^' + def, '--', ...paths], max);
    try {
      return full(['--remerge-diff']);
    } catch (e) {
      if (overBuffer(e)) throw e;
      if (!o.allowPlainLog) throw new UsageError(`cannot diff ${range}: git cannot show a merge's own changes (git log --remerge-diff needs git 2.36 or newer)`);
      return full([]);
    }
  };
  // git also selects every path under the plain text of a pathspec, so a path the map pathspecs select may be one the matcher does not accept as the map (a directory named like a map file's
  // pathspec text, or a file named like a manifest); and git selects by name whatever object sits there, while a map file is only a regular non-executable file. Every path they select is listed
  // with its modes over the package's own range and mode, NUL-separated so a name is compared as its exact text. A path the matcher rejects, and a map path only the base side holds as a symlink,
  // an executable or a submodule that the range makes a regular non-executable file or deletes (a repair), is not the map, but git still leaves it out by its name: each is read again by its
  // literal name below and shown to the reviewer as code. A map path a change leaves a symlink, an executable or a submodule is refused, as is a package whose listing fails. A layout with no
  // committed pattern selects nothing and runs no extra git call.
  let mapFiles: string[];
  let reread: string[] = [];
  if (o.mapLayout.committed.length === 0) mapFiles = [];
  else {
    const isMap = mapPathOf(o.mapLayout);
    const listed: { path: string; before: string; after: string }[] = [];
    try {
      const out = excluded
        ? log(['--no-renames', '--raw', '--no-abbrev', '-z', '--format='], mapPathspecs(o.mapLayout))
        : git(['diff', '--raw', '--no-abbrev', '-z', '--no-renames', range, '--', ...mapPathspecs(o.mapLayout)]);
      const tokens = out.split('\0');
      for (let i = 0; i + 1 < tokens.length; i++) {
        const meta = tokens[i].replace(/^\n+/, '');
        if (!meta.startsWith(':')) continue;
        const [before = '', after = ''] = meta.slice(1).split(' ');
        listed.push({ path: tokens[++i], before, after });
      }
    } catch (e) {
      if (e instanceof UsageError) throw e;
      throw new UsageError(`cannot list the system map's files in ${range}: ${why(e)}; no package was made`);
    }
    const odd = [...new Set(listed.filter((e) => isMap(e.path) && !plainMapMode(e.after)).map((e) => `${shown(e.path)} (mode ${e.after})`))].sort();
    if (odd.length > 0) {
      throw new UsageError(`git would leave out of the package a map file that is not a regular non-executable file: ${odd.join(', ')} - fix: commit it as a plain file (mode 100644) so it stays the map, or move it so a reviewer reads it; no package was made`);
    }
    reread = [...new Set(listed.filter((e) => !isMap(e.path) || !plainMapMode(e.before)).map((e) => e.path))].sort();
    mapFiles = [...new Set(listed.map((e) => e.path))].filter((p) => !reread.includes(p)).sort();
  }
  // BUG-LN-19: oldest first without --reverse, since git 2.36 to 2.47 show a clean merge's changes wrong when --reverse meets
  // --remerge-diff (fixed in git 2.48). Each commit's text starts at its \x01 header line; no diff or stat line starts with \x01.
  const oldestFirst = (args: string[], paths: string[] = NO_MAP): string => {
    const text = log([...args, '--format=%x01%h %s'], paths);
    if (!text.startsWith('\x01')) return text;
    const commits = text.slice(1).split('\n\x01');
    return commits
      .map((c, i) => (i < commits.length - 1 ? c + '\n' : c))
      .reverse()
      .join('');
  };
  // The paths read again, by their literal names with the same range and mode as the package; nothing when there are none.
  const again = (read: (batch: string[]) => string): string =>
    rereadBatches(reread)
      .map(read)
      .map((t) => t.trimEnd())
      .filter((t) => t !== '')
      .join('\n');
  const withReread = (text: string, more: string): string => (more === '' ? text : text === '' ? more : text + '\n' + more);
  // CR-01: git prints "Binary files differ" for a path a .gitattributes rule marks `-diff` or `binary`, whatever the file holds, and the content scan skips a binary file.
  // So for the files the diff reports as binary, one more diff with --text (the same range and mode, the paths as literal pathspecs) is read; a file whose changed lines hold
  // no NUL byte is text, and its section is added to the end of the diff so the scan and the reviewer read its lines. A file with a NUL in a changed line is binary, and stays
  // the one "Binary files differ" line. A git failure here throws as any other (fail closed).
  const withBinaryText = (diff: string): { diff: string; unread: string[] } => {
    const paths = new Set<string>();
    for (const f of diffFiles(diff)) if (f.binary) for (const p of [f.path, f.oldPath]) if (p !== undefined) paths.add(p);
    const unread: string[] = [];
    if (paths.size === 0) return { diff, unread };
    const sorted = [...paths].sort();
    const specs = sorted.map((p) => ':(literal)' + p);
    const text: string[] = [];
    const limit = o.textLimit ?? 64 * 1024 * 1024;
    // A batch whose text is over the buffer is read again one path at a time; a path that is over it alone keeps its "Binary files differ" line and is reported unread (the cap stays).
    // Only the buffer error is caught here: every other git failure throws.
    const read = (batch: string[]): string => {
      try {
        return excluded
          ? log(['--no-color', '--no-ext-diff', ...PREFIXES, '--text', '--no-renames', '--full-history', '-p', '-U10', '--format='], batch, limit)
          : git([...FIXED, 'diff', '--no-color', '--no-ext-diff', ...PREFIXES, '--text', '--no-renames', '-U10', range, '--', ...batch], limit);
      } catch (e) {
        if (!overBuffer(e)) throw e;
        if (batch.length > 1) return batch.map((p) => read([p])).join('\n');
        unread.push(sorted[specs.indexOf(batch[0])]);
        return '';
      }
    };
    for (const batch of pathBatches(specs)) {
      const out = read(batch);
      for (const section of out.split(/^(?=diff --git )/m)) {
        if (!section.startsWith('diff --git ')) continue;
        const holdsNul = section.split('\n').some((l) => (l[0] === '+' || l[0] === '-') && l.includes('\0'));
        if (!holdsNul) text.push(section.trimEnd());
      }
    }
    return { diff: text.length === 0 ? diff : diff + '\n' + text.join('\n'), unread };
  };
  const result: PackageDiffResult = { diff: '', changed: [], excluded, short, mapFiles, reread };
  if (o.parts === true) {
    result.commits = (excluded
      ? gitLog(['--no-color', '--format=%h %s', base + '..' + head, '^' + def, '--'])
      : gitLog(['--no-color', '--format=%h %s', base + '..' + head, '--'])
    ).trimEnd();
    const stat = (paths: string[]): string =>
      excluded ? oldestFirst(['--no-color', '--no-ext-diff', '--stat'], paths) : git([...FIXED, 'diff', '--no-color', '--no-ext-diff', '--stat', range, '--', ...paths]);
    result.stat = withReread(stat(NO_MAP).trimEnd(), again(stat));
  }
  // `history`: the read leaves paths out, and git simplifies the history of a log that names pathspecs, so it can drop a commit the whole read lists; --full-history keeps every commit, as the --text read does.
  const patch = (paths: string[], history = false): string =>
    excluded ? oldestFirst(['--no-color', '--no-ext-diff', ...PREFIXES, ...(history ? ['--full-history'] : []), '-p', '-U10'], paths) : git([...FIXED, 'diff', '--no-color', '--no-ext-diff', ...PREFIXES, '-U10', range, '--', ...paths]);
  // The diff text with `extra` exclude pathspecs added to every read: the patch, the map paths read again by their literal names, and the text of the files git reports as binary.
  const diffOf = (extra: readonly string[]): { diff: string; unread: string[] } =>
    withBinaryText(withReread(patch([...NO_MAP, ...extra], extra.length > 0).trimEnd(), again((batch) => patch([...batch, ...extra], extra.length > 0))));
  const whole = diffOf([]);
  result.diff = whole.diff;
  if (whole.unread.length > 0) result.unread = whole.unread.sort();
  if (o.withoutRecords === true) result.shownDiff = diffOf(o.withoutBaseline === true ? [...RECORD_PATHSPECS, BASELINE_PATHSPEC] : RECORD_PATHSPECS).diff;
  const names = (paths: string[]): string[] =>
    excluded
      ? log(['--no-renames', '--name-only', '-z', '--format='], paths).split(/[\0\n]/).filter((p) => p !== '')
      : git(['diff', '--name-only', '-z', '--no-renames', range, '--', ...paths]).split('\0').filter((p) => p !== '');
  result.changed = [...new Set([...names(NO_MAP), ...rereadBatches(reread).flatMap(names)])];
  return result;
}
