// Phase 10 plan 12 (10-ac-2r, D-13): `accord anchor <id>` prints `Stage file: <name>` after its `Stage:` line, from core's fixed map, so a stage skill names no next stage itself.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, claimedUnder, commitAll, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { approve, building, CONFIG, done, LANE_BODY, LANE_S_BODY, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const repos: string[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) cleanup(r);
});

const CLAUDE = { CLAUDECODE: '1' };
const REVIEW_OFF_FILE = 'review-security.md, section "With the review stage off", then verify.md';
const PLAN_OFF = 'strictness:\n  stages:\n    M:\n      plan: "off"\n';
const REVIEW_OFF = 'strictness:\n  stages:\n    M:\n      review: "off"\n';
const NO_APPROACH = LANE_BODY.replace(/## Approach[\s\S]*$/, '');
const TASKS_DONE = '## Tasks\n- task 1 done abc1234\n- task 2 done abc1234\n';

/** A sandbox on branch t/T-1 holding `files` (committed under `message`, so `plan: T-1 ready` makes plan.md ready), with the config of the tests plus `extra`. */
function sandbox(files: Files, extra = '', message = 'fixture', pin?: string): string {
  const repo = makeEmptyRepo();
  repos.push(repo);
  writeFiles(repo, { 'accord/config.yml': CONFIG + extra, ...files });
  commitAll(repo, message);
  gitRun(repo, 'checkout', '-q', '-b', 't/T-1');
  if (pin !== undefined) claimedUnder(repo, pin);
  return repo;
}

const anchorOn = async (repo: string): Promise<string> => {
  const r = await run(['anchor'], repo, CLAUDE);
  expect(r.code).toBe(0);
  return r.out;
};
const lines = (out: string): string[] => out.split('\n');
const stageOf = (out: string): string | undefined => /^Stage: (\w+)/m.exec(out)?.[1];
const fileOf = (out: string): string | undefined => /^Stage file: (.+)$/m.exec(out)?.[1];
const withoutFileLine = (out: string): string => lines(out).filter((l) => !l.startsWith('Stage file: ')).join('\n');

/** The fixtures of lane M at each stage the anchor prints, each with the file the anchor must name. */
function stages(): Record<string, { files: Files; message?: string; extra?: string; stage: string; file: string }> {
  const approved: Files = { [P('T-1')]: laneTicket('T-1') };
  approve(approved, 'T-1');
  const built: Files = {};
  building(built, 'T-1');
  const reviewing: Files = {};
  building(reviewing, 'T-1');
  reviewing['accord/tickets/T-1/ledger.md'] = TASKS_DONE;
  const finished: Files = {};
  done(finished, 'T-1');
  return {
    intent: { files: { [P('T-1')]: laneTicket('T-1', { body: NO_APPROACH }) }, stage: 'intent', file: 'intent.md' },
    'intent with a draft approach': { files: { [P('T-1')]: laneTicket('T-1') }, stage: 'intent', file: 'approach.md' },
    'intent with a rejected alternative': {
      files: { [P('T-1')]: laneTicket('T-1', { body: NO_APPROACH + '## Approach\n- Rejected: a second writer — it doubles the code\n' }) },
      stage: 'intent',
      file: 'approach.md',
    },
    plan: { files: approved, stage: 'plan', file: 'plan.md' },
    build: { files: built, message: 'plan: T-1 ready', stage: 'build', file: 'build.md' },
    review: { files: reviewing, message: 'plan: T-1 ready', stage: 'review', file: 'review.md' },
    verify: { files: { ...reviewing, 'accord/tickets/T-1/review.md': 'verdict: converged\n' }, message: 'plan: T-1 ready', stage: 'verify', file: 'verify.md' },
    done: { files: finished, message: 'plan: T-1 ready', stage: 'done', file: 'verify.md' },
  };
}

describe('accord anchor names the stage file (10-ac-2r, D-13)', () => {
  it('risk:regression a lane M ticket at each stage gets the Stage file line right after its Stage line (10-ac-2r, D-13)', async () => {
    for (const [name, f] of Object.entries(stages())) {
      const out = await anchorOn(sandbox(f.files, f.extra, f.message));
      expect(stageOf(out), `${name}: the stage the anchor prints`).toBe(f.stage);
      const at = lines(out).findIndex((l) => l.startsWith('Stage: '));
      expect(lines(out)[at + 1], `${name}: the line after Stage:`).toBe('Stage file: ' + f.file);
      expect(out.split('Stage file: ').length - 1, name).toBe(1);
    }
  });

  it('risk:regression lanes L and P print what lane M prints (10-ac-2r, D-13)', async () => {
    for (const lane of ['L', 'P']) {
      const built: Files = {};
      building(built, 'T-1', { lane });
      const out = await anchorOn(sandbox(built, '', 'plan: T-1 ready'));
      expect(stageOf(out), lane).toBe('build');
      expect(fileOf(out), lane).toBe('build.md');
      const draft = await anchorOn(sandbox({ [P('T-1')]: laneTicket('T-1', { lane }) }));
      expect(fileOf(draft), `${lane} with a draft approach`).toBe('approach.md');
    }
  });

  it('risk:regression lane S names lane-s.md and lane R names lane-r.md, after the Stage line (10-ac-2r, D-13)', async () => {
    const s = await anchorOn(sandbox({ [P('T-1')]: laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }) }));
    expect(lines(s)[lines(s).findIndex((l) => l.startsWith('Stage: ')) + 1]).toBe('Stage file: lane-s.md');
    const r = await anchorOn(sandbox({ [P('T-1')]: laneTicket('T-1', { lane: 'R', body: '## Question\nWhich export format do teams use?\n\n## Timebox\n2 hours\n' }) }));
    expect(lines(r)[lines(r).findIndex((l) => l.startsWith('Stage: ')) + 1]).toBe('Stage file: lane-r.md');
  });

  it('risk:regression a ticket with the plan stage off names build.md and one with the review stage off names the review-off line (10-ac-2r, D-13)', async () => {
    const built: Files = {};
    building(built, 'T-1');
    const noPlan = await anchorOn(sandbox(built, PLAN_OFF));
    expect(stageOf(noPlan)).toBe('build');
    expect(fileOf(noPlan)).toBe('build.md');
    const reviewing: Files = {};
    building(reviewing, 'T-1');
    reviewing['accord/tickets/T-1/ledger.md'] = TASKS_DONE;
    const noReview = await anchorOn(sandbox(reviewing, REVIEW_OFF, 'plan: T-1 ready'));
    expect(stageOf(noReview), 'review off: the anchor goes from the last task to verify').toBe('verify');
    expect(fileOf(noReview)).toBe(REVIEW_OFF_FILE);
    // the review stage on, the same ticket is at review
    expect(fileOf(await anchorOn(sandbox(reviewing, '', 'plan: T-1 ready')))).toBe('review.md');
  });

  it('risk:regression with no ticket in progress the anchor prints no Stage file line (10-ac-2r edge)', async () => {
    const repo = sandbox({ [P('T-1')]: laneTicket('T-1') });
    gitRun(repo, 'checkout', '-q', '-b', 'feature/x');
    const r = await run(['anchor'], repo, CLAUDE);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('Stage file:');
  });

  // The expected texts are the anchor of b4477211 (0.23.1) for the same fixtures: core's status/anchor.ts, status/stage.ts and the anchor and hook commands are byte for byte what they were there.
  it('risk:regression every anchor prints the same text as at 0.23.1 once the Stage file line is removed (10-ac-2r, D-13)', async () => {
    const built: Files = {};
    building(built, 'T-1');
    const lane = (head: string[]): string[] => ['# Anchor: T-1 "Export"', '', ...head];
    const BUILD = [
      ...lane(['Stage: build 0/2, next: task 1 "Writer csv mode"', '']),
      '## Intent',
      'Owners can export their report as CSV.',
      'Expected size: 5 tasks',
      '',
      '## Vetoes',
      '- No new dependency.',
      '',
      '## Decisions',
      '- D-01 Use the existing writer — "reuse what we have"',
      '',
      '## Corrections',
      '(none)',
      '',
      '## Rulings',
      '(none)',
      '',
    ].join('\n');
    expect(withoutFileLine(await anchorOn(sandbox(built, '', 'plan: T-1 ready')))).toBe(BUILD);
    const S = [
      ...lane(['Lane: S', 'Stage: intent, next: write ## Understood and ## Done when, then pass accord gate ready (lane-s.md)', '']),
      '## Understood',
      'The export button writes a csv file.',
      '',
      '## Done when',
      'Pressing export saves report.csv.',
      '',
      '## Rulings',
      '(none)',
      '',
    ].join('\n');
    expect(withoutFileLine(await anchorOn(sandbox({ [P('T-1')]: laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }) })))).toBe(S);
    const R = [
      ...lane([
        'Lane: R',
        'Stage: intent, next: write ## Question, ask the owner to set ## Timebox and ## Token budget and quote the answer under ## Decisions, then pass accord gate ready (lane-r.md)',
        '',
      ]),
      '## Question',
      'Which export format do teams use?',
      '',
      '## Timebox',
      '2 hours',
      '',
      '## Token budget',
      '(none)',
      '',
      '## Rulings',
      '(none)',
      '',
    ].join('\n');
    expect(withoutFileLine(await anchorOn(sandbox({ [P('T-1')]: laneTicket('T-1', { lane: 'R', body: '## Question\nWhich export format do teams use?\n\n## Timebox\n2 hours\n' }) })))).toBe(R);
  });

  it('risk:regression a ticket claimed under 0.23.1 prints the same Stage file line as one claimed under the running version (10-ac-2r, 10-ac-11, D-13)', async () => {
    for (const [name, f] of Object.entries(stages())) {
      const now = await anchorOn(sandbox(f.files, f.extra, f.message));
      const old = await anchorOn(sandbox(f.files, f.extra, f.message, '0.23.1'));
      expect(fileOf(old), name).toBe(f.file);
      expect(old, `${name}: the anchor is the same text`).toBe(now);
    }
  });

  it('risk:regression the session-resume hook names the same file as the anchor for each fixture (10-ac-2r, D-13)', async () => {
    const all = { ...stages(), 'review off': { files: ((): Files => { const f: Files = {}; building(f, 'T-1'); f['accord/tickets/T-1/ledger.md'] = TASKS_DONE; return f; })(), message: 'plan: T-1 ready', extra: REVIEW_OFF, stage: 'verify', file: REVIEW_OFF_FILE } };
    for (const [name, f] of Object.entries(all)) {
      const repo = sandbox(f.files, f.extra, f.message);
      const out = (await run(['hook', 'session-resume'], repo, CLAUDE)).out;
      const root = gitRun(repo, 'rev-parse', '--show-toplevel').trim();
      expect(fileOf(out), `${name}: the anchor part of the hook`).toBe(f.file);
      const line = lines(out).find((l) => l.startsWith('stage file: '));
      expect(line, `${name}: the hook's own line`).toBeDefined();
      expect(line?.startsWith(`stage file: ${root}/.claude/skills/accord/${f.file}, next to the /accord skill's SKILL.md`), name).toBe(true);
    }
  });
});
