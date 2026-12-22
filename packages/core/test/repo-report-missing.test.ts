// `accord gate plan` tells a team early that a sibling repository's test ids will not be looked up: a slice built in a declared repository whose covered criteria carry `@test:<name>:<id>` tags, while `repos.<name>.report`
// is not set, gets one warning naming the repository and every such id. A warning never refuses, and a team that declares `report` gets none. Real loader, real gate, in-memory files.
import { describe, expect, it } from 'vitest';
import { gatePlan, loadSnapshot, OVERRIDABLE, REPOS_FROM, STAGE_OF } from '../src/index.js';
import type { GateResult } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { CONFIG, junit, laneTicket, REPORT, sized } from '../../../test/helpers/lane.js';

const SHA = 'a'.repeat(40);
const REMOTE = 'https://github.com/acme/tools.git';
const REPOS = ['repos:', '  tools:', `    remote: ${REMOTE}`, '    tests: dotnet test', ''].join('\n');
const REPOS_WITH_REPORT = ['repos:', '  tools:', `    remote: ${REMOTE}`, '    tests: dotnet test', '    report: build/junit.xml', ''].join('\n');

const task = (n: number, files: string): string => `## Task ${n}: Step ${n}\ncovers: @ac-${n}\nfiles: ${files}\nverify: export#writes-csv (@ac-1)\nafter: none\nDo step ${n}.\n`;
const slice = (n: number, tasks: string, repo?: string): string => `## Slice ${n}: Part ${n}\n${repo === undefined ? '' : `repo: ${repo}\n`}tasks: ${tasks}\ncovers: @ac-${n}\n`;
/** Slice 1 is built in tools and delivers @ac-1; slice 2 is built here and delivers @ac-2. */
const PLAN = ['---', 'baseline: abc1234', `baseline_tools: ${SHA}`, '---', '', '# Plan', '', task(1, 'tools:src/a.cs'), task(2, 'src/svc.ts'), slice(1, '1', 'tools'), slice(2, '2')].join('\n');

/** The ticket's body with the `@test:` tags of @ac-1 and @ac-2 replaced. */
const bodyOf = (ac1: string, ac2: string): string => sized(8).replace('@ac-1 @test:export#writes-csv', `@ac-1 ${ac1}`.trim()).replace('@ac-2 @test:export#escapes-commas', `@ac-2 ${ac2}`.trim());

const check = (body: string, repos: string = REPOS): GateResult => {
  const files: Record<string, string> = approved(
    {
      'accord/config.yml': CONFIG + repos,
      'accord/tickets/T-1.md': laneTicket('T-1', { body }),
      [REPORT]: junit({ 'export#writes-csv': 'passed', 'export#escapes-commas': 'passed' }),
      'accord/tickets/T-1/plan.md': PLAN,
    },
    'T-1',
  );
  const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  return gatePlan({ ...snapshot, claimPins: { 'T-1': { pin: REPOS_FROM } } }, 'T-1');
};
const missing = (r: GateResult) => r.findings.filter((f) => f.rule === 'gate.repo-report-missing');

describe('a slice built in a repository that declares no report', () => {
  it('risk:regression one warning names tools and both test ids of the slice, sorted', () => {
    const f = missing(check(bodyOf('@test:tools:b @test:tools:a', '@test:export#escapes-commas')));
    expect(f).toHaveLength(1);
    expect(f[0].level).toBe('warning');
    expect(f[0].reason).toContain('slice 1 is built in tools');
    expect(f[0].reason).toContain('@test:tools:a, @test:tools:b');
    expect(f[0].reason).toContain('repos.tools.report is not set');
  });

  it('risk:regression no test id on the slice, a report declared, or an id only on a criterion of this repository gives no finding', () => {
    expect(missing(check(bodyOf('@test:export#writes-csv', '@test:export#escapes-commas')))).toEqual([]);
    expect(missing(check(bodyOf('@test:tools:a', '@test:export#escapes-commas'), REPOS_WITH_REPORT))).toEqual([]);
    // @ac-2 is delivered by the slice built here: a tools-prefixed id on it is not the tools slice's
    expect(missing(check(bodyOf('@test:export#writes-csv', '@test:tools:a')))).toEqual([]);
  });

  it('risk:regression exactly one id gives exactly one warning naming it, and the plan gate passes on that warning as it does without it', () => {
    const with_ = check(bodyOf('@test:tools:only', '@test:export#escapes-commas'));
    const f = missing(with_);
    expect(f).toHaveLength(1);
    expect(f[0].reason).toContain('@test:tools:only');
    expect(f[0].reason.match(/@test:/g)).toHaveLength(1);
    const control = check(bodyOf('@test:tools:only', '@test:export#escapes-commas'), REPOS_WITH_REPORT);
    expect(with_.findings.filter((x) => x.level === 'error').map((x) => x.rule)).toEqual(control.findings.filter((x) => x.level === 'error').map((x) => x.rule));
    expect(with_.verdict).toBe(control.verdict);
  });

  it('risk:regression the rule belongs to the plan stage and is not a level a team sets', () => {
    expect(STAGE_OF['gate.repo-report-missing']).toBe('plan');
    expect(OVERRIDABLE).not.toContain('gate.repo-report-missing');
  });
});
