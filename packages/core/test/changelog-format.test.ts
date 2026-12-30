// The heading grammar of CHANGELOG.md, the three parts of each entry from 0.30.0 on, that each code fence closes inside its entry, that the re-cut of the 0.30.0
// entry kept every sentence it did not rewrite, and that the section of notes no release has shipped yet names no private planning id.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { changelogEntries } from '../src/index.js';

const text = readFileSync(join(import.meta.dirname, '../../../CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const PARTS = ['### New', '### Changes to watch', '### Fixes'];
const HEADING = /^## (?:Unreleased|(\d+)\.(\d+)\.(\d+) — \d{4}-\d{2}-\d{2})$/;
/** The version `## Unreleased` is read as, so the shared reader treats it as an entry; it is above every release. */
const NEXT = '9999.0.0';

const asEntries = () => changelogEntries(text.replace(/^## Unreleased$/m, `## ${NEXT} — 2099-01-01`));
const parseVersion = (v: string): number[] => v.split('.').map(Number);
/** Negative when a is older than b. */
const compare = (a: number[], b: number[]): number => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;
/** The lines of a text outside fenced code. */
const outsideFence = (body: string): string[] => {
  let fenced = false;
  return body.split('\n').filter((l) => {
    if (/^```/.test(l)) fenced = !fenced;
    return !fenced && !/^```/.test(l);
  });
};
/** The sentences of a text, bullet marks and `### ` lines dropped, whitespace collapsed, sorted so only the set matters. */
const sentences = (body: string): string[] =>
  body
    .split('\n')
    .filter((l) => !l.startsWith('### '))
    .flatMap((l) => l.replace(/^- /, '').split(/(?<=[.!?])\s+(?=[A-Z`])/))
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s !== '')
    .sort();

/**
 * One message for each entry that opens a code fence and does not close it before the next version heading; such a fence hides every later release from
 * `accord upgrade`. The raw lines are read, not `changelogEntries`, which loses the entries after an open fence. A fence opens and closes as the shared
 * reader reads it: a line of three or more backticks or tildes, closed by the same mark at least as long.
 */
const openFences = (notes: string): string[] => {
  const found: string[] = [];
  let entry = 'the intro';
  let open: string | undefined;
  const close = (): void => {
    if (open !== undefined) found.push(`${entry}: a code fence does not close inside its entry`);
    open = undefined;
  };
  for (const line of notes.split('\n')) {
    if (HEADING.test(line)) {
      close();
      entry = line.slice(3).split(' ')[0]!;
      continue;
    }
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark === undefined) continue;
    if (open === undefined) open = mark;
    else if (mark[0] === open[0] && mark.length >= open.length) open = undefined;
  }
  close();
  return found;
};

// The 0.30.0 entry as 0.30.0 first shipped it, before the re-cut into three parts.
const OLD_ENTRY = `Release 0.30.0 is a minor release. It carries Phase 12, which moves rules from prose to tools: a security-pattern hint of \`accord round\`, a trust record that binds the command text of a script, a kind on each Must and Should finding of a review, two new groups of \`accord audit\` and the lint rule \`lint.conventions-enforced-by\`. The first group moves no rule to a new cut-off, so a ticket in flight gets each of its changes at once; the finding kind mark of a later group has the cut-off 0.30.0, named below, and a ticket claimed at 0.30.0 or later is held to it. Every person runs \`accord trust\` once more for each script they use, because the older trust records are not read. A repository pinned to 0.29.1 runs \`accord upgrade\` to take the release.

- \`accord round\` prints a \`hint:\` line, one per file, when the last round of a review recorded \`Security: no pattern matched\` and still holds a finding marked \`risk: security\`: the reviewer saw a risk the team's patterns missed. The review skill then asks the owner one question and adds a pattern to \`accord/product/security.md\` only on a yes.
- The lane S skill states the grounds rule as the code applies it: it applies from round 2 for a ticket claimed at accord 0.4.1 or later, and before it from round 3 and for a Should only.
- The executor extends the test that already covers the code it changes before it adds a new one when its brief is a fix. The reviewer's test line gains two items: a test title its body no longer checks, and a check on text alone where a behaviour could be observed.
- At verify, a rule that should outlive its ticket is offered as a check before a prose line, in the order \`./verify-enforcement.md\` gives: remove the cause, a gate or CI check, a lint rule, a test that scans the source, then a prose line. A check that does not exist yet is queued as a draft ticket on the owner's yes and never built at verify.
- Trust binds the command text. After upgrading, every person runs \`accord trust\` once more for each script they use (\`git.sync\`, \`tracker.command\`, \`build.regenerate\` and the other script keys), because an allow now binds the script's command text in \`accord/config.yml\` and the older record files are not read. A changed command text still asks again. What this accepts: an edit to only a script file the command runs, such as \`scripts/sync.sh\`, is not asked about again, because the person working on that branch already runs its code through its tests, and a team that allows a script reviews the pull requests that change its files. \`accord trust --revoke\` with no script named removes the older record files together with the new one.
- From 0.30.0 each Must and Should of a review records a kind: the review line ends \` — kind: <id>\`, one id from the fixed list in accord's core (\`other\` fits nothing). A ticket claimed before 0.30.0 is not held to it, so a ticket in flight is not blocked. \`accord record\` and \`accord gate done\` refuse a finding with no kind or a kind off the list, and no strictness level lowers that refusal. What this accepts: a finding with no kind blocks its ticket until the line is fixed.
- \`accord audit\` gains two groups. The first lists the longest tracked files (\`file-too-long\`), the files with the most slop hits (\`slop-hot-spot\`, inside a 10 second time box that says \`slop scan cut at <n> files\` when it is spent) and a conventions line whose path-shaped \`enforced by:\` target is no tracked file (\`enforced-by-missing\`), at most five of each with a count of the rest. A rule id the audit did not find in the rules it could read is only a fact (\`enforced-by-rules\`), never a gap, because a preset or an unquoted rule name is not read. The second lists a finding kind (\`finding-kind-repeated\`) that two or more done tickets claimed from 0.30.0 recorded, with the \`finding-kind-other\` fact beside it. Each fix is a draft ticket through \`/accord queue <idea>\`, and \`/accord-audit\` offers them one at a time.
- \`accord lint\` gains \`lint.conventions-enforced-by\`, a warning on a conventions line whose \`enforced by:\` target is a path that no file of the repository holds. A rule id is left to the audit. What this accepts: the default is a warning, so a conventions line that names a missing check does not fail \`accord lint\` or CI until a team raises the rule with \`strictness.levels\`.`;

// The two edits of the re-cut that made the entry readable on its own: the intro no longer points at a group of a plan, and the first sentence of the kind bullet says what the rule is.
const INTRO_OLD =
  'The first group moves no rule to a new cut-off, so a ticket in flight gets each of its changes at once; the finding kind mark of a later group has the cut-off 0.30.0, named below, and a ticket claimed at 0.30.0 or later is held to it.';
const INTRO_NEW =
  'Apart from the finding kind mark, the release moves no rule to a new cut-off, so a ticket in flight gets each of its changes at once; the finding kind mark has the cut-off 0.30.0, and a ticket claimed at 0.30.0 or later is held to it.';
const RULE_SENTENCE = 'From 0.30.0 `accord record` and `accord gate done` refuse a Must or Should finding of a review that has no kind or a kind off the list.';

it('risk:parsing every ## heading is Unreleased or a version and date, versions descend strictly and Unreleased comes first', () => {
  const headings = outsideFence(text).filter((l) => l.startsWith('## '));
  expect(headings.length, 'CHANGELOG.md holds no ## section').toBeGreaterThan(0);
  expect(headings.filter((h) => !HEADING.test(h)), 'a heading breaks `## <version> — <date>` or `## Unreleased`').toEqual([]);
  expect(headings.findIndex((h) => h === '## Unreleased'), 'Unreleased is not the first section').toBeLessThanOrEqual(0);
  const versions = headings.flatMap((h) => {
    const m = HEADING.exec(h);
    return m?.[1] === undefined ? [] : [[Number(m[1]), Number(m[2]), Number(m[3])]];
  });
  for (let i = 1; i < versions.length; i++) expect(compare(versions[i - 1]!, versions[i]!), `${versions[i - 1]!.join('.')} is not above ${versions[i]!.join('.')}`).toBeGreaterThan(0);
  // the shared reader sees every release heading the grammar accepts
  expect(changelogEntries(text).map((e) => e.version)).toEqual(versions.map((v) => v.join('.')));
});

it('risk:parsing each entry from 0.30.0 on holds New, Changes to watch and Fixes in order with nothing before New, and each older entry holds no ### heading', () => {
  for (const e of asEntries()) {
    const heads = outsideFence(e.text).filter((l) => l.startsWith('### '));
    const label = e.version === NEXT ? 'Unreleased' : e.version;
    if (compare(parseVersion(e.version), [0, 30, 0]) < 0) {
      expect(heads, `${label} is an older entry and stays prose`).toEqual([]);
      expect(e.parts, `${label} is an older entry and stays prose`).toBeUndefined();
      continue;
    }
    expect(e.parts, `${label} does not hold the three parts`).toBeDefined();
    expect(heads, `${label} does not hold the three parts in order`).toEqual(PARTS);
    const before = e.text.slice(0, e.text.indexOf(PARTS[0]!));
    expect(before.trim(), `text sits between the heading of ${label} and ### New`).toBe('');
  }
});

it('risk:parsing every code fence of the notes closes before the next version heading', () => {
  expect(openFences(text)).toEqual([]);
});

it('risk:parsing a fence left open in a copy of the notes is refused, and the message names the version', () => {
  const after = (lines: string): string => {
    const planted = text.replace(/^## 0\.30\.0 [^\n]*$/m, (heading) => `${heading}\n\n${lines}\n`);
    expect(planted, 'the copy holds nothing planted').not.toBe(text);
    return planted;
  };
  // a backtick fence, a tilde fence, and a longer fence that a shorter line or the other mark does not close
  for (const lines of ['```', '~~~', '````\nx\n```', '~~~\nx\n```']) {
    expect(openFences(after(lines)), JSON.stringify(lines)).toEqual(['0.30.0: a code fence does not close inside its entry']);
  }
  // a closed fence passes: the same length or longer of the same mark closes it, and the other mark inside it is text
  for (const lines of ['```sh\nx\n```', '~~~~\n```\n~~~~~', '   ```\n   ```']) {
    expect(openFences(after(lines)), JSON.stringify(lines)).toEqual([]);
  }
});

it('risk:regression no entry stands above the first version heading, where no release would copy it', () => {
  const lines = text.split('\n');
  const first = lines.findIndex((l) => l.startsWith('## '));
  expect(first, 'CHANGELOG.md holds no ## section').toBeGreaterThan(0);
  expect(lines.slice(0, first).find((l) => l.startsWith('- ')), 'this entry stands above the first ## heading').toBeUndefined();
});

it('risk:parsing the file is titled Changelog and its intro names the three parts', () => {
  expect(text.split('\n')[0]).toBe('# Changelog');
  const intro = text.slice(0, text.indexOf('\n## ')).replace(/\s+/g, ' ');
  expect(intro).toContain('three parts, New, Changes to watch and Fixes');
  expect(intro).toContain('earlier entries are prose');
});

it('risk:regression the 0.30.0 entry holds the same sentences after the re-cut as before it, but for the two it rewrote to read on their own', () => {
  const entry = changelogEntries(text).find((e) => e.version === '0.30.0');
  expect(entry, 'CHANGELOG.md has no 0.30.0 entry').toBeDefined();
  expect(OLD_ENTRY).toContain(INTRO_OLD);
  const before = sentences(OLD_ENTRY.replace(INTRO_OLD, INTRO_NEW));
  expect(before.length, 'the old entry holds no sentences').toBeGreaterThan(20);
  expect(sentences(entry!.text)).toEqual([...before, RULE_SENTENCE].sort());
});

it('risk:parsing no Changes to watch bullet starts with a pronoun that has nothing before it to point at, and no part names a group of a plan', () => {
  const pronoun = /^- (?:It|Its|This|That|These|Those|They|Their|Such)\b/;
  for (const e of asEntries()) {
    if (e.parts === undefined) continue;
    const label = e.version === NEXT ? 'Unreleased' : e.version;
    for (const line of e.parts.watch.split('\n')) expect(line, `a Changes to watch bullet of ${label} starts with a pronoun`).not.toMatch(pronoun);
    expect(e.parts.watch, `Changes to watch of ${label} points at a group of a plan`).not.toMatch(/\b(?:later|first|second|next) group\b|named below/);
  }
});

/** An id of the private planning files (a backlog or acceptance number among them), or a ticket id, as the notes of a release must not hold one. */
const PRIVATE_ID = /\b(?:D-\d+|R\d+|T-\d+-\d+|WR-\d+|CR-\d+|IN-\d+|ST-LN-\d+|BUG-LN-\d+|999\.\d+|\d+-ac-\d+)\b|\bPhase \d|\bplan \d+\b/;

/** The first `## ` section of the notes: the one no release has shipped, or the newest one in the pull request that renames it. */
const unshipped = (notes: string): string => {
  const lines = outsideFence(notes);
  const from = lines.findIndex((l) => l.startsWith('## '));
  if (from < 0) return '';
  const end = lines.findIndex((l, i) => i > from && l.startsWith('## '));
  return lines.slice(from, end < 0 ? undefined : end).join('\n');
};

it('risk:security the section of notes no release has shipped holds no private planning id, such as a decision, research or threat number, a phase or a plan', () => {
  const section = unshipped(text);
  expect(section.length, 'CHANGELOG.md has no ## section').toBeGreaterThan(100);
  expect(section).not.toMatch(PRIVATE_ID);
});

it('risk:security a private planning id planted in the first section of a copy of the notes is refused', () => {
  // the backlog number and the acceptance number are put together here, so that neither stands as an id in the source
  for (const id of ['D-99', 'T-99-01', 'Phase 9', 'BUG-LN-99', ['999', '12'].join('.'), ['12', 'ac', '3'].join('-')]) {
    const planted = text.replace(/^## [^\n]*$/m, (heading) => `${heading}\n\n- A line that names ${id}.`);
    expect(planted, 'the copy holds nothing planted').not.toBe(text);
    expect(unshipped(planted), `${id} passes the guard`).toMatch(PRIVATE_ID);
  }
});
