// lint.slice-start-conflict: a slice with two different recorded starts reads as one with none, so lint names the lines. These are its edges: what is no conflict, where the lines are read from, what is not a line, and who is not warned.
// The last case holds the text of the finding and the snapshot field as the goldens of a fixture folder.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { lintSnapshot, loadSnapshot } from '../src/index.js';
import type { Finding } from '../src/model/finding.js';
import type { RepoSnapshot } from '../src/model/snapshot.js';
import { CONFIG, building, done } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';
import { readFixture, stableJson, variants } from './helpers/fixture.js';

const RULE = 'lint.slice-start-conflict';
const LEDGER = 'accord/tickets/T-1/ledger.md';
const CLAIM = 'accord/tickets/T-1/slices/claim.md';
const THIRD = 'accord/tickets/T-1/slices/3.md';
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const record = (...lines: string[]): string => ['## Slices', ...lines, ''].join('\n');
const TWO_STARTS: Files = { [CLAIM]: record(`- slice 2 start ${A}`), [THIRD]: record(`- slice 2 start ${B}`) };

function load(records: Files, make: typeof building = building, config = CONFIG): RepoSnapshot {
  const files: Files = { 'accord/config.yml': config };
  make(files, 'T-1');
  Object.assign(files, records);
  return loadSnapshot({ files, tree: Object.keys(files) });
}
const found = (s: RepoSnapshot): Finding[] => lintSnapshot(s).findings.filter((f) => f.rule === RULE);
const conflicts = (s: RepoSnapshot) => s.work?.['T-1']?.ledger?.slices?.startConflicts;

it('risk:regression the same sha in two files, and different shas for different slices or for the same number in two repositories, give no finding and no `startConflicts` field', () => {
  const s = load({
    [CLAIM]: record(`- slice 1 start ${A}`, `- slice 2 start ${B} tools`, `- slice 3 start ${B}`),
    [THIRD]: record(`- slice 1 start ${A}`, `- slice 2 start ${A} web`, `- slice 2 start ${A}`),
  });
  expect(Object.keys(s.work?.['T-1']?.ledger?.slices?.starts ?? {}).sort()).toEqual(['1', '2', '2 tools', '2 web', '3']);
  expect(found(s)).toEqual([]);
  expect(s.work?.['T-1']?.ledger?.slices).not.toHaveProperty('startConflicts');
});

it('risk:regression a ledger.md with two different starts and no record file, and a ledger.md against a record file, are each named with the right file and line', () => {
  const alone = found(load({ [LEDGER]: record(`- slice 1 start ${A}`, `- slice 1 start ${B}`) }));
  expect(alone).toHaveLength(1);
  expect(alone[0]).toMatchObject({ level: 'warning', file: LEDGER, line: 2 });
  expect(alone[0].reason).toContain(`${LEDGER}:2 (- slice 1 start ${A}), ${LEDGER}:3 (- slice 1 start ${B})`);

  const ledger = ['## Rulings', '- task 1 done abc1234', '', record(`- slice 1 start ${A}`)].join('\n');
  const against = found(load({ [LEDGER]: ledger, [CLAIM]: record(`- slice 1 start ${B}`) }));
  expect(against).toHaveLength(1);
  expect(against[0]).toMatchObject({ file: LEDGER, line: 5 });
  expect(against[0].reason).toContain(`${LEDGER}:5 (- slice 1 start ${A}), ${CLAIM}:2 (- slice 1 start ${B})`);
});

it('risk:parsing a start line inside a fence or an HTML comment is not counted', () => {
  const hidden = ['```', `- slice 2 start ${B}`, '```', '<!--', `- slice 2 start ${B}`, '-->'];
  const s = load({ [CLAIM]: record(`- slice 2 start ${A}`, ...hidden) });
  expect(found(s)).toEqual([]);
  expect(conflicts(s)).toBeUndefined();
  // beside a real conflict the hidden lines are still not named, and the lines keep their numbers in the file
  const real = found(load({ [CLAIM]: record(...hidden, `- slice 2 start ${A}`), [THIRD]: record(`- slice 2 start ${B}`, ...hidden) }));
  expect(real).toHaveLength(1);
  expect(real[0].reason).toContain(`${THIRD}:2 (- slice 2 start ${B}), ${CLAIM}:8 (- slice 2 start ${A});`);
});

it('risk:regression the same two files under a done ticket give no finding, and under the same ticket before it is done they give one', () => {
  expect(found(load(TWO_STARTS))).toHaveLength(1);
  const finished = load(TWO_STARTS, done);
  expect(conflicts(finished)).toHaveLength(1); // the loader reads them; only the warning is left out
  expect(found(finished)).toEqual([]);
});

it('risk:regression `strictness.levels` with `lint.slice-start-conflict: off` silences it', () => {
  const off = `${CONFIG}strictness:\n  levels:\n    ${RULE}: off\n`;
  const s = load(TWO_STARTS, building, off);
  expect(conflicts(s)).toHaveLength(1);
  expect(found(s)).toEqual([]);
});

it('risk:regression the fixture folder lints to its one warning, naming both record files, and equals its two goldens in all five readings', () => {
  const v = variants(readFixture('slice-start-conflict'));
  // read as plain files, so `vitest -u` cannot rewrite what this case compares
  const golden = (kind: string): string => readFileSync(new URL(`./__golden__/slice-start-conflict.${kind}.json`, import.meta.url), 'utf8');
  const result = lintSnapshot(loadSnapshot(v.lf));

  expect(result.findings).toHaveLength(1);
  expect(result.findings[0]).toMatchObject({ rule: RULE, level: 'warning' });
  expect(result.findings[0].reason).toContain('accord/tickets/ST-9/slices/2.md:2 (');
  expect(result.findings[0].reason).toContain('accord/tickets/ST-9/slices/claim.md:2 (');
  expect(stableJson(result)).toBe(golden('lint'));
  expect(stableJson(loadSnapshot(v.lf))).toBe(golden('snapshot'));
  for (const reading of [v.crlf, v.bomCrlf, v.mixed, v.backslash]) expect(stableJson(lintSnapshot(loadSnapshot(reading)))).toBe(stableJson(result));
});
