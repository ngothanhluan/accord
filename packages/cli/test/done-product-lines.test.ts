// What `accord gate done` says of a product line that lands after the last review: on real git and through the real command. A ticket claimed from the product release may add only a line
// the owner accepted and may not edit or remove one (gate.product-after-review); a ticket claimed before it keeps the verdicts it always had.
import { afterEach, describe, expect, it } from 'vitest';
import { run } from './helpers/repo.js';
import { cleanupRepos, commitFiles, defaultBranchRepo } from './helpers/default-branch.js';
import { CONFIG, laneTicket, pinned } from '../../../test/helpers/lane.js';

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
