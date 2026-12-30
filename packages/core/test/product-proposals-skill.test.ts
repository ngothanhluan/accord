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

const executorText = agents.get('.claude/agents/accord-executor.md') ?? '';

it('risk:data-loss a delivered rule that contradicts the ticket stops the executor and the reviewer with BLOCKED: conflict naming the rule id, and only the owner, the writer or a verify proposal answered yes corrects it (D-06)', () => {
  expect(
    eachFile(
      (dir) => stagePath('build', undefined, dir),
      (text) =>
        lacks(text, [
          '`BLOCKED: conflict`: ask the owner, as for a veto; for a rule id see `./verify-product.md`.',
        ]),
    ),
  ).toEqual([]);
  expect(
    verifyProduct((text) =>
      lacks(text, [
        "stops with `BLOCKED: conflict`, naming the rule id (`./build.md` step 4). Put the rule and the ticket's Intent line to the owner.",
        'The rule is corrected only by a `change` or `retire` proposal answered yes at verify, as step 6 says, or by a ticketless `accord rules write` pull request, never by an executor, a reviewer or you.',
      ]),
    ),
  ).toEqual([]);
  expect(executorText, 'accord-executor is missing from the render').not.toBe('');
  expect(lacks(flat(executorText), ["A delivered business rule that contradicts the ticket's Intent returns `BLOCKED: conflict`, naming the rule id; you never edit a rule."])).toEqual([]);
  for (const [name, text] of [['accord-reviewer', reviewerText], ['accord-final-reviewer', finalReviewerText]] as const) {
    expect(lacks(flat(text), ["A delivered rule that contradicts the ticket's Intent is no finding: reply `BLOCKED: conflict`, naming the rule id, and report nothing else."]), name).toEqual([]);
  }
  expect(
    eachFile(
      (dir) => stagePath('review', 'record', dir),
      (text) => lacks(text, ["A reviewer reply that is `BLOCKED: conflict` naming a rule id is not recorded: ask the owner as `./verify-product.md` says for a contradicting rule, and never edit the rule."]),
    ),
  ).toEqual([]);
});

it('risk:security no skill or agent tells a session or an agent to write the rules, glossary or candidates file by hand (T-14-28, D-06)', () => {
  const FILE = String.raw`(?:accord/product/)?(?:business-rules|glossary|candidates)\.md`;
  const VERB_FILE = new RegExp(String.raw`\b(?:write|writes|edit|edits|append|appends|add|adds|create|creates|type)\b[^.` + '`' + String.raw`]{0,40}` + '`?' + FILE, 'i');
  const BY_HAND = new RegExp(FILE + String.raw`[^.]{0,80}by hand|by hand[^.]{0,80}` + FILE, 'i');
  const hits: string[] = [];
  for (const [path, text] of [...rendered, ...agents]) {
    for (const sentence of flat(text).split(/(?<=[.;])\s+/)) {
      if (!new RegExp(FILE).test(sentence)) continue;
      if (VERB_FILE.test(sentence) || BY_HAND.test(sentence)) hits.push(path + ': ' + sentence.slice(0, 160));
    }
  }
  expect(hits).toEqual([]);
  // the guard sees a hand write when one is taught
  expect(VERB_FILE.test('Then write the rule into `accord/product/business-rules.md`.')).toBe(true);
  expect(VERB_FILE.test('Append a line to glossary.md.')).toBe(true);
  expect(BY_HAND.test('Edit candidates.md by hand')).toBe(true);
  expect(VERB_FILE.test('run `accord rules write <file> --ticket <id>`; the head comment of `accord/product/business-rules.md` says the shape')).toBe(false);
});

it('risk:regression verify-product.md step 7 runs the security review right after an accepted security line is committed, before the ticket is reported done', () => {
  expect(
    verifyProduct((text) => {
      const step = text.slice(text.indexOf('**Commit and re-run.**'), text.indexOf('**Map.**'));
      const review = step.indexOf('run the security review right away');
      const records = step.indexOf("Then commit the ticket's records");
      return [
        ...lacks(step, [
          'When step 6 wrote a `security` line',
          'run the security review right away for each round `accord gate done` names for it, as "The record" of `./review-security.md` says',
          'before you report to the owner that the ticket is done.',
          'Tell the owner it runs because of the pattern they just accepted.',
        ]),
        ...(review >= 0 && records > review ? [] : ['the review does not stand before the commit of the records: ' + String(review) + ', ' + String(records)]),
      ];
    }),
  ).toEqual([]);
});
