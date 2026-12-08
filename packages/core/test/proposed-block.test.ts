// The proposal record: the `Proposed: <kind> <action line>` grammar, the verifier's `## Proposed` section, the owner's answers in the ledger's `## Product`, the ledger's `## Conventions` lines, and the
// secret check that every proposed and every written product line passes (14-09, D-07, D-21).
import { expect, it } from 'vitest';
import { applyProductActions, loadSnapshot, parseProductActions, parseProposed, proposalAnswers, secretProblem } from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

const RULE = 'Proposed: rules add: money: a refund keeps the rounding of the sale';
const RULE_2 = 'Proposed: rules add: money: a refund over the limit needs the owner';
const TERM = 'Proposed: glossary add: **Refund** — money returned to the buyer';
const CANDIDATE = 'Proposed: candidates add: amounts round half-even — evidence: src/money.ts#round — seen: 2026-12-01';

const VERIFICATION = (...lines: string[]): string => ['---', 'ticket: T-1', 'commit: abc1234', 'reviewed_on: 2026-12-08', '---', '', '## Proposed', '', ...lines, ''].join('\n');
const snapshot = (files: Record<string, string>): RepoSnapshot => {
  const all = { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1'), ...files };
  return loadSnapshot({ files: all, tree: Object.keys(all) });
};
const VERIFICATION_FILE = 'accord/tickets/T-1/verification.md';
const LEDGER_FILE = 'accord/tickets/T-1/ledger.md';

it('risk:parsing the verifier\'s ## Proposed section reads each Proposed line in order, checked as a reply line is (D-07)', () => {
  const read = snapshot({ [VERIFICATION_FILE]: VERIFICATION(RULE, `- ${RULE_2}`, 'a note that is no proposal', CANDIDATE) }).verifications['T-1'];
  expect(read.proposed?.map((p) => [p.kind, p.action])).toEqual([
    ['rules', 'add: money: a refund keeps the rounding of the sale'],
    ['rules', 'add: money: a refund over the limit needs the owner'],
    ['candidates', 'add: amounts round half-even — evidence: src/money.ts#round — seen: 2026-12-01'],
  ]);
  expect(read.proposed?.map((p) => p.text)).toEqual([RULE, RULE_2, CANDIDATE]);
  expect(read.proposedRefused).toBeUndefined();
});

it('risk:data-loss the ledger\'s ## Product answers match a proposal by its line, keep a no with its reason and report a yes nobody proposed (D-07)', () => {
  const ledger = ['## Product', '', `- yes: ${RULE}`, `- no: ${TERM} — not our term`, `- yes: Proposed: rules add: money: nobody proposed this`, ''].join('\n');
  const s = snapshot({ [VERIFICATION_FILE]: VERIFICATION(RULE, RULE_2, TERM), [LEDGER_FILE]: ledger });
  const answers = proposalAnswers(s, 'T-1');
  expect(answers.yes.map((p) => p.text)).toEqual([RULE]);
  expect(answers.no.map((p) => [p.text, p.reason])).toEqual([[TERM, 'not our term']]);
  expect(answers.open.map((p) => p.text)).toEqual([RULE_2]);
  expect(answers.unmatched).toEqual(['Proposed: rules add: money: nobody proposed this']);
  expect(answers.yes[0].from).toBe('verification');
});

it('risk:parsing the ledger\'s ## Conventions lines are read as written, outside fences and comments (D-08)', () => {
  const ledger = ['## Conventions', '', '- Keep every function under forty lines.', '<!-- - a commented line -->', '```', '- a fenced line', '```', '- Name a test after its rule.', ''].join('\n');
  expect(snapshot({ [LEDGER_FILE]: ledger }).work?.['T-1']?.ledger?.conventions).toEqual(['- Keep every function under forty lines.', '- Name a test after its rule.']);
});

it('risk:security a ## Proposed line with a secret or a line the delivery check refuses is reported as refused with its file and line, and is no proposal (D-21, R3)', () => {
  const key = 'AKIA' + 'ABCDEFGH12345678';
  const bad = `Proposed: security add: the loader reads ${key} from the environment`;
  const hidden = `Proposed: conventions add: keep it short${String.fromCharCode(0x202e)}`;
  const s = snapshot({ [VERIFICATION_FILE]: VERIFICATION(RULE, bad, hidden) });
  expect(s.verifications['T-1'].proposed?.map((p) => p.text)).toEqual([RULE]);
  const answers = proposalAnswers(s, 'T-1');
  expect(answers.refused.map((r) => [r.file, r.line])).toEqual([[VERIFICATION_FILE, 10], [VERIFICATION_FILE, 11]]);
  expect(answers.refused[0].reason).toContain('holds a key shape');
  expect(JSON.stringify(answers.refused)).not.toContain(key);
});

it('risk:security a candidates proposal names its evidence as a path and an optional symbol, never free text (D-21)', () => {
  expect(parseProposed(CANDIDATE).ok).toBe(true);
  for (const evidence of ['see the money handler', 'src/money.ts and the log', 'https://example.com/x']) {
    const read = parseProposed(`Proposed: candidates add: amounts round half-even — evidence: ${evidence} — seen: 2026-12-01`);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.reason).toMatch(/evidence|candidate/);
  }
});

it('risk:security each key shape and a credentialed URL is found, an ordinary line is not (D-21, R4)', () => {
  const shapes = [
    'AKIA' + 'ABCDEFGH12345678',
    'ghp_' + 'a'.repeat(36),
    'github_pat_' + 'a'.repeat(30),
    'glpat-' + 'a'.repeat(24),
    'xoxb-' + '1'.repeat(12),
    'sk_live_' + 'a'.repeat(20),
    'sk-' + 'a'.repeat(40),
    'AIza' + 'a'.repeat(35),
    '-----BEGIN RSA PRIVATE KEY-----',
    '-----BEGIN PRIVATE KEY-----',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  ];
  for (const shape of shapes) expect(secretProblem(`the value is ${shape} in the file`)?.reason, shape).toContain('holds a key shape');
  for (const url of ['https://user:pw@example.com/x', 'postgres://admin:s3cret@db.internal:5432/app']) expect(secretProblem(`call ${url} first`)?.reason).toContain('holds a credentialed URL');
  for (const fine of ['a refund keeps the rounding of the sale', 'see https://example.com/docs and user@example.com', 'the task-runner-for-the-export-job-with-a-long-name is slow', 'AKIA is a prefix']) expect(secretProblem(fine), fine).toBeUndefined();
  // a very long line of one character costs one scan, not many
  expect(secretProblem('a'.repeat(200_000))).toBeUndefined();
  expect(secretProblem(':// '.repeat(50_000))).toBeUndefined();
});

it('risk:security the product writer refuses an action line with a secret naming the input line, before it reads any file (D-21)', () => {
  const key = 'AKIA' + 'ABCDEFGH12345678';
  for (const kind of ['rules', 'glossary', 'candidates'] as const) {
    const input = `${kind === 'glossary' ? 'add: **Refund** — money back' : kind === 'rules' ? 'add: money: a plain rule' : 'add: x — evidence: src/a.ts — seen: 2026-12-01'}\nadd: money: call https://user:pw@example.com/x with ${key}\n`;
    const parsed = parseProductActions(kind, input);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.line).toBe(2);
      expect(parsed.reason).toContain('holds a');
      expect(parsed.reason).toContain('fix: remove the secret; evidence names a path and a symbol only');
      expect(parsed.reason).not.toContain(key);
    }
  }
  // a plain line still applies
  const plain = parseProductActions('rules', 'add: money: a plain rule\n');
  expect(plain.ok && applyProductActions('rules', '# Business rules\n', plain.actions, { ticket: 'T-1' }).ok).toBe(true);
});
