// The design record lists every name and text shape accord writes on its own, with the config key that changes it or the reason it stays fixed; this file holds the list and the source to each other, both ways.
// The helpers follow design-trust-text.test.ts (copied, not imported).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), 'utf8').replace(/\r\n/g, '\n');
const design = read('docs/design.md');
const flat = (text: string): string => text.replace(/\s+/g, ' ');

/** The paragraph that opens with the bold name, up to the next blank line; empty when there is none. */
const paragraph = (name: string): string => {
  const start = design.indexOf(`**${name}.**`);
  if (start < 0) return '';
  const end = design.indexOf('\n\n', start);
  return design.slice(start, end < 0 ? undefined : end);
};

/** The table rows (each a list of cells) of the table that follows the `Conventions accord fixes` paragraph. */
const tableRows = (): string[][] => {
  const start = design.indexOf('**Conventions accord fixes.**');
  if (start < 0) return [];
  const after = design.indexOf('\n\n', start);
  if (after < 0) return [];
  const rows: string[][] = [];
  for (const line of design.slice(after + 2).split('\n')) {
    if (!line.startsWith('|')) break;
    rows.push(line.split('|').slice(1, -1).map((cell) => cell.trim()));
  }
  return rows.slice(2); // the header and the rule under it
};

const WORDS = 'backlog|drop|conventions|slice|upgrade|release|fix|t';
/** A quoted branch or ref prefix, as `'conventions/'`, `` `slice/${id}` `` or `'refs/heads/fix/'`. */
const PREFIX = new RegExp('[\'"`](?:refs/heads/|origin/)?(' + WORDS + ')/(?:[\'"`$])', 'g');

const sourceFiles = (dir: string): string[] =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts'))
    .map((e) => join(e.parentPath, e.name).replaceAll('\\', '/'))
    .filter((path) => !path.includes('/generated/'));

/** The code of a source file: lines that are only a comment are dropped and a trailing `// ...` comment is cut. */
const codeOf = (text: string): string[] =>
  text.split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).map((line) => line.replace(/\s\/\/\s.*$/, ''));

const sources = [...sourceFiles('packages/cli/src'), ...sourceFiles('packages/core/src')].map((path) => ({ path, code: codeOf(readFileSync(path, 'utf8').replace(/\r\n/g, '\n')) }));

/** Every branch-prefix word the source quotes in code, with the files that quote it. */
const prefixesInSource = (): Map<string, string[]> => {
  const found = new Map<string, string[]>();
  for (const { path, code } of sources) {
    for (const line of code) {
      for (const m of line.matchAll(PREFIX)) found.set(m[1]!, [...new Set([...(found.get(m[1]!) ?? []), path])]);
    }
  }
  return found;
};

const inSource = (needle: string): boolean => sources.some(({ code }) => code.some((line) => line.includes(needle)));

describe('the conventions accord fixes', () => {
  it('risk:regression docs/design.md holds a Conventions accord fixes paragraph and a table with the rows the sweep found', () => {
    const intro = flat(paragraph('Conventions accord fixes'));
    expect(intro, 'docs/design.md has no **Conventions accord fixes.** paragraph').not.toBe('');
    const rows = tableRows();
    expect(rows.length, 'the table has no rows').toBeGreaterThan(8);
    for (const row of rows) {
      expect(row.length, row.join(' | ')).toBe(3);
      for (const cell of row) expect(cell, row.join(' | ')).not.toBe('');
    }
    const text = rows.map((r) => r.join(' | ')).join('\n');
    const rowOf = (first: string): string => rows.find((r) => r[0]!.includes(first))?.join(' | ') ?? '';
    const lacks = (row: string, parts: readonly string[]): string[] => parts.filter((p) => !row.includes(p));
    expect(lacks(rowOf('t/{id}'), ['`branch`', '`branch_types`', '`branch_slug_length`'])).toEqual([]);
    expect(lacks(rowOf('<id>: <title>'), ['`pr.command`'])).toEqual([]);
    expect(lacks(rowOf('pull request body'), ['`pr.template`', '`pr.command`'])).toEqual([]);
    expect(lacks(rowOf('commit subjects'), ['commits.subjects'])).toEqual([]);
    expect(lacks(rowOf('commit rule'), ['`commits.message`'])).toEqual([]);
    expect(lacks(rowOf('backlog/'), ['`branch`', '`chore`'])).toEqual([]);
    expect(lacks(rowOf('drop/'), ['`branch`', '`chore`', '{slug}'])).toEqual([]);
    expect(rowOf('conventions/')).toContain('Fixed:');
    expect(rowOf('conventions/')).toContain('no ticket id');
    expect(rowOf('slice/')).toContain('Fixed:');
    expect(rowOf('upgrade/')).toContain('Fixed:');
    expect(rowOf('refs/accord/')).toContain('Fixed:');
    expect(rowOf('- task <n> done <sha>')).toContain('Fixed:');
    expect(text, 'no row names the open: shape').not.toContain('open:');
  });

  it('risk:regression the table says how the side branches follow the branch template and how a reader tells them from a claim', () => {
    const rows = tableRows();
    for (const first of ['backlog/', 'drop/']) {
      const row = rows.find((r) => r[0]!.includes(first))?.join(' | ') ?? '';
      expect(row, first).toContain('tip commit');
      expect(row, first).toContain('branch_types');
    }
    const drop = rows.find((r) => r[0]!.includes('drop/'))?.join(' | ') ?? '';
    expect(drop).toContain('drop/<id>');
  });

  it('risk:regression every branch prefix the source quotes in code is a row of the table, and every prefix of the table is still quoted in the source (convention sweep)', () => {
    const inCode = [...prefixesInSource().keys()].sort();
    const listed = new Set<string>();
    for (const row of tableRows()) for (const m of row[0]!.matchAll(new RegExp('`(' + WORDS + ')/', 'g'))) listed.add(m[1]!);
    expect([...listed].sort(), 'prefixes the table lists, against prefixes the source quotes').toEqual(inCode);
    expect(inSource('refs/accord/'), 'refs/accord/ left the source').toBe(true);
    expect(inSource('- task ${n} done ${sha}'), 'the ledger task line left the source').toBe(true);
  });

  it('risk:regression the queue paragraph of section 7 names both shapes of a queued draft\'s branch', () => {
    const start = design.indexOf('`accord new ticket --queue --title <title> --note <line>`');
    expect(start, 'the queue paragraph is gone').toBeGreaterThanOrEqual(0);
    const end = design.indexOf('\n\n', start);
    const queue = flat(design.slice(start, end < 0 ? undefined : end));
    expect(queue).toContain('`backlog/<id in lower case>-<date>`');
    expect(queue).toContain('`branch:`');
    expect(queue).toContain('`chore`');
  });
});

// Phase 14 D-13 to D-18: the design record says how product rules are stored, and no longer says what it said before ids, the writer and the cap existed.
describe('the product storage record', () => {
  const storage = (): string => flat(paragraph('Product storage'));

  it('risk:regression the storage paragraph names both id forms, the lock on duplicates, the tombstone, the writer, the cap, the candidates file and the domain files (D-13 D-16 D-17)', () => {
    const text = storage();
    expect(text, 'docs/design.md has no **Product storage.** paragraph').not.toBe('');
    for (const part of [
      '`<ticket id>.r<n>`',
      '`<date>-<initials>.r<n>`',
      'one id space',
      '`lint.product-rule-duplicate`',
      'LOCKED',
      'no union merge',
      'edit/edit',
      '`## Retired`',
      '`- <id> retired by <origin>: <reason>`',
      '`accord rules write <file>`',
      '`--ticket`',
      '`accord glossary write`',
      ' — Code: <identifier>',
      ' — Not: <synonym>',
      '`accord/product/candidates.md`',
      'no agent receives',
      '`accord/product/rules/<domain>.md`',
      '`product.max_bytes`',
      'enforced by: <target>',
      '`lint:<rule id>`',
      '`path:<path>`',
      '`test:<path>`',
    ]) expect(text, part).toContain(part);
  });

  it('risk:regression the storage paragraph says an id-less line with no domain gets the id and the domain general, and that a domained line gets only its id (owner 2026-12-08)', () => {
    const text = storage();
    for (const part of ['the domain `general`', '`- <id> general: <the line as written>`', 'gets only its id', 'over 300 characters with the id and domain added']) expect(text, part).toContain(part);
    expect(text).not.toContain('no id alone would make a rule line');
  });

  it('risk:regression the stale lines of the design record are gone: epics are not folded into the rules file, the size cap exists, dropped is a status (D-13)', () => {
    expect(design).not.toMatch(/folded into .product\/business-rules\.md/);
    expect(design).not.toContain('There is no size cap yet');
    expect(design).toContain('`draft | open | closed | dropped`');
    expect(design).not.toContain('`draft | open | archived | dropped`');
    const status = flat(design.split('\n').find((line) => line.startsWith('Every ticket has YAML frontmatter')) ?? '');
    for (const part of ['`archived` is a value from before 0.35.0', 'still accepted and read as `closed`', 'nothing writes it', 'a ticket in `accord/archive/` keeps the status it ended with', 'archived is a location']) expect(status, part).toContain(part);
    expect(flat(paragraph('Product text'))).toContain('`product.max_bytes`');
    expect(flat(paragraph('Product text'))).toContain('`lint.product-cap`');
  });
});

// Phase 14 plan 13 (D-05, D-08, D-24): the design record states who proposes, whose yes binds, the after-review rule over the product files, the pull request block and the CODEOWNERS offer.
describe('the design record of product proposals', () => {
  it('risk:regression names the after-review rule, the Proposed: line, the pull request block and the CODEOWNERS offer (D-05, D-08)', () => {
    const text = flat(paragraph('Product proposals'));
    expect(text, 'the Product proposals paragraph').not.toBe('');
    for (const phrase of ['gate.product-after-review', 'LOCKED', '`Proposed: <kind> <action line>`', 'CODEOWNERS', 'no named confirmer', 'last slice', 'which accord cannot check']) {
      expect(text, phrase).toContain(phrase);
    }
  });
});

// Phase 14 plan 15 (D-10, D-11, D-12): the design record states how the measurement is run, what it counts, the thresholds and what each outcome builds, and that its report holds counts only.
describe('the design record of the product measurement', () => {
  it('risk:regression names the script, the four metrics, the baseline, the thresholds and their three outcomes and the counts-only report (D-10, D-11, D-12)', () => {
    const text = flat(paragraph('Product measurement'));
    expect(text, 'the Product measurement paragraph').not.toBe('');
    for (const phrase of [
      'product-measure.mjs <repository path>',
      'calls no model',
      '15 rules or 10 glossary terms',
      'the last five done tickets claimed before them',
      '(a)',
      '(b)',
      '(c)',
      '(d)',
      '`--confirmed`',
      '`--replay`',
      'PASS is at least 2 of 5',
      'growth of at most 20%',
      'path scoping and an `accord rules confirm` command are not built',
      'SWITCH is growth above 20% with no executor-side cite',
      'No verdict reads review rounds or total tokens',
      '`overview.md`',
      'docs/benchmark/<date>-product.md',
      'counts only',
      'a path segment of one of its remotes',
    ]) {
      expect(text, phrase).toContain(phrase);
    }
  });
});

// Phase 14 plan 18 (SM-01, SM-03, SM-05, SM-07): the design record names the map folder and the setting, and that the tool-generated map replaces the overview file.
describe('the design record of the system map', () => {
  it('risk:regression names both map folders, map.tool with its two accepted values, the forced add, the rebuilt-file lint, the committed files left out, the stale warning, no agent channel and the parity exception (SM-01 SM-03 SM-05 SM-06 SM-07)', () => {
    const text = flat(paragraph('System map (parity exception)'));
    expect(text, 'the System map paragraph').not.toBe('');
    for (const phrase of [
      '`accord/map/`',
      '`floorplan/`',
      '`map.tool`',
      'accepts `none` and `floorplan`',
      '`git add -f`',
      '`lint.map-generated`',
      'replaces `overview.md`, which is not built',
      'never read as accord text',
      'no agent receives it',
      'only the committed map files',
      'keeps the review',
      'reviewed like any other path',
      '`map-stale`',
      'never a lint or gate finding',
      'docs/benchmark/phase-14-map-tools.md',
      'documented for Claude Code only',
    ]) {
      expect(text, phrase).toContain(phrase);
    }
    expect(text).not.toContain('accepts only `none`');
  });
});
