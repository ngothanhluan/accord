// A comment under packages/*/src that points into the private planning repository (a decision id or a phase number)
// cannot be opened by a reader of the public repository. This ratchet counts such comment lines per file and
// holds each count at its stored baseline: a new citation fails, and removing one forces the baseline down.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const baselineFile = fileURLToPath(new URL('./__golden__/comment-citations.json', import.meta.url));

/** A whole-line comment: `//`, `/*`, a block-comment body line starting with `*`, or a closing `*` + `/`. */
const WHOLE = /^\s*(\/\/|\/\*|\*(?!\/)|\*\/)/;
/** A private planning id: a decision id (letter D, a hyphen, digits) or the word Phase with a number. Case-sensitive. */
const PRIVATE = /\b(?:D-\d+|Phase \d+(?:\.\d+)*)\b/;
// A line that also names a public ticket id is left out: the decision it cites resolves inside that public ticket,
// which every reader of the repository can open. Dropping this exemption means deleting the PUBLIC_TICKET test
// from `citation` below and re-baselining the golden file.
const PUBLIC_TICKET = /\b(?:ST|BUG)-LN-\d+\b/;

/** True when the line is a whole-line comment that cites a private planning id and names no public ticket id. */
function citation(line: string): boolean {
  return WHOLE.test(line) && PRIVATE.test(line) && !PUBLIC_TICKET.test(line);
}

/** How many lines of a source text are citations. */
function citationCount(text: string): number {
  return text.replace(/\r\n/g, '\n').split('\n').filter(citation).length;
}

/** Citation count per `*.ts` file under every `packages/<name>/src`, keyed by posix path from the root; files with none are left out. */
function citationCounts(root: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const packages = join(root, 'packages');
  for (const pkg of readdirSync(packages, { withFileTypes: true })) {
    const src = join(packages, pkg.name, 'src');
    if (!pkg.isDirectory() || !existsSync(src)) continue;
    for (const d of readdirSync(src, { recursive: true, withFileTypes: true })) {
      if (!d.isFile() || !d.name.endsWith('.ts')) continue;
      const file = join(d.parentPath, d.name);
      const rel = relative(root, file).split(sep).join('/');
      if (rel.includes('/generated/')) continue;
      const n = citationCount(readFileSync(file, 'utf8'));
      if (n > 0) counts[rel] = n;
    }
  }
  return counts;
}

/** One message per way the counts differ from the baseline; empty when they agree. */
function ratchetProblems(counts: Record<string, number>, baseline: Record<string, number>): string[] {
  const problems: string[] = [];
  for (const file of Object.keys(counts).sort()) {
    const n = counts[file];
    const entry = baseline[file];
    if (entry === undefined) problems.push(`${file}: ${n} comment line(s) cite a private planning id and the file has no baseline entry; state the reason in words instead`);
    else if (n > entry) problems.push(`${file}: ${n} comment line(s) cite a private planning id, above its baseline entry of ${entry}; state the reason in words instead`);
  }
  for (const file of Object.keys(baseline).sort()) {
    const entry = baseline[file];
    const n = counts[file] ?? 0;
    if (entry === 0) problems.push(`${file}: baseline entry is 0; remove the entry`);
    else if (n === 0) problems.push(`${file}: no comment line cites a private planning id any more; remove the entry (was ${entry})`);
    else if (entry > n) problems.push(`${file}: ${n} comment line(s) cite a private planning id, below its baseline entry of ${entry}; lower the entry to ${n}`);
  }
  return problems;
}

it('risk:regression a comment line counts as a citation only when it is a whole-line comment with a private planning id and no public ticket id (12-ac-13, D-15)', () => {
  for (const line of ['// D-12: why', ' * Phase 08.9 D-02: x', '/* Phase 10.1.1 */', '*/ D-7', '  // Phase 3']) expect(citation(line), line).toBe(true);
  for (const line of ['// ST-LN-84 D-05: x', '// BUG-LN-23 Phase 3', "const x = 'D-12';", '// the plan phase of a ticket', 'foo(); // D-12 trailing', '// phase 3 lowercase', '// ID-12']) {
    expect(citation(line), line).toBe(false);
  }
});

it('risk:regression a comment citing a private planning id fails the ratchet, and one that also names a public ticket id is left out because the decision resolves inside that public ticket (12-ac-13)', () => {
  expect(citationCount('// D-05: x\n// Phase 8 note\nconst a = 1;\r\n')).toBe(2);
  expect(citationCount('// D-05: x\r\n// Phase 8 note\r\n')).toBe(2);
  expect(citationCount('// ST-LN-84 D-05: x\n// BUG-LN-23 Phase 8 note\n')).toBe(0);
  const problems = ratchetProblems({ 'new.ts': 2 }, {});
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain('new.ts');
});

it('risk:regression the ratchet names a file whose count rose, is new, fell, vanished or sits at 0, and is quiet when counts equal the baseline (12-ac-13, D-15)', () => {
  expect(ratchetProblems({ 'a.ts': 3 }, { 'a.ts': 2 }).join('\n')).toContain('a.ts');
  const added = ratchetProblems({ 'a.ts': 2, 'b.ts': 1 }, { 'a.ts': 2 });
  expect(added).toHaveLength(1);
  expect(added[0]).toContain('b.ts');
  const fell = ratchetProblems({ 'a.ts': 1 }, { 'a.ts': 2 });
  expect(fell).toHaveLength(1);
  expect(fell[0]).toContain('a.ts');
  expect(fell[0]).toContain('1');
  const gone = ratchetProblems({}, { 'a.ts': 2 });
  expect(gone).toHaveLength(1);
  expect(gone[0]).toContain('a.ts');
  expect(gone[0]).toContain('remove the entry');
  const zero = ratchetProblems({}, { 'a.ts': 0 });
  expect(zero).toHaveLength(1);
  expect(zero[0]).toContain('a.ts');
  expect(ratchetProblems({ 'a.ts': 2 }, { 'a.ts': 2 })).toEqual([]);
});

it('risk:regression the real source tree holds every file at its baseline entry (12-ac-13, D-15)', () => {
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8')) as Record<string, number>;
  const counts = citationCounts(repoRoot);
  // A scan that matches nothing would pass for free.
  const scanned = readdirSync(join(repoRoot, 'packages'), { withFileTypes: true })
    .filter((p) => p.isDirectory() && existsSync(join(repoRoot, 'packages', p.name, 'src')))
    .flatMap((p) => readdirSync(join(repoRoot, 'packages', p.name, 'src'), { recursive: true, withFileTypes: true }))
    .filter((d) => d.isFile() && d.name.endsWith('.ts')).length;
  expect(scanned).toBeGreaterThan(100);
  expect(ratchetProblems(counts, baseline)).toEqual([]);
});
