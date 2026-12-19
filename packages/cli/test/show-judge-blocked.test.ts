// `accord show <id> --json` counts a finding the judge dropped that is marked data-loss or security, and has no owner words, as open: `accord round` and Done still block on it.
import { expect, it } from 'vitest';
import { cleanup, run } from './helpers/repo.js';
import { must, reviewed } from './helpers/review-budget.js';

const DROP = 'dropped by judge: src/a.ts:1 "the caller trims the input first"';

interface Shown { review: { rounds: { findings: { Must: { open: number; dropped: number } } }[] } }
const mustCounts = async (repo: string): Promise<{ open: number; dropped: number }> => {
  const shown = JSON.parse((await run(['show', 'T-1', '--json'], repo)).out) as Shown;
  return shown.review.rounds[0].findings.Must;
};

it('risk:regression show json counts a judge-dropped security finding open until the owner words are on its line (WR-05)', async () => {
  const waits = reviewed('0.24.0', [{ lines: [must(1, DROP, 'risk: security')] }]);
  const answered = reviewed('0.24.0', [{ lines: [must(1, DROP, 'risk: security', 'owner: "keep the guard, the export is a copy"')] }]);
  try {
    const open = await mustCounts(waits);
    expect(open.open).toBe(1);
    expect(open.dropped).toBe(0);
    const closed = await mustCounts(answered);
    expect(closed.open).toBe(0);
    expect(closed.dropped).toBe(1);
  } finally {
    cleanup(waits);
    cleanup(answered);
  }
}, 120_000);
