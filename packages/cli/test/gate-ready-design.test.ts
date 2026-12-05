// Phase 10.1.1 D-15, D-16 (GitHub #465): `accord gate ready` on real git reads the cut-off pin at the ticket's claim commit. A lane M ticket claimed at 0.29.0 whose `## Approach`
// lacks the three labelled lines passes with the warning `gate.approach-design-missing`; one claimed at 0.28.1 gets none.
import { expect, it } from 'vitest';
import { claimedUnder, cleanup, commitAll, makeLaneRepo, run } from './helpers/repo.js';
import { discussFiles } from '../../../test/helpers/lane.js';

const RULE = 'gate.approach-design-missing';

/** A lane M repository, approved and claimed under `pin`. */
async function claimed(pin: string): Promise<string> {
  const repo = makeLaneRepo(discussFiles('T-1'));
  claimedUnder(repo, pin);
  expect((await run(['approve', 'T-1'], repo)).code).toBe(0);
  commitAll(repo, 'approve');
  return repo;
}

it('risk:regression gate ready on a ticket claimed at 0.29.0 exits 0 and prints the design-first warning (D-15, D-16)', async () => {
  const repo = await claimed('0.29.0');
  try {
    const text = await run(['gate', 'ready', 'T-1'], repo);
    expect(text.code).toBe(0);
    expect(text.out).toContain(RULE);
    const json = await run(['gate', 'ready', 'T-1', '--json'], repo);
    const found = (JSON.parse(json.out).findings as { rule: string; level: string }[]).filter((f) => f.rule === RULE);
    expect(found.map((f) => f.level)).toEqual(['warning']);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket claimed at 0.28.1 gets no design-first warning (D-16)', async () => {
  const repo = await claimed('0.28.1');
  try {
    const r = await run(['gate', 'ready', 'T-1'], repo);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain(RULE);
  } finally {
    cleanup(repo);
  }
}, 120_000);
