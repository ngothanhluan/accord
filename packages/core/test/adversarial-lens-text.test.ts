// GitHub #520: the review agents and the review stage know the built-in `adversarial` lens. accord-reviewer reads only that lens's package and argues against the code as built, with a reach from code only; accord-judge
// answers a finding with no reach `does not hold` and never takes a Ruling as evidence against it; the review-lenses reference runs the lens inside the final review's own round and puts each finding to the owner as a fix or
// an accept written in the ledger, never as a Ruling or a deferral. Asserted over the RENDERED text.
import { expect, it } from 'vitest';
import { agentTargets, skillTargets, withoutMarker } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { besidePath } from './helpers/stage-files.js';

const config: AccordConfig = {
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev', 'designer'],
  runtimes: ['claude'],
};

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
const bodyOf = (text: string): string => withoutMarker(text).split('\n---\n').slice(1).join('\n---\n');
const agent = (role: string): string => agentTargets(config).find((f) => f.path === `.claude/agents/accord-${role}.md`)?.text ?? '';
/** A rendered reference of the accord skill by its file name, in the Claude Code skills directory. */
const reference = (name: string): string => skillTargets(config).find((t) => t.path === besidePath('review', name))?.text ?? '';

it('risk:regression accord-reviewer reads only the adversarial package, argues against the code as built, needs a reach from code, and lets no Ruling dismiss a finding (17-ac-1, D-02)', () => {
  const text = agent('reviewer');
  expect(text.length, 'accord-reviewer.md is missing from the render output').toBeGreaterThan(0);
  const body = bodyOf(text);
  const line = flat(body.split('\n').find((l) => l.startsWith('- Lens `adversarial`')) ?? '');
  expect(line, 'no lens adversarial line').not.toBe('');
  expect(
    lacks(line, [
      'only the path of the adversarial package',
      'never open the ticket file',
      'ledger',
      '`direction.md`',
      '`approach-review.md`',
      '`plan.md`',
      '`plan-review.md`',
      'commit messages',
      'against the code as built',
      'a caller `path:line` or a trust boundary',
      'one concrete input',
      'a quoted ticket line is no reach for this lens',
      'no Ruling',
      '`quality:poison-item`',
      '`quality:fail-open`',
      '`other`',
      ' — lens: adversarial',
    ]),
  ).toEqual([]);
  // the inputs bullet says the lens gets the path of its package only
  expect(flat(body)).toContain('(lens `adversarial`: only the path of its package)');
  // the other lenses are still named
  expect(lacks(flat(text), ['Lens `ui`', 'Lens `smell`', 'Lens `intent`', 'Lens `quality`'])).toEqual([]);
});

it('risk:regression accord-judge answers a lens adversarial finding with no reach does not hold, evidence: no reach from code, and never takes a Ruling as evidence against it (17-ac-1, D-02)', () => {
  const text = agent('judge');
  expect(text.length, 'accord-judge.md is missing from the render output').toBeGreaterThan(0);
  const line = flat(bodyOf(text).split('\n').find((l) => l.startsWith('- A finding of lens adversarial')) ?? '');
  expect(line, 'no lens adversarial line').not.toBe('');
  expect(lacks(line, ['lens adversarial', '`does not hold`', '`evidence: no reach from code`', 'a caller `path:line` or a trust boundary', 'A Ruling', 'no evidence against such a finding'])).toEqual([]);
});

it('risk:regression review-lenses runs the adversarial lens on its own package inside the final review, asks the owner fix or accept, and writes an accept as an owner decision, never a Ruling or a deferral (17-ac-2, D-03)', () => {
  const text = flat(reference('review-lenses.md'));
  expect(text.length, 'review-lenses.md is missing from the render output').toBeGreaterThan(0);
  expect(
    lacks(text, [
      '--lens adversarial --base',
      'with the model and effort its line names',
      "inside the final review's own round",
      '--lens adversarial --append',
      '`./ask.md`',
      'fix or accept',
      '- accepts review <r>.<n>',
      '## Owner decisions',
      'never a Ruling',
      'does not answer it',
      '`verdict: accepted-by-owner`',
      'The pull request body lists each accept',
    ]),
  ).toEqual([]);
  // the accepted line is the grammar's own: no Ruling prefix before it
  expect(text).not.toMatch(/Ruling: - accepts/);
});

it('risk:regression the review stage file is unchanged: the adversarial steps live in review-lenses.md (17-ac-2)', () => {
  const review = reference('review.md');
  expect(review.length).toBeGreaterThan(0);
  expect(Buffer.byteLength(withoutMarker(review), 'utf8')).toBeGreaterThan(0);
  expect(flat(review)).not.toContain('Owner decisions');
});
