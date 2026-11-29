// ST-LN-70 6-ac-4: every rule line of every agent, skill and the shared ruleset is held in a golden.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { agents, skills } from '../src/index.js';
import { RULE_GOLDEN_PATH, ruleDiff, ruleGolden, ruleLines, ruleSources } from './helpers/rule-lines.js';
import type { RuleLine, RuleSource } from './helpers/rule-lines.js';

const FENCE = '`'.repeat(3);

// The 22 lines of the planning fixture: which lines are rule lines and which are not.
const FIXTURE = [
  '---',
  'description: Never edits the ticket.',
  '---',
  '',
  'Intro with no rule word.',
  '- A list item that must hold,',
  '  wrapped onto a second line.',
  '- A list item with nothing to keep.',
  '  Its second line says always.',
  '1. A numbered item with no rule word.',
  'Never a plain line.',
  FENCE,
  'never inside a fence',
  FENCE,
  'A stopwatch and onlyness line.',
  'It refused, then it stops.',
  '~~~~',
  '~~~ only a shorter run, still fenced',
  '~~~~',
  '- Must after the tilde fence.',
  '',
  '  An indented line after a blank line, which must stand alone.',
].join('\n');

const EXECUTOR = 'packages/core/agents/executor.md';
const BUILD = 'packages/core/skills/accord/build.md';
const RULESET = 'packages/core/templates/ruleset.md';

describe('rule coverage (ST-LN-70)', () => {
  it('risk:parsing the rule extractor joins a wrapped list item and leaves out fenced lines and lines with no rule word (ST-LN-70 6-ac-4)', () => {
    const entries: RuleLine[] = [
      { line: 2, end: 2, text: 'description: Never edits the ticket.' },
      { line: 6, end: 7, text: '- A list item that must hold, wrapped onto a second line.' },
      { line: 8, end: 9, text: '- A list item with nothing to keep. Its second line says always.' },
      { line: 11, end: 11, text: 'Never a plain line.' },
      { line: 16, end: 16, text: 'It refused, then it stops.' },
      { line: 20, end: 20, text: '- Must after the tilde fence.' },
      { line: 22, end: 22, text: 'An indented line after a blank line, which must stand alone.' },
    ];
    expect(ruleLines(FIXTURE)).toEqual(entries);
    const numbered = [...entries];
    numbered.splice(3, 0, { line: 10, end: 10, text: '1. A numbered item with no rule word.' });
    expect(ruleLines(FIXTURE, true)).toEqual(numbered);
  });

  it('risk:regression rewording or removing or reordering one rule line names its file and line while a non-rule line change names nothing (ST-LN-70 6-ac-4)', () => {
    const sources = ruleSources();
    const paths = sources.map((s) => s.path);
    expect(paths).toEqual(
      [...Object.keys(agents).map((k) => `packages/core/agents/${k}`), ...Object.keys(skills).map((k) => `packages/core/skills/${k}`), RULESET].sort(),
    );
    const golden = ruleGolden(sources);
    expect(ruleDiff(golden, sources)).toEqual([]);

    const sourceOf = (path: string): RuleSource => {
      const found = sources.find((s) => s.path === path);
      if (!found) throw new Error(`no source ${path}`);
      return found;
    };
    const rulesOf = (path: string): RuleLine[] => ruleLines(sourceOf(path).text, sourceOf(path).numbered);
    const mutated = (path: string, edit: (lines: string[]) => void): RuleSource[] =>
      sources.map((s) => {
        if (s.path !== path) return s;
        const lines = s.text.split('\n');
        edit(lines);
        return { ...s, text: lines.join('\n') };
      });
    const diffOf = (path: string, edit: (lines: string[]) => void): string[] => ruleDiff(golden, mutated(path, edit));
    const shape = /^packages\/core\/\S+\.md:\d+: (new|removed) or reworded rule: /;

    // (a) a reworded first rule: the new text at its line, the old text at line 1 (no earlier rule).
    const e = rulesOf(EXECUTOR);
    const a = diffOf(EXECUTOR, (l) => {
      l[e[0].line - 1] += ' (reworded)';
    });
    expect(a.some((m) => m.startsWith(`${EXECUTOR}:${e[0].line}: new or reworded rule: `))).toBe(true);
    expect(a).toContain(`${EXECUTOR}:1: removed or reworded rule: ${e[0].text}`);
    for (const m of a) expect(m).toMatch(shape);

    // (b) a removed second rule alone: one message, at the line after the end of the rule above it.
    const b = rulesOf(BUILD);
    const bDiff = diffOf(BUILD, (l) => {
      l.splice(b[1].line - 1, b[1].end - b[1].line + 1);
    });
    expect(bDiff).toEqual([`${BUILD}:${b[0].end + 1}: removed or reworded rule: ${b[1].text}`]);

    // (c) a reworded fifth rule of the ruleset: new text at its line, old text after the fourth rule.
    const r = rulesOf(RULESET);
    const c = diffOf(RULESET, (l) => {
      l[r[4].line - 1] += ' (reworded)';
    });
    expect(c.some((m) => m.startsWith(`${RULESET}:${r[4].line}: new or reworded rule: `))).toBe(true);
    expect(c).toContain(`${RULESET}:${r[3].end + 1}: removed or reworded rule: ${r[4].text}`);
    for (const m of c) expect(m).toMatch(shape);

    // (d) a non-rule line and a blank line above every rule shift all lines and name nothing.
    expect(
      ruleDiff(
        golden,
        sources.map((s) => (s.path === EXECUTOR ? { ...s, text: `A line with no rule word.\n\n${s.text}` } : s)),
      ),
    ).toEqual([]);

    // (e) an edit of the first non-rule line after the frontmatter names nothing.
    const eLines = sourceOf(EXECUTOR).text.split('\n');
    const inRule = (n: number): boolean => e.some((x) => x.line <= n && n <= x.end);
    let target = -1;
    for (let i = eLines.indexOf('---', 1) + 1; i < eLines.length; i++) {
      if (eLines[i].trim() !== '' && !/^\s*(`{3,}|~{3,})/.test(eLines[i]) && !inRule(i + 1)) {
        target = i;
        break;
      }
    }
    expect(target).toBeGreaterThan(0);
    expect(
      diffOf(EXECUTOR, (l) => {
        l[target] += ' (edited)';
      }),
    ).toEqual([]);

    // (f) two swapped one-line rules on adjacent lines: one order message, at the first line out of place.
    const i = e.findIndex(
      (x, n) => n + 1 < e.length && x.line === x.end && e[n + 1].line === e[n + 1].end && e[n + 1].line === x.line + 1 && x.text.startsWith('- ') && e[n + 1].text.startsWith('- '),
    );
    expect(i).toBeGreaterThanOrEqual(0);
    const f = diffOf(EXECUTOR, (l) => {
      const first = e[i].line - 1;
      [l[first], l[first + 1]] = [l[first + 1], l[first]];
    });
    expect(f).toEqual([`${EXECUTOR}:${e[i].line}: rule order changed: ${e[i + 1].text}`]);
    expect(f[0]).toMatch(/^packages\/core\/\S+\.md:\d+: /);

    // (g) a blank line directly above every rule of the file names nothing.
    expect(
      diffOf(EXECUTOR, (l) => {
        for (const x of [...e].reverse()) l.splice(x.line - 1, 0, '');
      }),
    ).toEqual([]);

    // (h) golden-side messages: a layout-only difference and an unreadable line each name the golden and a line.
    const gLines = golden.split('\n');
    gLines.splice(1, 0, '');
    expect(ruleDiff(gLines.join('\n'), sources)).toEqual([`${RULE_GOLDEN_PATH}:2: rule golden layout differs from the generated rule lines; no rule changed`]);
    const count = golden.split('\n').length - 1;
    expect(ruleDiff(`${golden}garbage\n`, sources)).toEqual([`${RULE_GOLDEN_PATH}:${count + 1}: unreadable rule golden line: garbage`]);
  });

  it('risk:regression the rule golden holds every rule line of every agent and skill and the ruleset (ST-LN-70 6-ac-4)', async () => {
    const sources = ruleSources();
    const current = ruleGolden(sources);
    const file = fileURLToPath(new URL('./__golden__/rule-lines.txt', import.meta.url));
    const stored = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
    // The message is built from the golden on disk, so a failing comparison always names a file and a line.
    let message = '';
    if (stored === '') message = `${RULE_GOLDEN_PATH}:1: rule golden missing or empty; run vitest -u to write it, then read it before committing`;
    else {
      const changed = ruleDiff(stored, sources);
      if (changed.length > 0) message = ['rule lines changed; read the diff, then run vitest -u if the change is meant:', ...changed].join('\n');
    }
    await expect(current, message).toMatchFileSnapshot('./__golden__/rule-lines.txt');
  });
});

// Phase 10 D-15 (plan 10-12): every rule line of the golden copied from origin/main when Phase 10 began (`rule-lines-base.txt`, written once and never edited) that the sources no longer hold needs a checked entry in
// `rule-cover.json`: `rule` (the rule lives on in the named file: `text`, a quoted part of it, is among that file's current rule lines), `cli` (`text` is in the named source file), `must-stay` (`item` is an item of
// `scripts/must-stay.json`, from plan 18) or `retired` (the plan and why). `vitest -u` rewrites only rule-lines.txt, never this case, so no lost line passes without its entry.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const MIN_QUOTE = 12;
const BASE_LINE = /^(packages\/core\/\S*?\.md): (.*)$/;

interface CoverEntry {
  file: string;
  rule: string;
  cover: string;
  where?: string;
  text?: string;
  item?: string;
  why?: string;
  plan?: string;
}
interface CoverFile {
  base: string;
  entries: CoverEntry[];
}

const readRepoFile = (path: string): string | undefined => {
  if (path.startsWith('/') || path.includes('..') || path.includes('\\')) return undefined;
  const file = ROOT + path;
  return existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : undefined;
};

/** Every string of scripts/must-stay.json (plan 18 gives it its shape); none while the file does not exist. */
function mustStayItems(): string[] {
  const text = readRepoFile('scripts/must-stay.json');
  if (text === undefined) return [];
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(JSON.parse(text));
  return out;
}

/** The problems of a cover file against the sources: each lost base line with no entry, and each entry whose check fails; empty when every lost line is covered. */
function coverProblems(baseGolden: string, sources: readonly RuleSource[], cover: CoverFile, read: (path: string) => string | undefined, mustStay: readonly string[]): string[] {
  const problems: string[] = [];
  if (!/^[0-9a-f]{40}$/.test(cover.base)) problems.push('rule-cover.json: base is not a 40 character commit sha');
  const current = new Map(sources.map((s) => [s.path, ruleLines(s.text, s.numbered).map((r) => r.text)]));
  const left = new Map([...current].map(([path, rules]) => [path, [...rules]]));
  const base: { file: string; rule: string }[] = [];
  for (const raw of baseGolden.split('\n')) {
    if (raw === '') continue;
    const m = BASE_LINE.exec(raw);
    if (m === null) problems.push(`rule-lines-base.txt: unreadable base line: ${raw}`);
    else base.push({ file: m[1], rule: m[2] });
  }
  const entryOf = (file: string, rule: string): CoverEntry | undefined => cover.entries.find((e) => e.file === file && e.rule === rule);
  for (const { file, rule } of base) {
    const rules = left.get(file) ?? [];
    const at = rules.indexOf(rule);
    if (at >= 0) {
      rules.splice(at, 1);
      continue;
    }
    if (entryOf(file, rule) === undefined) problems.push(`${file}: ${rule}: this base rule line is no longer held and has no entry in rule-cover.json`);
  }
  for (const e of cover.entries) {
    const at = `${e.file}: ${e.rule}`;
    if (!base.some((b) => b.file === e.file && b.rule === e.rule)) {
      problems.push(`${at}: the entry names no line of the base`);
      continue;
    }
    const quoted = typeof e.text === 'string' && e.text.length >= MIN_QUOTE;
    if (e.cover === 'rule') {
      const where = typeof e.where === 'string' ? current.get(e.where) : undefined;
      if (where === undefined) problems.push(`${at}: rule cover names no skill, agent or template file in where`);
      else if (!quoted || !where.some((r) => r.includes(e.text as string))) problems.push(`${at}: rule cover: the quoted text is not among the current rule lines of ${e.where}`);
    } else if (e.cover === 'cli') {
      const text = typeof e.where === 'string' ? read(e.where) : undefined;
      if (text === undefined) problems.push(`${at}: cli cover names no source file in where`);
      else if (!quoted || !text.includes(e.text as string)) problems.push(`${at}: cli cover: the quoted text is not in ${e.where}`);
    } else if (e.cover === 'must-stay') {
      if (typeof e.item !== 'string' || e.item === '' || !mustStay.includes(e.item)) problems.push(`${at}: must-stay cover: the item is not in scripts/must-stay.json`);
    } else if (e.cover === 'retired') {
      if (typeof e.why !== 'string' || e.why.trim() === '' || typeof e.plan !== 'string' || e.plan.trim() === '') problems.push(`${at}: retired cover needs why and plan`);
    } else problems.push(`${at}: unknown cover kind ${String(e.cover)}`);
  }
  return problems;
}

describe('rule cover of the Phase 10 base (D-15)', () => {
  const baseFile = fileURLToPath(new URL('./__golden__/rule-lines-base.txt', import.meta.url));
  const coverFile = fileURLToPath(new URL('./__golden__/rule-cover.json', import.meta.url));
  const baseGolden = readFileSync(baseFile, 'utf8').replace(/\r\n/g, '\n');
  const cover = JSON.parse(readFileSync(coverFile, 'utf8')) as CoverFile;
  const sources = ruleSources();
  const problems = (src: readonly RuleSource[] = sources, c: CoverFile = cover): string[] => coverProblems(baseGolden, src, c, readRepoFile, mustStayItems());
  const without = (path: string, rule: string): RuleSource[] =>
    sources.map((s) => {
      if (s.path !== path) return s;
      const found = ruleLines(s.text, s.numbered).find((r) => r.text === rule);
      if (found === undefined) throw new Error(`no rule line ${path}: ${rule}`);
      const lines = s.text.split('\n');
      lines.splice(found.line - 1, found.end - found.line + 1);
      return { ...s, text: lines.join('\n') };
    });
  // a rule line of the base that is held by a skill file of this tree, for the mutated copies below
  const sample = ((): { file: string; rule: string } => {
    // Phase 10 plan 25: the first base line of the file was reworded, so the sample is the first one the sources still hold
    const held = new Set(ruleLines(sources.find((s) => s.path === 'packages/core/skills/accord/review-record.md')?.text ?? '').map((r) => r.text));
    const m = BASE_LINE.exec(baseGolden.split('\n').find((l) => l.startsWith('packages/core/skills/accord/review-record.md: ') && held.has(l.slice('packages/core/skills/accord/review-record.md: '.length))) ?? '');
    if (m === null) throw new Error('the base holds no review-record.md rule line');
    return { file: m[1], rule: m[2] };
  })();

  it('risk:regression every base rule line the sources no longer hold has a checked entry in rule-cover.json (D-15)', () => {
    expect(readFileSync(baseFile, 'utf8').length, 'rule-lines-base.txt holds the base golden').toBeGreaterThan(1000);
    expect(problems()).toEqual([]);
  });

  it('risk:regression a copy of the sources with one base rule line removed fails naming the file and the line, and an entry of each kind clears it only when its check holds (D-15)', () => {
    const removed = without(sample.file, sample.rule);
    expect(problems(removed).filter((p) => p.startsWith(`${sample.file}: ${sample.rule}: `))).toHaveLength(1);
    const entry = (e: Partial<CoverEntry>): CoverFile => ({ base: cover.base, entries: [...cover.entries, { file: sample.file, rule: sample.rule, cover: 'retired', ...e }] });
    const other = 'packages/core/skills/accord/review.md';
    const quote = ruleLines(sources.find((s) => s.path === other)?.text ?? '')[0].text.slice(0, 40);
    // rule: a quoted part of the rule is among the named file's current rule lines
    expect(problems(removed, entry({ cover: 'rule', where: other, text: quote }))).toEqual([]);
    expect(problems(removed, entry({ cover: 'rule', where: other, text: 'a quoted text no rule line holds' }))).toHaveLength(1);
    expect(problems(removed, entry({ cover: 'rule', where: 'packages/core/skills/accord/not-a-file.md', text: quote }))).toHaveLength(1);
    // cli: a quoted message is in the named source file
    expect(problems(removed, entry({ cover: 'cli', where: 'packages/core/src/skills/targets.ts', text: 'export function stageFile(' }))).toEqual([]);
    expect(problems(removed, entry({ cover: 'cli', where: 'packages/core/src/skills/targets.ts', text: 'a message that file never holds' }))).toHaveLength(1);
    expect(problems(removed, entry({ cover: 'cli', where: '../packages/core/src/skills/targets.ts', text: 'export function stageFile(' }))).toHaveLength(1);
    // retired: the plan and why
    expect(problems(removed, entry({ why: 'the rule has no old form', plan: '10-12' }))).toEqual([]);
    expect(problems(removed, entry({ plan: '10-12' }))).toHaveLength(1);
    expect(problems(removed, entry({ why: 'the rule has no old form' }))).toHaveLength(1);
    // must-stay: the item is one of scripts/must-stay.json
    expect(problems(removed, entry({ cover: 'must-stay', item: 'an item that is not there' }))).toHaveLength(1);
    // an unknown kind and an entry naming a line the base does not hold
    expect(problems(removed, entry({ cover: 'moved' }))).toHaveLength(1);
    expect(problems(sources, { base: cover.base, entries: [...cover.entries, { file: sample.file, rule: 'a line that is not in the base', cover: 'retired', why: 'x', plan: 'y' }] })).toHaveLength(1);
    expect(problems(sources, { base: 'main', entries: cover.entries })).toEqual(['rule-cover.json: base is not a 40 character commit sha']);
  });

  it('risk:regression the cover case reads the base copy and never rule-lines.txt, so vitest -u cannot make a lost line pass (D-15)', () => {
    // the snapshot case above rewrites only rule-lines.txt; this case compares the base with the sources, so a rewritten snapshot changes nothing here
    const removed = without(sample.file, sample.rule);
    expect(problems(removed).length).toBeGreaterThan(0);
    // a golden rewritten to the new sources would hide the loss; the base is never it
    expect(coverProblems(ruleGolden(removed), removed, { base: cover.base, entries: [] }, readRepoFile, [])).toEqual([]);
  });
});

// Phase 10 D-15 (plan 10-18, the Legacy rule of 10-01-PLAN.md): a line stating a cut-off rule's old form often holds no rule word, so the rule golden does not hold it. `legacy-lines-base.txt` is the output of
// `git grep -n -i -E <legacyMark> origin/main -- packages/core/skills packages/core/agents` at release B's start (the commit `legacyBase` names), written once and never edited. Each of its lines whose file no
// longer holds that line (trimmed) needs an entry in rule-cover.json's `legacy` list: `cli` (form 1: the `where` line holds `quote`, the CLI text that prints the old rule, and the `test` line opens an `it(` or `test(` case),
// `rule` (form 2: the branch reworded or moved, `quote` of at least 20 characters is in the current text of `where`) or `must-stay` (`quote` is an item of `scripts/must-stay.json`). A `retired` entry is refused:
// a branch the CLI does not print stays. The case reads plain files, never rule-lines.txt, so `vitest -u` cannot pass it.
const LEGACY_LINE = /^origin\/main:(packages\/core\/(?:skills|agents)\/\S+?\.md):(\d+):(.*)$/;
const LEGACY_MARK = ['0\\.[0-9]+\\.[0-9]+', 'older accord', 'claimed before', 'claimed under', 'earlier .?ruleset'];
const MIN_RULE_QUOTE = 20;
const CASE_OPEN = /^\s*(?:it|test)(?:\.\w+)*\s*\(/;

interface LegacyEntry {
  file: string;
  text: string;
  cover: string;
  where?: string;
  quote?: string;
  test?: string;
  plan?: string;
}
interface LegacyCover {
  legacyBase: string;
  legacyMark: string[];
  legacy: LegacyEntry[];
}

const flat = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The line `<path>:<n>` names in a repository file: its text, or undefined when the path or the line does not exist. */
function lineAt(ref: string | undefined, read: (path: string) => string | undefined): string | undefined {
  const m = ref === undefined ? null : /^(\S+):(\d+)$/.exec(ref);
  if (m === null) return undefined;
  const text = read(m[1]);
  return text === undefined ? undefined : text.split('\n')[Number(m[2]) - 1];
}

/** The problems of the legacy list against the sources: each lost base line with no entry, and each entry whose check fails; empty when every lost line is covered. */
function legacyProblems(baseText: string, cover: LegacyCover, read: (path: string) => string | undefined, mustStay: readonly string[]): string[] {
  const problems: string[] = [];
  if (!/^[0-9a-f]{40}$/.test(cover.legacyBase ?? '')) problems.push('rule-cover.json: legacyBase is not a 40 character commit sha');
  if (JSON.stringify(cover.legacyMark) !== JSON.stringify(LEGACY_MARK)) problems.push('rule-cover.json: legacyMark is not the five patterns of the Legacy rule');
  const base: { file: string; line: number; text: string }[] = [];
  for (const raw of baseText.split('\n')) {
    if (raw === '') continue;
    const m = LEGACY_LINE.exec(raw);
    if (m === null) problems.push(`legacy-lines-base.txt: unreadable base line: ${raw}`);
    else base.push({ file: m[1], line: Number(m[2]), text: m[3].trim() });
  }
  const held = new Map<string, Set<string>>();
  const linesOf = (file: string): Set<string> => {
    let set = held.get(file);
    if (set === undefined) {
      set = new Set((read(file) ?? '').split('\n').map((l) => l.trim()));
      held.set(file, set);
    }
    return set;
  };
  const entries = cover.legacy ?? [];
  for (const b of base) {
    if (linesOf(b.file).has(b.text)) continue;
    if (!entries.some((e) => e.file === b.file && e.text === b.text)) problems.push(`${b.file}:${b.line}: ${b.text}: this legacy line is no longer held and has no entry in the legacy list of rule-cover.json`);
  }
  for (const e of entries) {
    const at = `${e.file}: ${e.text}`;
    if (!base.some((b) => b.file === e.file && b.text === e.text)) {
      problems.push(`${at}: the legacy entry names no line of the base`);
      continue;
    }
    if (typeof e.plan !== 'string' || e.plan.trim() === '') problems.push(`${at}: the legacy entry names no plan`);
    if (e.cover === 'cli') {
      const quote = e.quote;
      const where = lineAt(e.where, read);
      if (typeof quote !== 'string' || quote === '' || where === undefined || !where.includes(quote)) problems.push(`${at}: cli cover: the line ${String(e.where)} does not hold the quote`);
      const test = lineAt(e.test, read);
      if (test === undefined || !CASE_OPEN.test(test)) problems.push(`${at}: cli cover: the line ${String(e.test)} opens no it( or test( case`);
    } else if (e.cover === 'rule') {
      const file = typeof e.where === 'string' && /^packages\/core\/(?:skills|agents)\/\S+\.md$/.test(e.where) ? read(e.where) : undefined;
      if (typeof e.quote !== 'string' || e.quote.length < MIN_RULE_QUOTE) problems.push(`${at}: rule cover: the quote is shorter than ${MIN_RULE_QUOTE} characters`);
      else if (file === undefined || !flat(file).includes(flat(e.quote))) problems.push(`${at}: rule cover: the quote is not in the current text of ${String(e.where)}`);
    } else if (e.cover === 'must-stay') {
      if (typeof e.quote !== 'string' || e.quote === '' || !mustStay.includes(e.quote)) problems.push(`${at}: must-stay cover: the quote is not an item of scripts/must-stay.json`);
    } else if (e.cover === 'retired') problems.push(`${at}: a legacy line is never retired: the CLI prints its rule (cli) or the branch stays (rule)`);
    else problems.push(`${at}: unknown cover kind ${String(e.cover)}`);
  }
  return problems;
}

describe('legacy cover of the release B base (D-15)', () => {
  const legacyFile = fileURLToPath(new URL('./__golden__/legacy-lines-base.txt', import.meta.url));
  const coverFile = fileURLToPath(new URL('./__golden__/rule-cover.json', import.meta.url));
  const baseText = readFileSync(legacyFile, 'utf8').replace(/\r\n/g, '\n');
  const cover = JSON.parse(readFileSync(coverFile, 'utf8')) as LegacyCover;
  const problems = (read: (path: string) => string | undefined = readRepoFile, c: LegacyCover = cover, stay: readonly string[] = mustStayItems()): string[] => legacyProblems(baseText, c, read, stay);
  // a base line this tree still holds, with no entry of its own: a mutated copy without it must fail, whatever later plans rewrite
  const first = ((): { file: string; line: number; text: string } => {
    for (const raw of baseText.split('\n')) {
      const m = LEGACY_LINE.exec(raw);
      if (m === null) continue;
      const text = m[3].trim();
      const held = (readRepoFile(m[1]) ?? '').split('\n').some((l) => l.trim() === text);
      if (held && !cover.legacy.some((e) => e.file === m[1] && e.text === text)) return { file: m[1], line: Number(m[2]), text };
    }
    throw new Error('the legacy base holds no line this tree still holds');
  })();
  const readWithout = (file: string, text: string): ((path: string) => string | undefined) => (path) =>
    path === file
      ? (readRepoFile(path) ?? '')
          .split('\n')
          .filter((l) => l.trim() !== text)
          .join('\n')
      : readRepoFile(path);
  const entry = (e: Partial<LegacyEntry>): LegacyCover => ({ ...cover, legacy: [...cover.legacy, { file: first.file, text: first.text, cover: 'rule', plan: '10-18', ...e }] });
  const caseLine = `packages/core/test/rule-coverage.test.ts:${(readRepoFile('packages/core/test/rule-coverage.test.ts') ?? '').split('\n').findIndex((l) => CASE_OPEN.test(l)) + 1}`;

  it('risk:regression every legacy line of the release B base that the sources no longer hold names the CLI line that prints its old rule or the branch that keeps it (D-15)', () => {
    expect(baseText.split('\n').length, 'legacy-lines-base.txt holds the base grep').toBeGreaterThan(30);
    expect(problems()).toEqual([]);
  });

  it('risk:regression a copy of the sources with one base legacy line removed fails naming the file, the line and the text, and an entry of each kind clears it only when its check holds (D-15)', () => {
    const removed = readWithout(first.file, first.text);
    const lost = problems(removed).filter((p) => p.startsWith(`${first.file}:${first.line}: ${first.text}`));
    expect(lost).toHaveLength(1);
    // rule: the quote, at least 20 characters, is in the current text of the named skill or agent file
    const here = (readRepoFile(first.file) ?? '').split('\n').find((l) => l.trim().length >= MIN_RULE_QUOTE && l.trim() !== first.text) ?? '';
    expect(here).not.toBe('');
    expect(problems(removed, entry({ where: first.file, quote: here.trim() }))).toEqual([]);
    expect(problems(removed, entry({ where: first.file, quote: here.trim().slice(0, MIN_RULE_QUOTE - 1) }))).toHaveLength(1);
    expect(problems(removed, entry({ where: first.file, quote: 'a quote that the file never holds' }))).toHaveLength(1);
    expect(problems(removed, entry({ where: `../${first.file}`, quote: here.trim() }))).toHaveLength(1);
    // cli: the where line holds the quote and the test line opens a case
    const cliWhere = 'packages/core/src/skills/targets.ts:5';
    const cliQuote = "import { renderSkill, skillLoads } from './render.js';";
    expect(problems(removed, entry({ cover: 'cli', where: cliWhere, quote: cliQuote, test: caseLine }))).toEqual([]);
    expect(problems(removed, entry({ cover: 'cli', where: cliWhere, quote: 'a message that line never holds', test: caseLine }))).toHaveLength(1);
    expect(problems(removed, entry({ cover: 'cli', where: cliWhere, quote: cliQuote, test: 'packages/core/test/rule-coverage.test.ts:1' }))).toHaveLength(1);
    expect(problems(removed, entry({ cover: 'cli', where: cliWhere, quote: '', test: caseLine }))).toHaveLength(1);
    // must-stay: the quote is an item of scripts/must-stay.json
    expect(problems(removed, entry({ cover: 'must-stay', quote: 'an item of the list' }), ['an item of the list'])).toEqual([]);
    expect(problems(removed, entry({ cover: 'must-stay', quote: 'an item that is not there' }), ['an item of the list'])).toHaveLength(1);
    // retired is refused, an unknown kind fails, and an entry naming a line the base does not hold fails
    expect(problems(removed, entry({ cover: 'retired' }))).toHaveLength(1);
    expect(problems(removed, entry({ cover: 'moved' }))).toHaveLength(1);
    expect(problems(readRepoFile, entry({ text: 'a line that is not in the base' }))).toHaveLength(1);
    expect(problems(readRepoFile, { ...cover, legacyBase: 'main' })).toHaveLength(1);
  });

  it('risk:regression the legacy case reads the base copy and the source files and never rule-lines.txt, so vitest -u cannot make a lost line pass (D-15)', () => {
    // a lost line with no entry fails whatever the rule golden holds, and an entry that retires it fails too
    expect(problems(readWithout(first.file, first.text), { ...cover, legacy: [] }).length).toBeGreaterThan(0);
    expect(problems(readWithout(first.file, first.text), entry({ cover: 'retired' })).length).toBeGreaterThan(0);
  });
});
