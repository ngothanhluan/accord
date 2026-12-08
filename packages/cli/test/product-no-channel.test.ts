// Product knowledge delivery: no channel hands an agent a candidate, a retired rule, a retired glossary entry or the reasons a domain file records. Those files exist for the team and for the audit; a line of
// them in an agent's input would be a proposal or a retired rule read as if it were in force. One fixture holds a unique marker word in each of them; every channel that gives an agent product text runs
// against it and none may print a marker. The control case moves the markers into live glossary and rule lines and proves the test can fail: the brief and the planner's file carry live text.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CONFIG, laneTicket, LANE_S_BODY, PLAN } from '../../../test/helpers/lane.js';
import { A, envOf } from './helpers/worktree.js';
import { claimedUnder, cleanup, commitAll, commitMsg, gitRun, makeEmptyRepo, makeLaneRepo, run, writeFiles } from './helpers/repo.js';

/** The words no agent's input may hold. */
const CANDIDATE = 'CANDMARK7a1';
const RETIRED_RULE = 'RETRULEMARK8b2';
const RETIRED_TERM = 'RETTERMMARK9c3';
const DOMAIN = 'DOMAINMARK4d4';
const LIVE_TERM = 'LIVETERMMARK5e5';
const LIVE_RULE = 'LIVERULEMARK6f6';
// the system map folder is for the person: its files, committed at the base and refreshed on the ticket's branch, reach no channel
const MAP_SOURCES = 'MAPSRCMARK2g7';
const MAP_PART = 'MAPPARTMARK3h8';
const MAP_REFRESH = 'MAPNEWMARK4j9';
const NEVER = [CANDIDATE, RETIRED_RULE, RETIRED_TERM, DOMAIN, MAP_SOURCES, MAP_PART, MAP_REFRESH];

const GLOSSARY = 'accord/product/glossary.md';
const RULES = 'accord/product/business-rules.md';

const repos: string[] = [];
afterEach(() => {
  while (repos.length > 0) cleanup(repos.pop() as string);
});

/** The team's three files, the candidates, the rules domain file and the retired lines; `live` puts two markers into live lines instead of leaving those lines plain. */
function productFiles(live: boolean): Record<string, string> {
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
    'accord/map/sources.json': `{"note":"${MAP_SOURCES}"}\n`,
    'accord/map/part-a.json': `{"part":"${MAP_PART}"}\n`,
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

async function fixture(live: boolean): Promise<Fixture> {
  const repo = makeLaneRepo(productFiles(live));
  repos.push(repo);
  identity(repo);
  const base = commitMsg(repo, 'base');
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, {
    'accord/tickets/T-1/plan.md': PLAN.replace('abc1234', base),
    'src/export.ts': 'export const write = 2;\n',
    'accord/map/part-a.json': `{"part":"${MAP_PART}","refreshed":"${MAP_REFRESH}"}\n`,
  });
  commitMsg(repo, 'plan and code');
  claimedUnder(repo, '0.32.0', 'T-1');

  // a lane S ticket at build, whose session is given its product text by the anchor
  const laneS = makeEmptyRepo();
  repos.push(laneS);
  writeFiles(laneS, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }), ...productFiles(live) });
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
    for (const never of ['## Retired', 'retired by', 'candidates.md', 'rules/money.md', 'accord/map/']) expect(text, never).not.toContain(never);
  }, 180_000);

  it('risk:security the test can fail: markers in live glossary and rule lines reach the brief and the planner\'s file (14-07 D-09a control)', async () => {
    const fx = await fixture(true);
    const brief = await CHANNELS[0].text(fx);
    const planner = await relatedFile(fx, 'planner');
    for (const [name, text] of [['brief', brief], ['planner file', planner]] as const) {
      expect(text, name + ' term').toContain(LIVE_TERM);
      expect(text, name + ' rule').toContain(LIVE_RULE);
      // and still none of the four that no channel may hold
      for (const never of NEVER) expect(text, name + ' ' + never).not.toContain(never);
    }
    // the judge and the review package read the default branch's live lines the same way
    expect(await CHANNELS[5].text(fx)).toContain(LIVE_RULE);
    expect(await CHANNELS[7].text(fx)).toContain(LIVE_TERM);
  }, 240_000);
});
