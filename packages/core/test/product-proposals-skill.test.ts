// Phase 14 plan 11 (D-04, D-05, D-06, D-07, D-08, D-24): the proposal flow in prose, asserted over the RENDERED text of every tool a runtime loads (skillTargets and agentTargets), never the source files.
// The gate of the previous plan admits only recorded, answered lines; these texts are what produce those records, in the order the gate reads them.
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { stagePath } from './helpers/stage-files.js';

const all: AccordConfig = {
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: ['claude', 'codex', 'cursor', 'copilot'],
};

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const rendered = new Map(skillTargets(all).map((f) => [f.path, f.text]));
const agents = new Map(agentTargets(all).map((f) => [f.path, f.text]));
const verifierText = agents.get('.claude/agents/accord-verifier.md') ?? '';
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** One skill file's rendered text in every directory a runtime loads, each problem prefixed with its path. */
const eachFile = (path: (dir: string) => string, check: (text: string, raw: string, path: string) => string[]): string[] =>
  skillDirs(all).flatMap((dir) => {
    const p = path(dir);
    const raw = rendered.get(p);
    return raw === undefined ? [p + ' is missing'] : check(flat(raw), raw, p).map((m) => p + ' ' + m);
  });
const verifyProduct = (check: (text: string, raw: string, path: string) => string[]): string[] => eachFile((dir) => stagePath('verify', 'product', dir), check);

it('risk:regression verify step 6 hands the proposed product lines to verify-product.md, which asks once, records the answers, writes through the writers and runs gate done again (D-05, D-07, D-08)', () => {
  expect(
    eachFile(
      (dir) => stagePath('verify', undefined, dir),
      (text, raw) => [
        ...lacks(text, ['`./verify-product.md`', '6. Run `accord gate done <id>`', 'Leave `verification.md` and the tick uncommitted until it passes;']),
        ...(Buffer.byteLength(raw) > 5980 ? ['is ' + String(Buffer.byteLength(raw)) + ' bytes, over its cap of 5980'] : []),
      ],
    ),
  ).toEqual([]);
  expect(
    verifyProduct((text) => {
      const order = ['**Conventions.**', '**Last slice.**', '**Collect.**', '**Ask once.**', '**Record.**', '**Write.**', '**Commit and re-run.**'].map((h) => text.indexOf(h));
      return [
        ...lacks(text, [
          "A line of the team's product files becomes binding only by the owner's yes, given once here; no other confirmer exists.",
          "Write every line under the ledger's `## Conventions` into `accord/product/conventions.md`",
          'the `Proposed:` lines of the `## Proposed` section of `accord/tickets/<id>/verification.md`',
          '(the round headed `(final review)`)',
          'Ask the owner one question that lists every collected line whole',
          'each answer under `## Product` of `accord/tickets/<id>/ledger.md`: `- yes: <the Proposed: line>` or `- no: <the Proposed: line> — <reason>`',
          '`accord <rules|glossary|candidates> write <file> --ticket <id>`',
          'one `not a rule: <text> — <reason>` line for each `- no:` line of kind `rules` or `glossary` that proposes an add or a change',
          'in the order of the ledger\'s `- yes:` lines',
          'any other order makes `accord gate done` refuse the file',
          'run `accord gate done <id>` again',
        ]),
        ...(order.includes(-1) || order.some((at, i) => i > 0 && at < order[i - 1]) ? ['steps are missing or out of order: ' + order.join(',')] : []),
      ];
    }),
  ).toEqual([]);
});

it('risk:regression a proposal on a slice below the last waits for the last slice, which asks once for the whole ticket beside the integration review (D-24)', () => {
  expect(
    verifyProduct((text) =>
      lacks(text, [
        '(`./slices.md`; `accord anchor` prints `Slice: <n> of <m>`)',
        'tell the owner once that proposals wait for the last slice, which asks once for the whole ticket beside its integration review, make and ask none',
      ]),
    ),
  ).toEqual([]);
});

it('risk:security the owner\'s yes is the only confirmer: no named confirmer, and a no keeps its reason (D-05)', () => {
  expect(
    verifyProduct((text) => [
      ...lacks(text, ['and a no gives its reason', 'Your own judgement never stands in for the answer']),
      ...['confirmer:', 'confirmed by', 'approver'].filter((bad) => text.includes(bad)).map((bad) => 'names a confirmer: ' + bad),
    ]),
  ).toEqual([]);
});

it('risk:data-loss behaviour nobody decided is proposed as a candidates line, never a rule, and the verifier proposes only with evidence by path and symbol (D-04, D-07)', () => {
  expect(verifierText, 'accord-verifier is missing from the render').not.toBe('');
  const t = flat(verifierText);
  expect(
    lacks(t, [
      'You distrust summaries',
      'write a `## Proposed` section after the last block',
      '`Proposed: <kind> <action line>`',
      '`Proposed: candidates add: <behaviour> — evidence: <path>#<symbol> — seen: <date>`',
      'never a `rules` line',
      'no secret, token or key',
      'on a slice below the last',
    ]),
  ).toEqual([]);
  expect(
    verifyProduct((text) => lacks(text, ['A line about behaviour nobody decided is only ever a `candidates` line, never a rule'])),
  ).toEqual([]);
});

it('risk:regression verify-writer allows the verifier\'s Proposed section and leaves its answers to the session ledger (D-07)', () => {
  expect(
    eachFile(
      (dir) => stagePath('verify', 'writer', dir),
      (text) => lacks(text, ['Only a fresh `accord-verifier` subagent writes', "The file's `## Proposed` section is the verifier's too"]),
    ),
  ).toEqual([]);
});

const eachLaneS = (check: (text: string) => string[]): string[] => eachFile((dir) => `${dir}/accord/lane-s.md`, (text) => check(text));
const reviewerText = agents.get('.claude/agents/accord-reviewer.md') ?? '';
const finalReviewerText = agents.get('.claude/agents/accord-final-reviewer.md') ?? '';

it('risk:regression lane S records the converged round\'s proposals, asks once at the pull request step, writes through the writers and runs gate done again (D-07, D-05, D-08)', () => {
  expect(
    eachLaneS((text) =>
      lacks(text, [
        'and each `Proposed: <kind> <action line>` line of the round that reports no Must or Should, which `accord record round` writes into the round before the verdict',
        'ask the owner once about the `Proposed:` lines of the converged round, as `./verify-product.md` steps 4 to 7 say',
        'under `## Product` of `accord/tickets/<id>/ledger.md`, a file you create with that heading when the ticket has no ledger yet',
        '`accord <rules|glossary|candidates> write <file> --ticket <id>`',
        'run `accord gate done <id>` again',
        'Run `accord gate done <id>` and fix what it prints.',
      ]),
    ),
  ).toEqual([]);
});

it('risk:security the reviewer proposes only outside its numbered findings: a security line in the final round, any kind in a lane S round that reports no Must or Should, and existing behaviour as candidates (D-04, D-07)', () => {
  for (const [name, text] of [['accord-reviewer', reviewerText], ['accord-final-reviewer', finalReviewerText]] as const) {
    expect(text, name + ' is missing from the render').not.toBe('');
    expect(
      lacks(flat(text), [
        'in the final review round of a lane M ticket any lens may write `Proposed: security add: <line>` for a risk class no security trigger matches',
        'in a lane S round that reports no Must or Should, a `Proposed: <kind> <action line>` line of any kind',
        'Behaviour the code shows that the ticket did not decide is only ever `Proposed: candidates add: <behaviour> — evidence: <path>#<symbol> — seen: <date>`',
        'holds no secret, token or key',
        'outside any numbered finding',
      ]),
      name,
    ).toEqual([]);
  }
});

it('risk:regression review-record names the Proposed grammar and that only accord record round writes it (D-07)', () => {
  expect(
    eachFile(
      (dir) => stagePath('review', 'record', dir),
      (text) =>
        lacks(text, [
          'A `Proposed: <kind> <action line>` line a reviewer reports',
          'is copied the same way, outside any numbered finding, by `accord record round` alone',
          'never one typed into `review.md` by hand',
        ]),
    ),
  ).toEqual([]);
});
