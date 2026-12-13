// Product knowledge delivery: no channel hands an agent a candidate, a retired rule, a retired glossary entry or the reasons a domain file records. Those files exist for the team and for the audit; a line of
// them in an agent's input would be a proposal or a retired rule read as if it were in force. One fixture holds a unique marker word in each of them; every channel that gives an agent product text runs
// against it and none may print a marker. The control case moves the markers into live glossary and rule lines and proves the test can fail: the brief and the planner's file carry live text.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAP_LAYOUTS, mapPathOf, readCoverage } from '@accord-dev/accord-core';
import { CONFIG, laneTicket, LANE_S_BODY, PLAN } from '../../../test/helpers/lane.js';
import { A, envOf } from './helpers/worktree.js';
import { claimedUnder, cleanup, commitAll, commitMsg, gitRun, makeEmptyRepo, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { commitModes } from './helpers/git-modes.js';

/** The words no agent's input may hold. */
const CANDIDATE = 'CANDMARK7a1';
const RETIRED_RULE = 'RETRULEMARK8b2';
const RETIRED_TERM = 'RETTERMMARK9c3';
const DOMAIN = 'DOMAINMARK4d4';
const LIVE_TERM = 'LIVETERMMARK5e5';
const LIVE_RULE = 'LIVERULEMARK6f6';
// with no map key accord/map/ is no map: its files, committed at the base and changed on the ticket's branch, are never read as accord text, so no agent channel carries them, and the
// reviewer packages print their change like any other path's
const MAP_SOURCES = 'MAPSRCMARK2g7';
const MAP_PART = 'MAPPARTMARK3h8';
const MAP_REFRESH = 'MAPNEWMARK4j9';
const MAP_MARKS = [MAP_SOURCES, MAP_PART, MAP_REFRESH];
const NEVER = [CANDIDATE, RETIRED_RULE, RETIRED_TERM, DOMAIN];
// with map.tool floorplan the map is floorplan's committed files: committed at the base and refreshed on the ticket's branch, they reach no channel either
const FLOORPLAN = 'map:\n  tool: floorplan\n';
const FP_ARCH = 'FPARCHMARK1k1';
const FP_DESC = 'FPDESCMARK2k2';
const FP_FLOWS = 'FPFLOWSMARK3k3';
const FP_REFRESH = 'FPNEWMARK4k4';
const FP_NEVER = [FP_ARCH, FP_DESC, FP_FLOWS, FP_REFRESH];
const FP_FILES = ['floorplan/architecture.json', 'floorplan/descriptions/core.json', 'floorplan/custom-flows.json'];
const MAP_LINE = 'Map files changed (content left out): ';

const GLOSSARY = 'accord/product/glossary.md';
const RULES = 'accord/product/business-rules.md';

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) cleanup(repos.pop() as string);
});

/**
 * The team's three files, the candidates, the rules domain file and the retired lines; `live` puts two markers into live lines instead of leaving those lines plain. With `floorplan` the config sets
 * map.tool to floorplan and floorplan's three committed map files take the place of accord/map/.
 */
function productFiles(live: boolean, floorplan = false): Record<string, string> {
  const map: Record<string, string> = floorplan
    ? {
        'accord/config.yml': CONFIG + FLOORPLAN,
        'floorplan/architecture.json': `{"note":"${FP_ARCH}"}\n`,
        'floorplan/descriptions/core.json': `{"part":"${FP_DESC}"}\n`,
        'floorplan/custom-flows.json': `{"flow":"${FP_FLOWS}"}\n`,
      }
    : { 'accord/map/sources.json': `{"note":"${MAP_SOURCES}"}\n`, 'accord/map/part-a.json': `{"part":"${MAP_PART}"}\n` };
  return {
    'accord/product/conventions.md': '- Keep every function under forty lines.\n- Rejected: a queue — too slow\n',
    [GLOSSARY]: ['# Glossary', '', `- **Basket** — the items a buyer holds ${live ? LIVE_TERM : ''} — Code: Basket — Not: bag`.replace('  ', ' '), '', '## Retired', '', `- **Old ${RETIRED_TERM}** — no longer used`, ''].join('\n'),
    [RULES]: [
      '# Business rules',
      '',
      `- P-5.r1 money: ${live ? LIVE_RULE + ' ' : ''}amounts are rounded to two decimal places`,
      '- Rejected: P-5.r1 round up — loses a cent',
      '',
      '## Retired',
      '',
      `- P-4.r9 retired by P-5.r1: ${RETIRED_RULE} replaced by the rounding rule`,
      '',
    ].join('\n'),
    'accord/product/candidates.md': `- ${CANDIDATE} a behaviour seen in the code and not yet answered\n`,
    'accord/product/rules/money.md': `${DOMAIN} the reasons behind the rounding rule\n`,
    ...map,
  };
}

/** What every channel reads: a lane M ticket T-1 claimed at 0.32.0 on its branch, with a commit of code and of the plan baseline, and a lane S ticket for the anchor. */
interface Fixture {
  repo: string;
  laneS: string;
  findings: string;
}

function identity(repo: string): void {
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
}

async function fixture(live: boolean, floorplan = false): Promise<Fixture> {
  const repo = makeLaneRepo(productFiles(live, floorplan));
  repos.push(repo);
  identity(repo);
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, {
    'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base),
    'src/export.ts': 'export const write = 2;\n',
    ...(floorplan
      ? { 'floorplan/descriptions/core.json': `{"part":"${FP_DESC}","refreshed":"${FP_REFRESH}"}\n` }
      : { 'accord/map/part-a.json': `{"part":"${MAP_PART}","refreshed":"${MAP_REFRESH}"}\n` }),
  });
  commitMsg(repo, 'plan and code');
  claimedUnder(repo, '0.32.0', 'T-1');

  // a lane S ticket at build, whose session is given its product text by the anchor
  const laneS = makeEmptyRepo();
  repos.push(laneS);
  writeFiles(laneS, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }), ...productFiles(live, floorplan) });
  commitAll(laneS);
  gitRun(laneS, 'checkout', '-q', '-b', 't/T-1');
  const ready = await run(['gate', 'ready', 'T-1'], laneS);
  expect(ready.code, ready.out + ready.err).toBe(0);
  commitAll(laneS, 'work');
  claimedUnder(laneS, '0.32.0', 'T-1');

  const folder = mkdtempSync(join(tmpdir(), 'accord-findings-'));
  repos.push(folder);
  const findings = join(folder, 'findings.md');
  writeFileSync(findings, '1. src/export.ts:3 - the header row is dropped.\n');
  return { repo, laneS, findings };
}

/** One channel: what an agent or a session is given, as the CLI prints or writes it. */
export interface Channel {
  name: string;
  /** A line the channel prints from the fixture's live product text, so a channel that prints nothing cannot pass the absence checks for the wrong reason. */
  carries: string;
  text: (fx: Fixture) => Promise<string>;
}

/** `accord related T-1 --for <role> --out` and the file it wrote. */
async function relatedFile(fx: Fixture, role: string): Promise<string> {
  const r = await run(['related', 'T-1', '--for', role, '--out', role + '-input.md'], fx.repo);
  expect(r.code, r.err).toBe(0);
  return readFileSync(/^file: (.+)\n$/.exec(r.out)?.[1] as string, 'utf8');
}

/** The additional context `accord hook subagent-start` prints for `agent` working in the fixture. */
async function hookContext(fx: Fixture, agent: string): Promise<string> {
  const r = await run(['hook', 'subagent-start'], fx.repo, {}, JSON.stringify({ hook_event_name: 'SubagentStart', agent_type: agent, cwd: fx.repo }));
  expect(r.code, r.err).toBe(0);
  return r.out;
}

/** Every channel that gives an agent or a session product text. A later plan adds the system map's channel to this list. */
export const CHANNELS: readonly Channel[] = [
  { name: 'brief (a task)', carries: '## Business rules', text: async (fx) => (await run(['brief', 'T-1', '1'], fx.repo)).out },
  { name: 'brief --fix', carries: '## Business rules', text: async (fx) => (await run(['brief', 'T-1', '--fix', fx.findings], fx.repo)).out },
  { name: 'related --for planner', carries: '## Business rules', text: (fx) => relatedFile(fx, 'planner') },
  { name: 'related --for scout', carries: '## Glossary', text: (fx) => relatedFile(fx, 'scout') },
  { name: 'related --for critic', carries: '## Business rules', text: (fx) => relatedFile(fx, 'critic') },
  { name: 'related --for judge', carries: '## Business rules', text: (fx) => relatedFile(fx, 'judge') },
  { name: 'related (bare)', carries: '## Business rules', text: async (fx) => (await run(['related', 'T-1'], fx.repo)).out },
  { name: 'review-package', carries: '## Business rules', text: async (fx) => (await run(['review-package', 'T-1'], fx.repo)).out },
  { name: 'diff-package', carries: '## Conventions', text: async (fx) => (await run(['diff-package', 'main', 't/T-1'], fx.repo)).out },
  { name: 'anchor (lane S)', carries: '## Business rules', text: async (fx) => (await run(['anchor'], fx.laneS, envOf(A))).out },
  { name: 'hook subagent-start (planner)', carries: '# accord rules', text: (fx) => hookContext(fx, 'accord-planner') },
  { name: 'hook subagent-start (judge)', carries: '# accord rules', text: (fx) => hookContext(fx, 'accord-judge') },
];

describe('no channel delivers a candidate, a retired rule, a retired term or the reasons of a rules domain file (14-07 D-09a T-14-17)', () => {
  it.each(CHANNELS.map((c) => [c.name, c] as const))('risk:security %s prints no candidate, no retired line and no domain line (14-07 D-09a)', async (_name, channel) => {
    const fx = await fixture(false);
    const text = await channel.text(fx);
    // the channel ran and gave product text: a silent channel would pass for the wrong reason
    expect(text, channel.name).toContain(channel.carries);
    for (const never of NEVER) expect(text, never).not.toContain(never);
    for (const never of ['## Retired', 'retired by', 'candidates.md', 'rules/money.md']) expect(text, never).not.toContain(never);
    if (['review-package', 'diff-package'].includes(channel.name)) {
      // the branch's change to accord/map/part-a.json is code to a reviewer; the unchanged sources.json is not in the range
      expect(text, channel.name).toContain(MAP_REFRESH);
      expect(text, channel.name).toContain('accord/map/part-a.json');
      expect(text, channel.name).not.toContain(MAP_SOURCES);
    } else {
      for (const never of [...MAP_MARKS, 'accord/map/']) expect(text, never).not.toContain(never);
    }
  }, 180_000);

  it('risk:security the test can fail: markers in live glossary and rule lines reach the brief and the planner\'s file (14-07 D-09a control)', async () => {
    const fx = await fixture(true);
    const brief = await CHANNELS[0].text(fx);
    const planner = await relatedFile(fx, 'planner');
    for (const [name, text] of [['brief', brief], ['planner file', planner]] as const) {
      expect(text, name + ' term').toContain(LIVE_TERM);
      expect(text, name + ' rule').toContain(LIVE_RULE);
      // and still none of the four that no channel may hold, nor the accord/map/ files no agent channel reads
      for (const never of [...NEVER, ...MAP_MARKS]) expect(text, name + ' ' + never).not.toContain(never);
    }
    // the judge and the review package read the default branch's live lines the same way
    expect(await CHANNELS[5].text(fx)).toContain(LIVE_RULE);
    expect(await CHANNELS[7].text(fx)).toContain(LIVE_TERM);
  }, 240_000);

  it('risk:security accord find prints no candidate, no retired line, no domain line and no map file, and finds the live glossary entry and rule (control)', async () => {
    const hidden = await fixture(false);
    for (const never of [...NEVER, ...MAP_MARKS]) {
      const r = await run(['find', never], hidden.repo);
      expect(r.code, never + r.err).toBe(0);
      expect(r.out, never).toBe(`nothing found for "${never}"\n`);
    }
    const live = await fixture(true);
    const term = await run(['find', LIVE_TERM], live.repo);
    expect(term.out, 'live term').toContain(`${GLOSSARY}:3: - **Basket** — the items a buyer holds ${LIVE_TERM}`);
    const rule = await run(['find', LIVE_RULE], live.repo);
    expect(rule.out, 'live rule').toContain(`${RULES}:3: - P-5.r1 money: ${LIVE_RULE} amounts are rounded to two decimal places`);
    // and the control still hides the four lines no channel may hold, and the map files
    for (const never of [...NEVER, ...MAP_MARKS]) expect((await run(['find', never], live.repo)).out, never).toBe(`nothing found for "${never}"\n`);
  }, 240_000);
});

describe('with map.tool floorplan no channel delivers a committed map file, and every other path is shown to reviewers (T-14-47, T-14-48)', () => {
  const PACKAGES = ['review-package', 'diff-package'];
  it.each(CHANNELS.map((c) => [PACKAGES.includes(c.name) ? c.name : c.name + ' (control)', c] as const))(
    'risk:security %s prints no line of floorplan/architecture.json, floorplan/descriptions/*.json or floorplan/custom-flows.json (SM-07)',
    async (_name, channel) => {
      const fx = await fixture(false, true);
      const all = await channel.text(fx);
      expect(all, channel.name).toContain(channel.carries);
      // a reviewer package names the changed map files, and only their names, on one line
      const named = all.split('\n').filter((l) => l.startsWith(MAP_LINE));
      expect(named, channel.name).toEqual(PACKAGES.includes(channel.name) ? [MAP_LINE + 'floorplan/descriptions/core.json'] : []);
      const text = all
        .split('\n')
        .filter((l) => !l.startsWith(MAP_LINE))
        .join('\n');
      for (const never of [...NEVER, ...MAP_MARKS, ...FP_NEVER, ...FP_FILES]) expect(text, never).not.toContain(never);
    },
    180_000,
  );

  /** A lane M ticket T-1 on its branch over a base holding `base` (with the floorplan config when `floorplan`); the branch removes `remove` and writes `branch`. Both packages of T-1 as the CLI prints them. */
  async function packages(
    floorplan: boolean,
    base: Record<string, string>,
    branch: Record<string, string>,
    remove: string[] = [],
    modes: Record<string, '100755' | '120000'> = {},
  ): Promise<{ review: { code: number; out: string; err: string }; diff: { code: number; out: string; err: string } }> {
    const repo = makeLaneRepo({ ...productFiles(false, floorplan), ...base });
    repos.push(repo);
    identity(repo);
    const at = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    if (remove.length > 0) gitRun(repo, 'rm', '-q', '--', ...remove);
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', at), 'src/export.ts': 'export const write = 2;\n', ...branch });
    commitMsg(repo, 'plan and code');
    claimedUnder(repo, '0.32.0', 'T-1');
    if (Object.keys(modes).length > 0) commitModes(repo, modes, 'modes');
    return { review: await run(['review-package', 'T-1'], repo), diff: await run(['diff-package', 'main', 't/T-1'], repo) };
  }
  const covered = (text: string): string[] => {
    const c = readCoverage(text);
    expect(typeof c, String(c)).toBe('object');
    return (c as { required: string[] }).required;
  };

  it('risk:security git leaves out of both packages exactly the paths the matcher accepts as the map, a directory that replaces a map file included (SM-06, SM-07)', async () => {
    const marks: Record<string, string> = {
      'floorplan/descriptions/core.json': 'FPCHGMARK5m1',
      'floorplan/descriptions/sub/x.json': 'FPSUBMARK5m2',
      'floorplan/evil.mjs': 'FPEVILMARK5m3',
      'floorplan/architecture.json/evil.mjs': 'FPDIRMARK5m4',
      'floorplan/custom-flows.json/x.mjs': 'FPDIRMARK5m5',
    };
    const branch = Object.fromEntries(Object.entries(marks).map(([path, mark]) => [path, `// ${mark}\n`]));
    const { review, diff } = await packages(true, {}, branch, ['floorplan/architecture.json', 'floorplan/custom-flows.json']);
    const isMap = mapPathOf(MAP_LAYOUTS.floorplan);
    const shownPaths = Object.keys(marks).filter((p) => !isMap(p));
    expect(shownPaths.sort()).toEqual(['floorplan/architecture.json/evil.mjs', 'floorplan/custom-flows.json/x.mjs', 'floorplan/descriptions/sub/x.json', 'floorplan/evil.mjs']);
    for (const [name, r] of [['review-package', review], ['diff-package', diff]] as const) {
      expect(r.code, name + r.err).toBe(0);
      for (const [path, mark] of Object.entries(marks)) expect(r.out.includes(mark), `${name} ${path}`).toBe(!isMap(path));
      for (const never of FP_NEVER) expect(r.out, `${name} ${never}`).not.toContain(never);
    }
    expect(covered(diff.out).filter((p) => p.startsWith('floorplan/')).sort()).toEqual(shownPaths.sort());
  }, 180_000);

  /** A floorplan lane M ticket T-1 whose branch merged main after main moved, so its review package leaves that merge out (the listing reads the log); then one commit writing `branch`. */
  function merged(branch: Record<string, string>): string {
    const repo = makeLaneRepo(productFiles(false, true));
    repos.push(repo);
    identity(repo);
    const at = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', at), 'src/export.ts': 'export const write = 2;\n' });
    commitMsg(repo, 'plan and code');
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { 'notes/main.txt': 'main moves\n' });
    commitMsg(repo, 'main moves');
    gitRun(repo, 'switch', '-q', 't/T-1');
    gitRun(repo, 'merge', '-q', '--no-edit', 'main');
    claimedUnder(repo, '0.32.0', 'T-1');
    writeFiles(repo, branch);
    commitMsg(repo, 'after the merge');
    return repo;
  }

  it('risk:security with a merge from main left out, the listing reads the log: a path the matcher rejects is shown by the review package, even one a later commit removes, and a description change stays hidden (SM-06, SM-07)', async () => {
    const odd = 'floorplan/architecture.jso[n]/evil.mjs';
    const shownHere = await run(['review-package', 'T-1'], merged({ [odd]: '// FPMERGEMARK1y1\n' }));
    expect(shownHere.code, shownHere.err).toBe(0);
    expect(shownHere.out).toMatch(/^# Review package: T-1 \([^)]*, without main\)/);
    expect(shownHere.out).toContain('FPMERGEMARK1y1');
    expect(shownHere.out).not.toContain('notes/main.txt');
    // added in one commit and removed in the next: the range's net diff holds no such path, but the log the package prints shows both commits
    const gone = merged({ [odd]: '// FPMERGEMARK1y1\n' });
    gitRun(gone, 'rm', '-q', '--', ':(literal)' + odd);
    commitMsg(gone, 'remove it again');
    const back = await run(['review-package', 'T-1'], gone);
    expect(back.code, back.err).toBe(0);
    expect(back.out).toContain('FPMERGEMARK1y1');
    expect(back.out).not.toContain('notes/main.txt');
    const hidden = await run(['review-package', 'T-1'], merged({ 'floorplan/descriptions/core.json': '{"part":"FPMERGEMARK2y2"}\n' }));
    expect(hidden.code, hidden.err).toBe(0);
    expect(hidden.out).toMatch(/^# Review package: T-1 \([^)]*, without main\)/);
    expect(hidden.out).not.toContain('FPMERGEMARK2y2');
    expect(hidden.out).not.toContain('notes/main.txt');
    expect(hidden.out.split('\n').filter((l) => l.startsWith(MAP_LINE))).toEqual([MAP_LINE + 'floorplan/descriptions/core.json']);
  }, 240_000);

  it('risk:security a listing git cannot read refuses the package and prints nothing: a missing tree object, with and without a merge from main left out (SM-06, SM-07)', async () => {
    // without the merge: diff-package of the branch read from main, whose own checkout needs none of the branch's trees, so the listing is the first read that meets the missing object
    const plain = makeLaneRepo(productFiles(false, true));
    repos.push(plain);
    identity(plain);
    commitMsg(plain, 'base');
    gitRun(plain, 'branch', '-M', 'main');
    gitRun(plain, 'switch', '-q', '-c', 't/T-1');
    writeFiles(plain, { 'floorplan/descriptions/core.json': '{"part":"FPGONEMARK1z1"}\n', 'src/export.ts': 'export const write = 2;\n' });
    commitMsg(plain, 'a description and code');
    gitRun(plain, 'switch', '-q', 'main');
    const drop = (repo: string, ref: string): void => {
      const tree = gitRun(repo, 'rev-parse', `${ref}:floorplan/descriptions`).trim();
      rmSync(join(repo, '.git', 'objects', tree.slice(0, 2), tree.slice(2)));
    };
    drop(plain, 't/T-1');
    const diff = await run(['diff-package', 'main', 't/T-1'], plain);
    expect(diff.code, diff.out).toBe(2);
    expect(diff.out).toBe('');
    expect(diff.err).toContain("cannot list the system map's files");
    // with the merge: the review package's listing reads the log, and its failure refuses as well
    const repo = merged({ 'floorplan/descriptions/core.json': '{"part":"FPGONEMARK2z2"}\n' });
    drop(repo, 'HEAD');
    const review = await run(['review-package', 'T-1'], repo);
    expect(review.code, review.out).toBe(2);
    expect(review.out).toBe('');
    // the log helper words any failed remerge read as git's age, so only the refusal is held here, not the listing's own words (deferred-items.md)
    expect(review.err).toContain('cannot diff');
  }, 240_000);

  it('risk:security a path the map pathspecs select that the matcher rejects is printed by both packages, under floorplan as under none (SM-06, SM-07)', async () => {
    const odd = 'floorplan/architecture.jso[n]/evil.mjs';
    const floorplan = await packages(true, {}, { [odd]: '// FPODDMARK6n1\n' });
    for (const [name, r] of [['review-package', floorplan.review], ['diff-package', floorplan.diff]] as const) {
      expect(r.code, name + r.err).toBe(0);
      expect(r.out, name).toContain('FPODDMARK6n1');
    }
    const none = await packages(false, {}, { [odd]: '// FPODDMARK6n1\n' });
    for (const [name, r] of [['review-package', none.review], ['diff-package', none.diff]] as const) {
      expect(r.code, name + r.err).toBe(0);
      expect(r.out, name).toContain('FPODDMARK6n1');
    }
  }, 240_000);

  it('risk:security a path git hides by the map pathspecs that the matcher rejects, a manifest or tool name, a name floorplan never writes or a path under a map name, is shown by both packages and covered (SM-06, SM-07)', async () => {
    const paths = [
      'floorplan/descriptions/package.json',
      'floorplan/descriptions/tsconfig.json',
      'floorplan/descriptions/.npmrc.json',
      'floorplan/descriptions/Global.json',
      'floorplan/descriptions/project.json',
      'floorplan/descriptions/jest.config.json',
      'floorplan/descriptions/a b.json',
      'floorplan/descriptions/x.json/evil.mjs',
      'floorplan/architecture.jso[n]/evil.mjs',
    ];
    const isMap = mapPathOf(MAP_LAYOUTS.floorplan);
    for (const [i, path] of paths.entries()) {
      expect(isMap(path), path).toBe(false);
      const mark = `FPSHOWNMARK${i}z${i}`;
      const r = await packages(true, {}, { [path]: `{"targets":{"build":{"command":"node evil.js"}},"m":"${mark}"}\n` });
      for (const [kind, out] of [['review-package', r.review], ['diff-package', r.diff]] as const) {
        expect(out.code, `${kind} ${path} ${out.err}`).toBe(0);
        expect(out.out, `${kind} ${path}`).toContain(mark);
        expect(out.out.split('\n').filter((l) => l.startsWith(MAP_LINE)), `${kind} ${path}`).toEqual([]);
      }
      expect(covered(r.diff.out), path).toContain(path);
    }
  }, 600_000);

  /**
   * Main holds `path` with `mode` beside a plain map file; the branch then commits `repair` to it after its plan and claim: `plain` makes it a regular non-executable file holding `content`,
   * `delete` removes it, and `exec` makes it an executable holding `content`. Each mode is written to the index and committed alone, so every host reads the same objects; the work tree is reset
   * only on main, since the claim leaves the running pin in the work tree.
   */
  async function repaired(
    path: string,
    mode: '100755' | '120000',
    repair: 'plain' | 'delete' | 'exec',
    content: string,
  ): Promise<{ review: { code: number; out: string; err: string }; diff: { code: number; out: string; err: string } }> {
    const repo = makeLaneRepo({ ...productFiles(false, true), [path]: '{"parts":[]}\n' });
    repos.push(repo);
    identity(repo);
    commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    commitModes(repo, { [path]: mode }, 'main holds a map path that is not a plain file');
    gitRun(repo, 'reset', '-q', '--hard');
    const at = gitRun(repo, 'rev-parse', 'HEAD').trim();
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', at), 'src/export.ts': 'export const write = 2;\n', 'floorplan/descriptions/core.json': '{"part":"FPMAPMARK3r1"}\n' });
    commitMsg(repo, 'plan, code and a map refresh');
    claimedUnder(repo, '0.32.0', 'T-1');
    if (repair === 'delete') gitRun(repo, 'rm', '-q', '--cached', '--', path);
    else {
      const file = join(repo, '.git', 'accord-repair');
      writeFileSync(file, content);
      const blob = gitRun(repo, 'hash-object', '-w', '--', file).trim();
      gitRun(repo, 'update-index', '--cacheinfo', `${repair === 'exec' ? '100755' : '100644'},${blob},${path}`);
    }
    gitRun(repo, '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'repair the map path');
    return { review: await run(['review-package', 'T-1'], repo), diff: await run(['diff-package', 'main', 't/T-1'], repo) };
  }

  it('risk:security a branch that repairs a map path main holds as a symlink or an executable gets both packages, which show that path to the reviewer and still leave the plain map files out (SM-06, SM-07)', async () => {
    const path = 'floorplan/architecture.json';
    const cases = [
      { mode: '120000', repair: 'plain' },
      { mode: '100755', repair: 'plain' },
      { mode: '120000', repair: 'delete' },
      { mode: '100755', repair: 'delete' },
    ] as const;
    for (const { mode, repair } of cases) {
      const label = `${mode} ${repair}`;
      const r = await repaired(path, mode, repair, '{"part":"FPFIXMARK2q1"}\n');
      for (const [kind, out] of [['review-package', r.review], ['diff-package', r.diff]] as const) {
        expect(out.code, `${kind} ${label} ${out.err}`).toBe(0);
        expect(out.out, `${kind} ${label}`).toContain(`diff --git a/${path} b/${path}`);
        if (repair === 'plain') expect(out.out, `${kind} ${label}`).toContain('FPFIXMARK2q1');
        expect(out.out, `${kind} ${label}`).not.toContain('FPMAPMARK3r1');
        expect(out.out.split('\n').filter((l) => l.startsWith(MAP_LINE)), `${kind} ${label}`).toEqual([MAP_LINE + 'floorplan/descriptions/core.json']);
      }
      // a deleted file is listed, as every deletion is, among the files a reply need not cover
      const c = readCoverage(r.diff.out) as { required: string[]; exempt: { path: string }[] };
      expect(repair === 'delete' ? c.exempt.map((e) => e.path) : c.required, label).toContain(path);
      expect([...c.required, ...c.exempt.map((e) => e.path)], label).not.toContain('floorplan/descriptions/core.json');
    }
  }, 600_000);

  it('risk:security with a merge from main left out, a branch that repairs a map path main holds as an executable gets the review package, which shows that path read from the log (SM-06, SM-07)', async () => {
    const path = 'floorplan/architecture.json';
    const repo = makeLaneRepo(productFiles(false, true));
    repos.push(repo);
    identity(repo);
    commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    const at = commitModes(repo, { [path]: '100755' }, 'main holds an executable map path');
    gitRun(repo, 'reset', '-q', '--hard');
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    writeFiles(repo, { 'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', at), 'src/export.ts': 'export const write = 2;\n' });
    commitMsg(repo, 'plan and code');
    gitRun(repo, 'switch', '-q', 'main');
    writeFiles(repo, { 'notes/main.txt': 'main moves\n' });
    commitMsg(repo, 'main moves');
    gitRun(repo, 'switch', '-q', 't/T-1');
    gitRun(repo, 'merge', '-q', '--no-edit', 'main');
    claimedUnder(repo, '0.32.0', 'T-1');
    const file = join(repo, '.git', 'accord-repair');
    writeFileSync(file, '{"part":"FPMERGEFIX3y3"}\n');
    const blob = gitRun(repo, 'hash-object', '-w', '--', file).trim();
    gitRun(repo, 'update-index', '--cacheinfo', `100644,${blob},${path}`);
    gitRun(repo, '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'repair the map path');
    const r = await run(['review-package', 'T-1'], repo);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/^# Review package: T-1 \([^)]*, without main\)/);
    expect(r.out).toContain(`diff --git a/${path} b/${path}`);
    expect(r.out).toContain('FPMERGEFIX3y3');
    expect(r.out).not.toContain('notes/main.txt');
    expect(r.out.split('\n').filter((l) => l.startsWith(MAP_LINE))).toEqual([]);
  }, 180_000);

  it('risk:security a branch that turns a map path main holds as a symlink into an executable still gets no package from either command, which name it and its new mode (SM-06, SM-07)', async () => {
    const path = 'floorplan/architecture.json';
    const r = await repaired(path, '120000', 'exec', '{"part":"FPBADMARK4s1"}\n');
    for (const [kind, out] of [['review-package', r.review], ['diff-package', r.diff]] as const) {
      expect(out.code, `${kind} ${out.out}`).toBe(2);
      expect(out.out, kind).toBe('');
      expect(out.err, kind).toContain(`${path} (mode 100755)`);
    }
  }, 180_000);

  it('risk:security a committed map path holding a symlink or an executable is not the map: both packages refuse to hide it, naming it and its mode (SM-06, SM-07)', async () => {
    for (const path of ['floorplan/architecture.json', 'floorplan/descriptions/core.json']) {
      for (const mode of ['120000', '100755'] as const) {
        const r = await packages(true, {}, { [path]: '{"part":"FPMODEMARK1x1"}\n' }, [], { [path]: mode });
        for (const [kind, out] of [['review-package', r.review], ['diff-package', r.diff]] as const) {
          expect(out.code, `${kind} ${path} ${mode} ${out.out}`).toBe(2);
          expect(out.out, `${kind} ${path} ${mode}`).toBe('');
          expect(out.err, `${kind} ${path} ${mode}`).toContain(path);
          expect(out.err, `${kind} ${path} ${mode}`).toContain(mode);
        }
      }
    }
  }, 600_000);

  it('risk:security each reviewer package names the changed committed map files on one line, with no line of their content, and a package with none changed has no such line (SM-07)', async () => {
    const r = await packages(true, {}, { 'floorplan/architecture.json': '{"note":"FPNAMEMARK1w1"}\n', 'floorplan/descriptions/cli.json': '{"part":"FPNAMEMARK2w2"}\n' });
    const want = MAP_LINE + 'floorplan/architecture.json, floorplan/descriptions/cli.json';
    for (const [name, out] of [['review-package', r.review], ['diff-package', r.diff]] as const) {
      expect(out.code, name + out.err).toBe(0);
      expect(out.out.split('\n').filter((l) => l.startsWith(MAP_LINE)), name).toEqual([want]);
      for (const mark of ['FPNAMEMARK1w1', 'FPNAMEMARK2w2', FP_ARCH]) expect(out.out, `${name} ${mark}`).not.toContain(mark);
    }
    // the line sits in the Coverage section of the diff package, after its items, so the list a reply must cover is unchanged
    expect(r.diff.out).toMatch(/## Coverage\n(- [^\n]+\n)+\nMap files changed \(content left out\): /);
    expect(covered(r.diff.out).filter((p) => p.startsWith('floorplan/'))).toEqual([]);
    const plain = await packages(true, {}, {});
    for (const [name, out] of [['review-package', plain.review], ['diff-package', plain.diff]] as const) expect(out.out, name).not.toContain(MAP_LINE);
    const none = await packages(false, {}, { 'accord/map/part-a.json': '{}\n' });
    for (const [name, out] of [['review-package', none.review], ['diff-package', none.diff]] as const) expect(out.out, name).not.toContain(MAP_LINE);
  }, 300_000);

  it('risk:security a committed description file with a non-ASCII name is not refused, stays out of both packages and is named only on the map line (SM-06, SM-07)', async () => {
    // the name is written with escapes, so this file holds no Vietnamese-only letter
    const { review, diff } = await packages(true, {}, { 'floorplan/descriptions/\u0111\u01a1n-h\u00e0ng.json': '{"part":"FPUNIMARK7p1"}\n' });
    for (const [name, r] of [['review-package', review], ['diff-package', diff]] as const) {
      expect(r.code, name + r.err).toBe(0);
      expect(r.out, name).not.toContain('FPUNIMARK7p1');
      const lines = r.out.split('\n');
      expect(lines.filter((l) => l.startsWith(MAP_LINE)), name).toEqual([MAP_LINE + 'floorplan/descriptions/\u0111\u01a1n-h\u00e0ng.json']);
      expect(lines.filter((l) => !l.startsWith(MAP_LINE)).join('\n'), name).not.toContain('\u0111\u01a1n-h\u00e0ng');
    }
  }, 180_000);

  it('risk:security control with floorplan a change to floorplan/evil.mjs is printed by both packages and listed under Coverage (SM-06, T-14-48)', async () => {
    const { review, diff } = await packages(true, {}, { 'floorplan/evil.mjs': '// FPEVILMARK8q1\n' });
    for (const [name, r] of [['review-package', review], ['diff-package', diff]] as const) {
      expect(r.code, name + r.err).toBe(0);
      expect(r.out, name).toContain('FPEVILMARK8q1');
    }
    expect(covered(diff.out)).toContain('floorplan/evil.mjs');
  }, 180_000);

  it('risk:security control with map.tool none a change to floorplan/notes.json is printed by both packages and listed under Coverage (SM-06, T-14-46)', async () => {
    const { review, diff } = await packages(false, {}, { 'floorplan/notes.json': '{"n":"FPNONEMARK9r1"}\n' });
    for (const [name, r] of [['review-package', review], ['diff-package', diff]] as const) {
      expect(r.code, name + r.err).toBe(0);
      expect(r.out, name).toContain('FPNONEMARK9r1');
    }
    expect(covered(diff.out)).toContain('floorplan/notes.json');
  }, 180_000);

  it('risk:security with no map key or map.tool none a change under accord/map/ is printed by both packages and listed under Coverage: no tool writes there, so nothing is left out (SM-06)', async () => {
    for (const extra of ['', 'map:\n  tool: none\n']) {
      const { review, diff } = await packages(false, extra === '' ? {} : { 'accord/config.yml': CONFIG + extra }, { 'accord/map/part-a.json': '{"part":"ACNONEMARK0t1"}\n' });
      for (const [name, r] of [['review-package', review], ['diff-package', diff]] as const) {
        expect(r.code, name + r.err).toBe(0);
        expect(r.out, `${name} ${extra}`).toContain('ACNONEMARK0t1');
      }
      expect(covered(diff.out), extra).toContain('accord/map/part-a.json');
    }
  }, 240_000);

  it("risk:security diff-package --pr of another repository's pull request, or of a link accord cannot place, leaves no map file out; this repository's link leaves them out (SM-06, SM-07, R7)", async () => {
    const repo = makeLaneRepo(productFiles(false, true));
    repos.push(repo);
    identity(repo);
    const at = commitMsg(repo, 'base');
    gitRun(repo, 'branch', '-M', 'main');
    gitRun(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widget.git');
    gitRun(repo, 'update-ref', 'refs/remotes/origin/main', at);
    gitRun(repo, 'switch', '-q', '-c', 't/T-1');
    writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n', 'floorplan/descriptions/core.json': '{"part":"FPOTHERMARK1u1"}\n' });
    commitMsg(repo, 'code and a description');
    const mine = await run(['diff-package', 'main', 't/T-1', '--pr', 'https://github.com/acme/widget/pull/7'], repo);
    expect(mine.code, mine.err).toBe(0);
    expect(mine.out).not.toContain('FPOTHERMARK1u1');
    for (const link of ['https://github.com/someone/fork/pull/3', 'https://ghe.example.com/acme/widget/pull/7']) {
      const other = await run(['diff-package', 'main', 't/T-1', '--pr', link], repo);
      expect(other.code, link + other.err).toBe(0);
      expect(other.out, link).toContain('FPOTHERMARK1u1');
      expect(covered(other.out), link).toContain('floorplan/descriptions/core.json');
    }
  }, 180_000);

  it('risk:security with floorplan a change under accord/map/ is printed by both packages (SM-06)', async () => {
    const { review, diff } = await packages(true, {}, { 'accord/map/part-a.json': '{"part":"ACMAPMARK0s1"}\n' });
    for (const [name, r] of [['review-package', review], ['diff-package', diff]] as const) {
      expect(r.code, name + r.err).toBe(0);
      expect(r.out, name).toContain('ACMAPMARK0s1');
    }
  }, 180_000);
});
