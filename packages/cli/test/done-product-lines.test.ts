// What `accord gate done` says of a product line that lands after the last review: on real git and through the real command. A ticket claimed from the product release may add only a line
// the owner accepted and may not edit or remove one (gate.product-after-review); a ticket claimed before it keeps the verdicts it always had.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';
import { cleanupRepos, commitFiles, defaultBranchRepo, repos } from './helpers/default-branch.js';
import { CONFIG, gateReadyIn, junit, LANE_S_BODY, laneTicket, P, pinned, REPORT } from '../../../test/helpers/lane.js';

const T = 120_000;
const CONV = 'accord/product/conventions.md';
const BASE = '# Conventions\n\n- Keep a commit to one change.\n';
const ACCEPTED = '- Name every test after its risk.';
const LEDGER = `## Conventions\n${ACCEPTED}\n`;
const RULES = ['gate.tick-stale-commit', 'gate.stale-review', 'gate.product-after-review'];

afterEach(cleanupRepos);

type Found = { rule: string; reason: string; file: string; line?: number };
/** The findings of `gate done T-1` that belong to a commit after the recorded one. */
async function after(repo: string): Promise<Found[]> {
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  return (JSON.parse(r.out).findings as Found[]).filter((f) => RULES.includes(f.rule));
}

/** A ticket branch whose T-1 is verified at the commit that holds the ledger, claimed under `pin`, with the conventions file and a ledger holding one accepted line. */
function verified(pin: string): string {
  const { repo } = defaultBranchRepo({ config: pinned(pin), atBase: { [CONV]: BASE } });
  // the working pin must be the running release, so the config is committed back before the commit the ticket is verified at
  const at = commitFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/T-1/ledger.md': LEDGER }, 'ledger: T-1');
  commitFiles(repo, { 'accord/tickets/T-1.md': laneTicket('T-1', { frontmatter: [`verified_commit: "${at}"`] }) }, 'verify: T-1');
  return repo;
}

describe.each([
  ['claimed at the product release', '0.32.0'],
  ['claimed before it', '0.31.0'],
])('a conventions line after verify, %s', (_name, pin) => {
  const strict = pin === '0.32.0';

  it(`risk:regression a line the ledger holds passes (D-08)`, async () => {
    const repo = verified(pin);
    commitFiles(repo, { [CONV]: BASE + ACCEPTED + '\n' }, 'add the accepted convention');
    expect(await after(repo)).toEqual([]);
  }, T);

  it(`risk:regression a line nobody accepted ${strict ? 'is refused naming the file and the line' : 'passes as it always did'} (D-08)`, async () => {
    const repo = verified(pin);
    commitFiles(repo, { [CONV]: BASE + '- Never use a semicolon.\n' }, 'add a convention');
    const found = await after(repo);
    if (!strict) return expect(found).toEqual([]);
    expect(found.map((f) => f.rule)).toEqual(['gate.product-after-review']);
    expect(found[0].file).toBe(CONV);
    expect(found[0].reason).toContain('- Never use a semicolon.');
  }, T);

  it(`risk:regression an edit of an existing line ${strict ? 'is refused: it needs a review round' : 'passes as it always did'} (D-08)`, async () => {
    const repo = verified(pin);
    commitFiles(repo, { [CONV]: '# Conventions\n\n- Keep a commit to one small change.\n' }, 'edit a convention');
    const found = await after(repo);
    if (!strict) return expect(found).toEqual([]);
    expect(found.every((f) => f.rule === 'gate.product-after-review' && f.file === CONV)).toBe(true);
    expect(found.some((f) => f.reason.includes('review round') && f.reason.includes('- Keep a commit to one change.'))).toBe(true);
  }, T);
});

// A lane S ticket claimed at the product release: the converged round proposed a rule, the owner answered yes in the ledger, `accord rules write --ticket` wrote it, and gate done passes the commit after review.
describe('a rule written after the converged round of a lane S ticket', () => {
  const PROPOSAL = 'Proposed: rules add: money: a refund keeps the rounding of the sale';
  const RULES_FILE = 'accord/product/business-rules.md';
  const S_FILES = (config: string): Record<string, string> => ({
    'accord/config.yml': config,
    'accord/tickets/S-1.md': laneTicket('S-1', { lane: 'S', body: LANE_S_BODY + '\n## Scope\nsrc/a.ts\n', frontmatter: ['approved_hash: "fnv1a64:0123456789abcdef"'] }),
    'src/a.ts': 'a\n',
    [REPORT]: junit({ 'a#b': 'passed' }),
  });

  /** A branch at the converged review of S-1, claimed under the product release, with the owner's yes in the ledger and the rule not written yet. */
  function converged(): string {
    const repo = makeEmptyRepo();
    repos.push(repo);
    for (const [k, v] of [['user.email', 'an@example.com'], ['user.name', 'an'], ['commit.gpgsign', 'false']]) gitRun(repo, 'config', k, v);
    writeFiles(repo, S_FILES(pinned('0.32.0')));
    commitMsg(repo, 'base');
    gitRun(repo, 'switch', '-q', '-c', 't/S-1');
    commitMsg(repo, 'claim: S-1', undefined, true);
    const files = S_FILES(CONFIG);
    gateReadyIn(files, 'S-1');
    writeFiles(repo, { 'accord/config.yml': CONFIG, [P('S-1')]: files[P('S-1')] });
    commitMsg(repo, 'ready: S-1');
    writeFiles(repo, { 'src/a.ts': 'b\n' });
    commitMsg(repo, 'change');
    const head = gitRun(repo, 'rev-parse', 'HEAD').trim();
    writeFiles(repo, { 'accord/tickets/S-1/review.md': `Round record: 2\n\n## Round 1 head ${head}\n\nNo findings\n\n${PROPOSAL}\n\nSecurity: no pattern matched\n\nverdict: converged\n` });
    commitMsg(repo, 'review: S-1');
    writeFiles(repo, { 'accord/tickets/S-1/ledger.md': `## Product\n\n- yes: ${PROPOSAL}\n` });
    commitMsg(repo, 'ledger: S-1 answers');
    return repo;
  }
  const productFindings = async (repo: string): Promise<Found[]> => {
    const r = await run(['gate', 'done', 'S-1', '--json'], repo);
    return (JSON.parse(r.out).findings as Found[]).filter((f) => ['gate.product-after-review', 'gate.commit-after-review', 'gate.review-commit-code'].includes(f.rule));
  };

  it('risk:regression the rule the writer wrote from the yes answer passes, and the same file written by hand with another id is refused (D-08, D-07)', async () => {
    const repo = converged();
    // the owner's yes is not written yet: the file is the template, so the answer is missing
    expect((await productFindings(repo)).map((f) => f.rule)).toEqual(['gate.product-after-review']);
    const folder = mkdtempSync(join(tmpdir(), 'accord-actions-'));
    try {
      const actions = join(folder, 'actions.txt');
      writeFileSync(actions, 'add: money: a refund keeps the rounding of the sale\n');
      const wrote = await run(['rules', 'write', actions, '--ticket', 'S-1'], repo);
      expect(wrote.code, wrote.out + wrote.err).toBe(0);
    } finally {
      cleanup(folder);
    }
    commitMsg(repo, 'product: S-1 rule');
    expect(await productFindings(repo)).toEqual([]);
    const text = readFileSync(join(repo, RULES_FILE), 'utf8');
    commitFiles(repo, { [RULES_FILE]: text.replace('S-1.r1', 'S-1.r7') }, 'product: another id');
    const hand = await productFindings(repo);
    expect(hand.map((f) => f.rule)).toEqual(['gate.product-after-review']);
    expect(hand[0].reason).toContain('accord rules write --ticket S-1');
  }, 240_000);
});
