// A finding the judge dropped that is marked data-loss or security and has no owner words still blocks `accord round` and Done, so the pane counts it open and not dropped.
import { JUDGE_FROM, reviewSummary } from '../src/index.js';
import { expect, it } from 'vitest';
import { claimedUnder, scopeSnapshot, v2Review } from '../../../test/helpers/review-v2.js';

const DROP = 'dropped by judge: src/a.ts:9 "the caller trims the input first"';
const OWNER = 'owner: "the owner keeps the guard: the export is a copy"';
const line = (severity: 'Must' | 'Should', n: number, ...marks: string[]): string =>
  `${severity} ${n} [patch]: the comma is not quoted — src/a.ts:4 — ${DROP}${['rests on: ac-1', ...marks].map((m) => ' — ' + m).join('')}`;
const summaryOf = (lines: string[]) => reviewSummary(claimedUnder(scopeSnapshot({ review: v2Review([[{ lines }]]) }), JUDGE_FROM), 'T-1');

it('risk:regression a judge-dropped risk finding with no owner words counts open, in its severity and lens (WR-05)', () => {
  for (const risk of ['risk: data-loss', 'risk: security']) {
    const round = summaryOf([line('Must', 1, risk, 'lens: adversarial')])?.rounds[0];
    expect(round?.findings.Must, risk).toEqual({ open: 1, fixed: 0, deferred: 0, dropped: 0 });
    expect(round?.lenses.adversarial, risk).toEqual({ open: 1, fixed: 0, deferred: 0, dropped: 0 });
  }
});

it('risk:regression the owner words on the line, or no risk mark, leave the finding counted dropped (WR-05)', () => {
  const answered = summaryOf([line('Must', 1, 'risk: security', OWNER)])?.rounds[0];
  expect(answered?.findings.Must).toEqual({ open: 0, fixed: 0, deferred: 0, dropped: 1 });
  const plain = summaryOf([line('Should', 1)])?.rounds[0];
  expect(plain?.findings.Should).toEqual({ open: 0, fixed: 0, deferred: 0, dropped: 1 });
});
