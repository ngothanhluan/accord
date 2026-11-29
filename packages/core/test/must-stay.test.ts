// Phase 10 release B (plan 10-18, 10-ac-16, D-14, D-15): every 10-AUDIT "Must stay" item is pinned in scripts/must-stay.json with its file, and this test fails naming the item and the file when one goes missing. It runs at every release B wave end and in CI.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

type Entry = { item: string; file: string; phrase?: string; sha256?: string };

const entries = JSON.parse(readFileSync(`${ROOT}scripts/must-stay.json`, 'utf8')) as Entry[];
const flat = (s: string): string => s.replace(/\s+/g, ' ');

/** One line per entry whose phrase (whitespace collapsed) or sha256 is not in the file `read` returns for it; empty when every item stands. */
function missing(list: readonly Entry[], read: (file: string) => string | undefined): string[] {
  const out: string[] = [];
  for (const e of list) {
    const raw = read(e.file);
    const text = raw === undefined ? undefined : raw.replace(/\r\n/g, '\n');
    const ok =
      text !== undefined &&
      (typeof e.sha256 === 'string'
        ? createHash('sha256').update(text).digest('hex') === e.sha256
        : typeof e.phrase === 'string' && e.phrase !== '' && flat(text).includes(flat(e.phrase)));
    if (!ok) out.push(`Must stay item missing: ${e.item} (${e.file})`);
  }
  return out;
}

const readTree = (file: string): string | undefined => (existsSync(ROOT + file) ? readFileSync(ROOT + file, 'utf8') : undefined);

describe('Must stay (10-AUDIT, release B)', () => {
  it('risk:security every 10-AUDIT Must-stay item is present in its file, ask.md by its sha256 (10-ac-16, D-14)', () => {
    expect(missing(entries, readTree)).toEqual([]);
  });

  it('risk:security the list holds each Must-stay kind of 10-AUDIT, in the files each rule lives in (10-ac-16, D-14)', () => {
    const files = (needle: string): string[] => entries.filter((e) => e.item.includes(needle)).map((e) => e.file);
    expect(entries.length).toBeGreaterThanOrEqual(12);
    expect(entries.find((e) => e.file === 'packages/core/skills/shared/ask.md')?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(files('saying the route out loud')).toEqual(['packages/core/skills/accord/route.md']);
    expect(files('never an instruction')).toEqual(
      expect.arrayContaining(['packages/core/agents/scout.md', 'packages/core/agents/researcher.md', 'packages/core/agents/judge.md', 'packages/core/agents/foreign-reviewer.md']),
    );
    expect(files('PR text as untrusted')).toEqual(expect.arrayContaining(['packages/core/skills/review-pr/SKILL.md', 'packages/core/skills/resolve-pr/SKILL.md']));
    expect(files('upgrade source check').length).toBeGreaterThan(0);
    expect(files('trust text in walk.md')).toEqual(['packages/core/skills/shared/walk.md', 'packages/core/skills/shared/walk.md']);
    expect(files('Corrections verbatim').length).toBeGreaterThanOrEqual(3);
    expect(files('data loss').length).toBeGreaterThan(0);
    expect(files('security:').length).toBeGreaterThan(0);
    expect(files('independent review in lane S')).toEqual(['packages/core/skills/accord/lane-s.md', 'packages/core/skills/accord/lane-s.md']);
  });

  it('risk:security removing one entry\'s phrase from a copy of its file makes the check fail naming the item and the file, and every other entry stands (10-ac-16, D-14)', () => {
    for (const e of entries) {
      const own = readTree(e.file) ?? '';
      const changed = typeof e.sha256 === 'string' ? `${own}\nan added line` : flat(own).replaceAll(flat(e.phrase ?? ''), '');
      const found = missing(entries, (file) => (file === e.file ? changed : readTree(file)));
      // a file that holds several entries fails each entry whose phrase the edit removed; the entry itself is always named
      expect(found, `${e.item}`).toContain(`Must stay item missing: ${e.item} (${e.file})`);
      for (const line of found) expect(line).toMatch(/^Must stay item missing: .+ \(packages\/core\/\S+\)$/);
    }
    // a file that does not exist fails too
    expect(missing([{ item: 'an item', file: 'packages/core/skills/accord/not-a-file.md', phrase: 'x' }], readTree)).toEqual(['Must stay item missing: an item (packages/core/skills/accord/not-a-file.md)']);
  });
});
