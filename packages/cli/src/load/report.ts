// ST-LN-59 D-07: where an executor writes its report and how task-done reads it. The folder sits inside the checkout the executor works in, so every tool and permission
// mode lets it write there, and its own `.gitignore` holds `*`, so git, `accord review-package` and `git status` never see a report. The path is built from the loader's
// ticket key and the validated task number only (T-04-12), never from report or plan text.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDelivered, REPO_NAME, SAFE_ID } from '@accord-dev/accord-core';
import type { DeliveredRule, RepoTip } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { UsageError } from './fs.js';
import { shown } from './script-trust.js';

export const REPORT_DIR = '.accord-reports';

/** The report's path under the checkout root, forward slashes: `.accord-reports/<id>/task-<n>.md`. */
export const reportRel = (id: string, n: number): string => `${REPORT_DIR}/${id}/task-${n}.md`;

/** The absolute path of the report under `root`, forward slashes on every host (the brief prints it, and no `\` may appear in printed output). */
export function reportPath(root: string, id: string, n: number): string {
  return root.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + reportRel(id, n);
}

/**
 * A new dispatch starts with no report: the folder and its `.gitignore` (`*`, when absent) are made, and this task's old report is removed. Neither the folder nor the
 * report may be a link, a junction or a non-file (`assertNoLink`: exit 2, nothing written).
 */
export function prepareReport(root: string, id: string, n: number): void {
  const rel = reportRel(id, n);
  const ignore = `${REPORT_DIR}/.gitignore`;
  assertNoLink(root, ignore);
  assertNoLink(root, rel);
  mkdirSync(join(root, REPORT_DIR, id), { recursive: true });
  if (!existsSync(join(root, ...ignore.split('/')))) writeFileSync(join(root, ...ignore.split('/')), '*\n');
  rmSync(join(root, ...rel.split('/')), { force: true });
}

/** D-02: the fix report's path under the checkout root, forward slashes: `.accord-reports/<id>/fix-<k>.md`; a fix has no task number. */
export const fixReportRel = (id: string, k: number): string => `${REPORT_DIR}/${id}/fix-${k}.md`;

/** The absolute path of fix report `k` under `root`, forward slashes on every host. */
export function fixReportPath(root: string, id: string, k: number): string {
  return root.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + fixReportRel(id, k);
}

const FIX_NAME = /^fix-([1-9][0-9]{0,8})\.md$/;

/**
 * D-02: where a new fix report goes: the folder and its `.gitignore` (`*`, when absent) are made as `prepareReport` makes them, and `k` is one more than the largest `fix-<n>.md` among the
 * folder's regular files, so an earlier fix report is kept and a second fix gets its own. Nothing is removed. The folder and the report may not be a link, a junction or a non-file
 * (`assertNoLink`: exit 2, nothing written); a folder named like a report is no report and is refused when its number is taken.
 */
export function prepareFixReport(root: string, id: string): number {
  const ignore = `${REPORT_DIR}/.gitignore`;
  assertNoLink(root, ignore);
  // a path that does not exist ends the walk: this checks the folders above it are real folders
  assertNoLink(root, `${REPORT_DIR}/${id}/fix-0.md`);
  const folder = join(root, REPORT_DIR, id);
  let k = 1;
  if (lstatSync(folder, { throwIfNoEntry: false }) !== undefined) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const m = entry.isFile() ? FIX_NAME.exec(entry.name) : null;
      if (m !== null) k = Math.max(k, Number(m[1]) + 1);
    }
  }
  assertNoLink(root, fixReportRel(id, k));
  mkdirSync(folder, { recursive: true });
  if (!existsSync(join(root, ...ignore.split('/')))) writeFileSync(join(root, ...ignore.split('/')), '*\n');
  return k;
}

/** D-23: the name `--out` takes: a bare file name, never a path, that starts with a letter or digit (so never `-x`, `.gitignore` or `..`). */
export const AGENT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
/** The folder of a file no ticket owns (`accord diff-package --out`, 08.5-06): no ticket id can be it, since an id starts with a letter or digit. */
export const DIFF_FOLDER = '_diff';
/** The names of the reports an executor writes and `accord task-done` and `accord round` read; `--out` never writes one, so no brief can forge a report. */
const REPORT_NAME = /^(?:task|fix)-[0-9]+\.md$/i;

/** The refusals of `writeAgentFile` that need no disk: a UsageError ending `nothing was written`, thrown before any file or folder is made. */
export function assertAgentFile(folder: string, name: string): void {
  const nothing = '; nothing was written';
  const said = shown(name.replace(/\\/g, '/'));
  if (folder !== DIFF_FOLDER && !SAFE_ID.test(folder)) throw new UsageError(`not a valid report folder: ${shown(folder.replace(/\\/g, '/'))}${nothing}`);
  if (!AGENT_FILE.test(name)) throw new UsageError(`--out takes a bare file name of letters, digits, . _ and -, at most 100 characters, starting with a letter or digit, never a path: ${said}${nothing}`);
  if (REPORT_NAME.test(name)) throw new UsageError(`--out never takes a report name (task-<n>.md or fix-<k>.md): ${said}${nothing}`);
}

/** Review 08.5 IN-03: everything `writeAgentFile` would refuse, found before anything is written: the name, and a link or non-file at the report's `.gitignore` or at the file. Writes nothing. */
export function checkAgentFile(root: string, folder: string, name: string): void {
  assertAgentFile(folder, name);
  assertNoLink(root, `${REPORT_DIR}/.gitignore`);
  assertNoLink(root, `${REPORT_DIR}/${folder}/${name}`);
}

/**
 * D-23, R-5: one writer for every file accord writes for an agent to read (`accord brief --out`, and the package commands of 08.5-06): `.accord-reports/<folder>/<name>` under the checkout
 * root, written as UTF-8 with no byte order mark (the text is LF already), so no shell redirect can change its encoding. The folder is a validated ticket id or `DIFF_FOLDER`; the name passes
 * `assertAgentFile`; the `.gitignore` of `*` is made as `prepareReport` makes it, and neither it, the folders nor the file may be a link, a junction or a non-file (`assertNoLink`: exit 2).
 * Returns the file's absolute path with forward slashes.
 */
export function writeAgentFile(root: string, folder: string, name: string, text: string): string {
  assertAgentFile(folder, name);
  const rel = `${REPORT_DIR}/${folder}/${name}`;
  const ignore = `${REPORT_DIR}/.gitignore`;
  assertNoLink(root, ignore);
  assertNoLink(root, rel);
  mkdirSync(join(root, REPORT_DIR, folder), { recursive: true });
  if (!existsSync(join(root, ...ignore.split('/')))) writeFileSync(join(root, ...ignore.split('/')), '*\n');
  writeFileSync(join(root, ...rel.split('/')), text, 'utf8');
  return root.replace(/\\/g, '/').replace(/\/+$/, '') + '/' + rel;
}

/** The file that says which rules a package, or the critic's related file, delivered, one per record: its first line is `head: <sha>`, the commit it was built at, then the `Delivered:` lines. */
export const DELIVERED_FILE = { review: 'delivered-review.txt', plan: 'delivered-plan.txt', approach: 'delivered-approach.txt' } as const;
const DELIVERED_HEAD = /^head: ([0-9a-f]{40,64})$/;
const MAX_DELIVERED_BYTES = 262144;

/** Writes one delivered file through the one writer of agent files; `lines` are the `Delivered:` lines of core's `deliveredLines`, none when the package delivered no rule. */
export function writeDeliveredFile(root: string, id: string, name: string, head: string, lines: readonly string[]): void {
  writeAgentFile(root, id, name, `head: ${head}\n` + lines.map((l) => l + '\n').join(''));
}

/**
 * The delivered file of a ticket, read back: the head it was built at and the rules its `Delivered:` lines name, each line parsed whole or not at all. Undefined when there is no such file, when it or a folder above it is
 * a link or not a plain file, when it is over 256 KiB, or when its first line is not `head: <sha>`: a file that cannot be trusted is no record.
 */
export function readDeliveredFile(root: string, id: string, name: string): { head: string; rules: DeliveredRule[] } | undefined {
  const rel = `${REPORT_DIR}/${id}/${name}`;
  try {
    assertNoLink(root, rel);
  } catch (e) {
    if (e instanceof UsageError) return undefined;
    throw e;
  }
  const file = join(root, ...rel.split('/'));
  const found = lstatSync(file, { throwIfNoEntry: false });
  if (found === undefined || !found.isFile() || found.size > MAX_DELIVERED_BYTES) return undefined;
  const [first, ...rest] = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  const head = DELIVERED_HEAD.exec(first);
  return head === null ? undefined : { head: head[1], rules: parseDelivered(rest) };
}

/** The file that says which tip of each other repository a review package covered: its first line is `head: <sha>`, the commit the package was built at, then one `repo <name> slice <n> <sha>` line per range it printed. */
export const REPO_TIPS_FILE = 'repo-tips.txt';
const TIPS_LINE = /^repo (\S+) slice ([0-9]{1,2}) ([0-9a-f]{40})$/;

/** Writes the tips file through the one writer of agent files; `tips` are the other repositories' ranges the package printed, none when it printed none. */
export function writeRepoTipsFile(root: string, id: string, head: string, tips: readonly RepoTip[]): void {
  writeAgentFile(root, id, REPO_TIPS_FILE, `head: ${head}\n` + tips.map((t) => `repo ${t.repo} slice ${t.slice} ${t.sha}\n`).join(''));
}

/**
 * The tips file of a ticket, read back: the head it was built at and the tips its lines name, each line parsed whole (a repository name, a slice from 1 to 99, a 40-character sha) or not at all. Undefined when there is no such
 * file, when it or a folder above it is a link or not a plain file, when it is over 256 KiB, or when its first line is not `head: <sha>`: a file that cannot be trusted is no record.
 */
export function readRepoTipsFile(root: string, id: string): { head: string; tips: RepoTip[] } | undefined {
  const rel = `${REPORT_DIR}/${id}/${REPO_TIPS_FILE}`;
  try {
    assertNoLink(root, rel);
  } catch (e) {
    if (e instanceof UsageError) return undefined;
    throw e;
  }
  const file = join(root, ...rel.split('/'));
  const found = lstatSync(file, { throwIfNoEntry: false });
  if (found === undefined || !found.isFile() || found.size > MAX_DELIVERED_BYTES) return undefined;
  const [first, ...rest] = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  const head = DELIVERED_HEAD.exec(first);
  if (head === null) return undefined;
  const tips: RepoTip[] = [];
  for (const line of rest) {
    const m = TIPS_LINE.exec(line);
    const slice = m === null ? 0 : Number(m[2]);
    if (m !== null && REPO_NAME.test(m[1]) && slice >= 1 && slice <= 99) tips.push({ repo: m[1], slice, sha: m[3] });
  }
  return { head: head[1], tips };
}

/** The report's text and modification time; undefined when there is none, or when it or a folder above it is not a plain file or folder (a link reads as missing). */
export function readReport(root: string, id: string, n: number): { text: string; mtimeMs: number } | undefined {
  const rel = reportRel(id, n);
  try {
    assertNoLink(root, rel);
  } catch (e) {
    if (e instanceof UsageError) return undefined;
    throw e;
  }
  const file = join(root, ...rel.split('/'));
  if (lstatSync(file, { throwIfNoEntry: false }) === undefined) return undefined;
  return { text: readFileSync(file, 'utf8'), mtimeMs: statSync(file).mtimeMs };
}
