// A private planning id (a decision, threat, finding, rule or backlog number, an acceptance number, or the word
// phase or plan with a number) points into a repository that a reader of accord cannot open, and a team numbers
// its own decisions the same way. This ratchet counts such ids in the three places a reader meets them: the
// string literals of packages/*/src (every message, help text and the CI workflow template), the lines of the
// pane files under packages/core/panel, and the test titles. Source comments have their own ratchet. Test
// bodies, fixtures, goldens and text that reaches accord from a user at run time are not its subject: a team's
// ticket may well hold its own D-01.
//
// The stored counts only go down. When a count fell, lower the file's entry in __golden__/private-ids.json to the
// number the failure names, or remove the entry when nothing is left. When a count rose, take the id out and
// state the reason in words.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const baselineFile = fileURLToPath(new URL('./__golden__/private-ids.json', import.meta.url));

/** An id stands alone: one that touches a letter, a digit or a hyphen is part of another word. */
const PRIVATE = String.raw`(?<![\w-])(?:D-\d+|L-\d{2}|T-\d+(?:\.\d+)*-\d+|(?:CR|WR|IN)-\d+|RVT-\d+|999\.\d+)(?![\w-])|(?<![\w.-])\d+(?:\.\d+)*-ac-\d+|\bPhase \d+|\bplan \d+\b|\bPitfall \d+|\bRuling R\d+`;
// A line that also names a public ticket is left out, as in the comment ratchet: every reader can open that ticket.
const PUBLIC = /\b(?:ST|BUG)-LN-\d+\b/;

// PRIVATE without its boundaries, so it is met by every text PRIVATE can be met in: a file without it is not parsed,
// which halves the time of a scan.
const MAYBE = /(?:D|L|T|CR|WR|IN|RVT)-\d|999\.\d|\d-ac-\d|(?:Phase|plan|Pitfall|Ruling R) ?\d/;

/** True when the line holds a private id and names no public ticket. */
function cites(line: string): boolean {
  return new RegExp(PRIVATE).test(line) && !PUBLIC.test(line);
}

const citingLines = (text: string): number => text.split(/\r?\n/).filter(cites).length;

// Comments are not read, so neither is what JSDoc holds.
const parse = (text: string): ts.SourceFile => ts.createSourceFile('x.ts', text, { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone });

/** The text of a string literal, a template without parts, or the head, middle and tail of a template with parts. */
function literalText(node: ts.Node): string | undefined {
  return ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : undefined;
}

/** How many lines of the literals of one source cite a private id; comments and `${}` parts are no literals. */
function stringCount(text: string): number {
  let count = 0;
  const visit = (node: ts.Node): void => {
    const literal = literalText(node);
    if (literal !== undefined) count += citingLines(literal);
    ts.forEachChild(node, visit);
  };
  visit(parse(text));
  return count;
}

/** The name a call hangs on: `it` for `it(…)`, `it.skipIf(x)(…)`, `it.each(rows)(…)` and `it.each`…`(…)`. */
function calleeRoot(node: ts.Expression): string | undefined {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node) || ts.isCallExpression(node)) return calleeRoot(node.expression);
  if (ts.isTaggedTemplateExpression(node)) return calleeRoot(node.tag);
  return undefined;
}

/** Every literal part of a title, joined: a title may be a template or a sum of strings. */
function titleText(node: ts.Node): string {
  const literal = literalText(node);
  if (literal !== undefined) return literal;
  const parts: string[] = [];
  ts.forEachChild(node, (child) => void parts.push(titleText(child)));
  return parts.join('');
}

/** How many `it`, `test` and `describe` calls of one test source have a title that cites a private id. */
function titleCount(text: string): number {
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.arguments.length >= 2 && ['it', 'test', 'describe'].includes(calleeRoot(node.expression) ?? '')) {
      if (cites(titleText(node.arguments[0]!))) count++;
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(text));
  return count;
}

type Counts = Record<string, number>;
interface Groups { strings: Counts; panel: Counts; titles: Counts }
interface Scan { counts: Groups; sources: number; panes: number }

/** The files under `dir` with the ending `ext`, generated ones left out; none when the folder does not exist. */
function filesUnder(dir: string, ext: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(ext))
    .map((d) => join(d.parentPath, d.name))
    .filter((file) => !file.split(sep).includes('generated'));
}

/** The counts of one repository, per posix path from its root; files with none are left out. */
function scan(root: string): Scan {
  const counts: Groups = { strings: {}, panel: {}, titles: {} };
  const packages = join(root, 'packages');
  const names = existsSync(packages) ? readdirSync(packages, { withFileTypes: true }).filter((p) => p.isDirectory()).map((p) => p.name) : [];
  const note = (group: Counts, file: string, count: (text: string) => number): void => {
    const text = readFileSync(file, 'utf8');
    const n = MAYBE.test(text) ? count(text) : 0;
    if (n > 0) group[relative(root, file).split(sep).join('/')] = n;
  };
  let sources = 0;
  for (const name of names) {
    for (const file of filesUnder(join(packages, name, 'src'), '.ts')) {
      sources++;
      note(counts.strings, file, stringCount);
    }
    for (const file of filesUnder(join(packages, name, 'test'), '.ts')) note(counts.titles, file, titleCount);
  }
  const panes = filesUnder(join(packages, 'core', 'panel'), '.js');
  for (const file of panes) note(counts.panel, file, citingLines);
  return { counts, sources, panes: panes.length };
}

/** One message per file whose count differs from the stored one, in path order; a scan that read too little is one too. */
// The stored `panel` group is empty, which is its correct state today: the pane files hold no id. A scan that finds no
// pane file is still refused, so the empty group never passes because nothing was read.
function ratchetProblems({ counts, sources, panes }: Scan, baseline: Groups): string[] {
  // Two empty lists are equal: a scan that found no source would pass for free.
  if (sources < 100 || panes === 0) return [`the scan read ${sources} source file(s) and ${panes} pane file(s); it must read at least 100 and 1`];
  const problems: string[] = [];
  for (const group of ['strings', 'panel', 'titles'] as const) {
    const found = counts[group];
    const stored = baseline[group];
    for (const file of [...new Set([...Object.keys(found), ...Object.keys(stored)])].sort()) {
      const n = found[file] ?? 0;
      const entry = stored[file];
      const at = `${group} ${file}: ${n} found, ${entry ?? 'no'} stored`;
      if (entry === 0) problems.push(`${at}; remove the entry`);
      else if (n > (entry ?? 0)) problems.push(`${at}; take the private planning id out and state the reason in words`);
      else if (entry !== undefined && n < entry) problems.push(`${at}; ${n === 0 ? 'remove the entry' : `lower the entry to ${n}`}`);
    }
  }
  return problems;
}

/** An id put together at run time, so this file does not count itself. */
const id = (head: string, tail: string): string => `${head}-${tail}`;

it('risk:regression a string or template literal that holds an id counts once per id line, and a comment and a substituted part do not count', () => {
  const d = id('D', '12');
  expect(stringCount(`const a = 'refused (${d}), see ${d}';`)).toBe(1);
  expect(stringCount(`const a = "one (${d})"; const b = 'two (${d})';`)).toBe(2);
  expect(stringCount(`const a = \`first ${d}\nsecond\nthird ${d}\`;`)).toBe(2);
  expect(stringCount(`const a = \`head ${d} \${x} middle ${d} \${y} tail ${d}\`;`)).toBe(3);
  expect(stringCount(`// ${d}\n/* ${d} */\nconst a = 1; // ${d}`)).toBe(0);
  expect(stringCount('const a = `x ${' + d.replace('-', ' - ') + '} y`;')).toBe(0);
});

it('risk:regression a pane line counts whether it is code or comment, and a title counts in every form of it, test and describe', () => {
  const d = id('D', '12');
  expect(citingLines(`// ${d}\r\nconst a = '${d}';\r\nconst b = 2;`)).toBe(2);
  const titled = [
    `it('x (${d})', () => {});`,
    `test('x (${d})', () => {}, 100);`,
    `describe('x (${d})', () => {});`,
    `it.skipIf(win)('x (${d})', () => {});`,
    `it.each([1])('x %s (${d})', () => {});`,
    `it.each\`a\n\${1}\`('x $a (${d})', () => {});`,
    `it(\`x \${y} (${d})\`, () => {});`,
    `it('x ' + '(${d})', () => {});`,
  ];
  for (const source of titled) expect(titleCount(source), source).toBe(1);
  expect(titleCount(`it.todo('x (${d})'); other('x (${d})', 1); re.test('x (${d})', 1); it('x', () => '${d}');`)).toBe(0);
});

it('risk:regression a line that names a public ticket is left out, and an id that touches a letter, a digit or a hyphen is none', () => {
  const ids = [`(${id('D', '11')})`, `${id('L', '07')},`, `${id('T', '25-01')}.`, `${id('WR', '06')}:`, id('CR', '1'), id('IN', '4'), id('RVT', '12'), ['999', '12'].join('.'), id('12', 'ac-3'), id('08.9', 'ac-1'), ['Phase', '12'].join(' '), ['plan', '04'].join(' '), ['Pitfall', '2'].join(' '), ['Ruling', 'R3'].join(' ')];
  for (const text of ids) expect([cites(`see ${text}`), MAYBE.test(text)], text).toEqual([true, true]);
  for (const ticket of [id('ST', 'LN-84'), id('BUG', 'LN-23')]) expect(cites(`${ticket} ${id('D', '05')}`), ticket).toBe(false);
  for (const text of [id('I' + 'D', '12'), 'R100', id('XD', '1'), id('D', '1x'), id(id('D', '1'), 'x'), id('A', '1'), id('T', '1'), 'P1', 'plan 4th']) expect(cites(`see ${text}`), text).toBe(false);
});

it('risk:regression a count that rose, fell, has no entry or has an entry of zero gives one message naming the file and both numbers', () => {
  const of = (strings: Counts, panel: Counts = {}, titles: Counts = {}): Groups => ({ strings, panel, titles });
  const read = (counts: Groups): Scan => ({ counts, sources: 100, panes: 1 });
  const only = (found: Groups, stored: Groups): string => {
    const problems = ratchetProblems(read(found), stored);
    expect(problems).toHaveLength(1);
    return problems[0]!;
  };
  expect(only(of({ 'a.ts': 3 }), of({ 'a.ts': 2 }))).toContain('strings a.ts: 3 found, 2 stored');
  expect(only(of({}, { 'p.js': 1 }), of({}, { 'p.js': 2 }))).toContain('panel p.js: 1 found, 2 stored; lower the entry to 1');
  expect(only(of({}, {}, { 't.ts': 1 }), of({}))).toContain('titles t.ts: 1 found, no stored');
  expect(only(of({}), of({ 'a.ts': 2 }))).toContain('strings a.ts: 0 found, 2 stored; remove the entry');
  expect(only(of({}), of({ 'a.ts': 0 }))).toContain('strings a.ts: 0 found, 0 stored; remove the entry');
  expect(only(of({ 'a.ts': 1 }), of({ 'a.ts': 0 }))).toContain('strings a.ts: 1 found, 0 stored');
  expect(ratchetProblems(read(of({ 'b.ts': 1, 'a.ts': 2 })), of({ 'a.ts': 2, 'b.ts': 1 }))).toEqual([]);
  expect(ratchetProblems(read(of({ 'b.ts': 1, 'a.ts': 1 })), of({})).map((p) => p.split(':')[0])).toEqual(['strings a.ts', 'strings b.ts']);
});

it('risk:regression a scan of an empty folder, of fewer than 100 source files or of no pane file is refused', () => {
  const root = mkdtempSync(join(tmpdir(), 'accord-ids-'));
  const empty: Groups = { strings: {}, panel: {}, titles: {} };
  const write = (rel: string): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), 'export const a = 1;\n');
  };
  try {
    expect(ratchetProblems(scan(root), empty)).toEqual(['the scan read 0 source file(s) and 0 pane file(s); it must read at least 100 and 1']);
    write('packages/core/panel/view.js');
    for (let i = 0; i < 99; i++) write(`packages/core/src/f${i}.ts`);
    write('packages/core/src/generated/g.ts');
    expect(ratchetProblems(scan(root), empty)).toHaveLength(1);
    write('packages/cli/src/last.ts');
    expect(ratchetProblems(scan(root), empty)).toEqual([]);
    rmSync(join(root, 'packages/core/panel'), { recursive: true });
    expect(ratchetProblems(scan(root), empty)).toHaveLength(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('risk:regression the real tree holds every file at its stored count', () => {
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8')) as Groups;
  expect(ratchetProblems(scan(repoRoot), baseline)).toEqual([]);
  // The scan parses some megabytes of source and tests; the whole suite runs beside it.
}, 300_000);
