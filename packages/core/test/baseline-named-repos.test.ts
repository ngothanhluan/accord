// gate.repo-baseline-missing asks for a baseline of every repository the plan names, a slice's `repo:` included, for a ticket claimed at or after REPO_SLICE_BASELINE_FROM; before it only the repositories the task paths name are asked.
import { expect, it } from 'vitest';
import { gatePlan, loadSnapshot, REPO_SLICE_BASELINE_FROM } from '../src/index.js';
import type { GateResult } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, REPORT, sized } from '../../../test/helpers/lane.js';

const SHA = 'a'.repeat(40);
const REMOTE = 'https://github.com/acme/tools.git';
const REPOS = ['repos:', '  tools:', `    remote: ${REMOTE}`, '    tests: dotnet test', ''].join('\n');
const BEFORE = '0.36.1';

const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n === 1 ? 1 : 2}\nfiles: ${files}\nverify: export#writes-csv (@ac-1)\nafter: none\nDo step ${n}.\n`;
const slice = (n: number, tasks: string, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${tasks}\ncovers: @ac-${n === 1 ? 1 : 2}\n`;
const planOf = (tasks: string[], slices: string[], fm: string[] = []): string => ['---', 'baseline: abc1234', ...fm, '---', '', '# Plan', '', ...tasks, ...slices].join('\n');

const check = (text: string, pin: string, config = CONFIG + REPOS): GateResult => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': config,
      'accord/tickets/T-1.md': laneTicket('T-1', { body: sized(8) }),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'accord/tickets/T-1/plan.md': text,
    },
    'T-1',
  );
  const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return gatePlan({ ...snapshot, claimPins: { 'T-1': { pin } } }, 'T-1');
};
const missing = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.repo-baseline-missing');

/** A slice built in tools whose tasks name no path of tools: the slice's `repo:` is the only place the repository is named. */
const SLICE_ONLY = planOf([task(1, 'src/a.ts'), task(2, 'src/svc.ts')], [slice(1, '1', 'tools'), slice(2, '2')]);

it('risk:regression a slice naming tools with no task path in tools is asked for baseline_tools from the cut-off release', () => {
  const found = missing(check(SLICE_ONLY, REPO_SLICE_BASELINE_FROM));
  expect(found).toHaveLength(1);
  expect(found[0].reason).toContain('plan.md has no baseline_tools:');
  expect(found[0].reason).toContain('accord repos baseline tools --id T-1');
});

it('risk:regression the same plan claimed under the release before the cut-off is not asked, as it was not before', () => {
  expect(missing(check(SLICE_ONLY, BEFORE))).toEqual([]);
});

it('risk:regression a task path in tools is asked for under both pins, and a baseline that is written is not asked for again', () => {
  const byPath = planOf([task(1, 'tools:src/a.cs'), task(2, 'src/svc.ts')], [slice(1, '1', 'tools'), slice(2, '2')]);
  for (const pin of [REPO_SLICE_BASELINE_FROM, BEFORE]) expect(missing(check(byPath, pin))).toHaveLength(1);
  const held = planOf([task(1, 'src/a.ts'), task(2, 'src/svc.ts')], [slice(1, '1', 'tools'), slice(2, '2')], [`baseline_tools: ${SHA}`]);
  expect(missing(check(held, REPO_SLICE_BASELINE_FROM))).toEqual([]);
});

it('risk:regression a slice naming a repository the config does not declare is left to gate.repo-unknown and is not asked for a baseline', () => {
  const ghost = planOf([task(1, 'src/a.ts'), task(2, 'src/svc.ts')], [slice(1, '1', 'ghost'), slice(2, '2')]);
  const r = check(ghost, REPO_SLICE_BASELINE_FROM);
  expect(missing(r)).toEqual([]);
  expect(r.findings.some((f) => f.rule === 'gate.repo-unknown')).toBe(true);
});
