// Phase 8.5 D-19, R-6: the executor fix reports `accord round` holds a review fix against. A fix executor writes `.accord-reports/<id>/fix-<k>.md` under the checkout (the path `accord brief <id> --fix`
// prints) with one `places checked: <n>: <place>, <place>…` line per finding; the fix record's `checked:` mark is copied from it, and `accord round` refuses the next round when no report lists the
// places a fixed finding's mark names. The folder is machine-local and git-ignored, so only `accord round` reads it: `accord gate done` and CI never do (the host supplies the fact, never the gate).
// Bounded and link-free: a folder or file that is a link, junction or non-file reads as no report, at most MAX_REPORTS names are read, none larger than MAX_REPORT_BYTES. Nothing here writes.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { claimPinBefore, PRODUCT_TEXT_FROM, workOf } from '@accord-dev/accord-core';
import type { FixReport, RepoSnapshot } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { UsageError } from './fs.js';
import { REPORT_DIR } from './report.js';

/** T-08.5-18: at most this many `fix-<n>.md` names are read. */
export const MAX_REPORTS = 200;
/** T-08.5-18: a report larger than this is not read (it reads as no report). */
export const MAX_REPORT_BYTES = 65536;

const FIX_NAME = /^fix-[0-9]{1,9}\.md$/;
// D-14: the finding token, then from cycle 2 ` cycle <c>`, then `: <places>`; a line with no cycle part is read as cycle 1 by the one that matches it
const PLACES_LINE = /^places checked: ([0-9]+(?:\.[0-9]+)?)(?: cycle ([1-9][0-9]*))?: (.*)$/;

/** The `places checked:` lines of one report text, each as the finding token and its places as written (trimmed; a trailing `…` or `...` dropped). */
function placesOf(text: string): FixReport['places'][number][] {
  const out: FixReport['places'][number][] = [];
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // a byte order mark before the first line is not part of it
  for (const raw of body.split(/\r?\n/)) {
    const m = PLACES_LINE.exec(raw.trim());
    if (m === null) continue;
    const places = m[3]
      .replace(/\s*(?:…|\.\.\.)\s*$/, '')
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p !== '');
    out.push({ n: m[1], ...(m[2] === undefined ? {} : { cycle: Number(m[2]) }), places });
  }
  return out;
}

/** One report file the loader read: its name and its text. */
function readReportFiles(root: string, id: string): { name: string; text: string }[] {
  try {
    assertNoLink(root, `${REPORT_DIR}/${id}/fix-0.md`);
  } catch (e) {
    if (e instanceof UsageError) return [];
    throw e;
  }
  const folder = join(root, REPORT_DIR, id);
  const found = lstatSync(folder, { throwIfNoEntry: false });
  if (found === undefined || !found.isDirectory()) return [];
  const names = readdirSync(folder, { withFileTypes: true })
    .filter((d) => d.isFile() && FIX_NAME.test(d.name))
    .map((d) => d.name)
    .sort()
    .slice(0, MAX_REPORTS);
  const reports: { name: string; text: string }[] = [];
  for (const name of names) {
    const file = join(folder, name);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat === undefined || !stat.isFile() || stat.size > MAX_REPORT_BYTES) continue;
    reports.push({ name, text: readFileSync(file, 'utf8') });
  }
  return reports;
}

/** The fix reports under `.accord-reports/<id>/` of the checkout `root`: regular files named `fix-<n>.md` of at most MAX_REPORT_BYTES, the first MAX_REPORTS by name; a link anywhere on the path is none. */
export function readFixReports(root: string, id: string): FixReport[] {
  return readReportFiles(root, id).map(({ name, text }) => ({ file: name, places: placesOf(text) }));
}

/** Phase 10 D-14: one fix report with the commits it lists (`commits: <sha> <subject>, ...`, oldest first, lower case) beside its places; `k` is the number in its name. */
export interface FixReportEntry {
  file: string;
  k: number;
  commits: string[];
  places: FixReport['places'][number][];
}

const COMMITS_LINE = /^commits:\s*(.*)$/;

/** The shas of the first `commits:` line of a report: each at the start of the list or after a comma, then a space, a comma or the end; `commits: none` lists none. */
function commitsOf(text: string): string[] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (const raw of body.split(/\r?\n/)) {
    const m = COMMITS_LINE.exec(raw.trim());
    if (m !== null) return [...m[1].matchAll(/(?:^|,\s*)([0-9a-f]{7,40})(?=\s|,|$)/gi)].map((x) => x[1].toLowerCase());
  }
  return [];
}

/** `accord record mark ... fixed` reads these: the fix reports of the checkout as `readFixReports` finds them, newest first (the highest `fix-<k>.md`), each with its commits. */
export function readFixReportEntries(root: string, id: string): FixReportEntry[] {
  return readReportFiles(root, id)
    .map(({ name, text }) => ({ file: name, k: Number(/^fix-([0-9]+)\.md$/.exec(name)![1]), commits: commitsOf(text), places: placesOf(text) }))
    .sort((a, b) => b.k - a.k);
}

/**
 * `snapshot` with fixReports[id] set; `snapshot` itself when the ticket has no lane, is lane S, has no version 2 review record or no finding recorded fixed with a `checked:` mark, or was claimed
 * before PRODUCT_TEXT_FROM (D-19, R-11: only this refusal reads the claim pin; the `--fix` brief has one layout for any pin). A claim git cannot read (none, or a failed read) is not
 * a claim at the cut-off or later (review WR-04: the legacy rules are the safe ones for a refusal that asks for a file only the machine that ran the fix holds). `root` is the checkout `accord round` runs in: a fix run in another worktree leaves its report there and is run again (D-19).
 */
export function withFixReports(root: string, snapshot: RepoSnapshot, id: string): RepoSnapshot {
  const lane = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter?.lane : undefined;
  const rec = workOf(snapshot, id)?.rounds;
  if (lane === undefined || lane === 'S' || rec === undefined || rec.version !== 2) return snapshot;
  if (!rec.cycles.some((c) => c.rounds.some((r) => r.findings.some((f) => f.state === 'fixed' && f.checked !== undefined)))) return snapshot;
  // review WR-04: a claim git cannot read (no `claim: <id>` commit, or a failed read) is not a claim at 0.13.0 or later, so the ticket keeps the rules it had and is never refused for a report
  const fact = Object.hasOwn(snapshot.claimPins ?? {}, id) ? snapshot.claimPins![id] : undefined;
  if (fact === undefined || 'error' in fact) return snapshot;
  if (claimPinBefore(snapshot, id, PRODUCT_TEXT_FROM)) return snapshot;
  return { ...snapshot, fixReports: { ...snapshot.fixReports, [id]: readFixReports(root, id) } };
}
