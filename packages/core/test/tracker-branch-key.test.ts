// The Linear or Jira key of a ticket outside tracker mode (D-02, D-11): which key a ticket carries, how it joins a pull request title, and how it joins a claim branch name. Pure core: no file is read here.
import { expect, it } from 'vitest';
import { branchFieldsOf, branchIdOf, expandBranchTypes, prTitle, renderBranch, titleWithKey, trackerKeyOf } from '../src/index.js';

const LINEAR = { tracker: { adapter: 'linear' as const } };
const JIRA = { tracker: { adapter: 'jira' as const } };

it('risk:regression trackerKeyOf reads the own tracker value for linear and jira and nothing for another adapter (D-02)', () => {
  expect(trackerKeyOf(LINEAR, { linear: 'ENG-123' }, 'ST-9')).toBe('ENG-123');
  expect(trackerKeyOf(JIRA, { jira: 'ABC-1' }, 'ST-9')).toBe('ABC-1');
  for (const adapter of ['github-issues', 'none', 'script'] as const) {
    expect(trackerKeyOf({ tracker: { adapter } }, { linear: 'ENG-123', jira: 'ABC-1', 'github-issues': '7' }, 'ST-9'), adapter).toBeUndefined();
  }
  expect(trackerKeyOf(LINEAR, undefined, 'ST-9')).toBeUndefined();
  expect(trackerKeyOf(LINEAR, { jira: 'ABC-1' }, 'ST-9')).toBeUndefined();
  expect(trackerKeyOf(undefined, { linear: 'ENG-123' }, 'ST-9')).toBeUndefined();
});

it('risk:regression trackerKeyOf under tracker mode: the id is the key and gets no second copy, a legacy id takes its tracker value (D-02)', () => {
  const mode = { ...LINEAR, ids: { mode: 'tracker' as const } };
  expect(trackerKeyOf(mode, undefined, 'ENG-7')).toBeUndefined();
  expect(trackerKeyOf(mode, { linear: 'ENG-7' }, 'ENG-7')).toBeUndefined();
  expect(trackerKeyOf({ ...mode, legacy_ids: ['ST-9'] }, { linear: 'ENG-123' }, 'ST-9')).toBe('ENG-123');
});

it('risk:security trackerKeyOf lets no value outside the tracker key form through (D-02)', () => {
  for (const hostile of ['eng-123', 'ENG-0123', 'ENG-123\nX', 'ENG-123 ', ' ENG-123', 'ENG-123/../x', 'A'.repeat(30) + '-1', 'ENG-1234567890', '$(id)-1', 'ENG-']) {
    expect(trackerKeyOf(LINEAR, { linear: hostile }, 'ST-9'), JSON.stringify(hostile)).toBeUndefined();
  }
});

it('risk:regression titleWithKey adds the key once, after the title, and prTitle puts it before the slice part (D-02, R11)', () => {
  expect(titleWithKey('Fix login', 'ENG-123')).toBe('Fix login [ENG-123]');
  expect(titleWithKey('Fix login', undefined)).toBe('Fix login');
  expect(titleWithKey('ENG-123 fix login', 'ENG-123')).toBe('ENG-123 fix login');
  expect(titleWithKey('Fix login [ENG-123]', 'ENG-123')).toBe('Fix login [ENG-123]');
  expect(prTitle('ST-9', 'Fix login', undefined, 'ENG-123')).toBe('ST-9: Fix login [ENG-123]');
  expect(prTitle('ST-9', 'Fix login', { n: 1, of: 2 }, 'ENG-123')).toBe('ST-9: Fix login [ENG-123] (slice 1 of 2)');
  expect(prTitle('ST-9', 'Fix login', { n: 1, of: 2 })).toBe('ST-9: Fix login (slice 1 of 2)');
  expect(prTitle('ST-9', 'Fix login')).toBe('ST-9: Fix login');
});

const TYPED = '{type}/{id}-{slug}';
const KNOWN = (id: string): boolean => id === 'ST-9';

it('risk:regression renderBranch puts the key first in {slug} with its case kept and leaves a template without {slug} alone (D-02, D-16, R10)', () => {
  expect(renderBranch(TYPED, { id: 'ST-9', title: 'Fix login', change: 'feat', key: 'ENG-123' })).toBe('feat/ST-9-ENG-123-fix-login');
  expect(renderBranch(TYPED, { id: 'ST-9', title: '!!!', change: 'feat', key: 'ENG-123' })).toBe('feat/ST-9-ENG-123');
  expect(renderBranch(TYPED, { id: 'ST-9', change: 'feat', key: 'ENG-123' })).toBe('feat/ST-9-ENG-123');
  expect(renderBranch('t/{id}', { id: 'ST-9', key: 'ENG-123' })).toBe('t/ST-9');
  expect(renderBranch('feature/{id}', { id: 'ST-9', title: 'Fix login', key: 'ENG-123' })).toBe('feature/ST-9');
  expect(renderBranch('fix/{slug}-{id}', { id: 'ST-9', title: 'Fix login', key: 'ENG-123' })).toBe('fix/ENG-123-fix-login-ST-9');
});

it('risk:regression renderBranch with no key is what it was before (D-02)', () => {
  expect(renderBranch(TYPED, { id: 'ST-9', title: 'Fix login', change: 'feat' })).toBe('feat/ST-9-fix-login');
  expect(renderBranch(TYPED, { id: 'ST-9', title: '!!!', change: 'feat' })).toBe('feat/ST-9-ticket');
  expect(renderBranch('t/{id}', { id: 'ST-9' })).toBe('t/ST-9');
});

it('risk:regression renderBranch cuts only the title part at branch_slug_length and keeps the capitals of the key (R12)', () => {
  const config = { branch_slug_length: '5' } as const;
  expect(renderBranch(TYPED, { id: 'ST-9', title: 'Fix the login page', change: 'feat', key: 'ABC-1' }, config)).toBe('feat/ST-9-ABC-1-fix-t');
});

it('risk:regression a branch name that carries the key is read back as the ticket id, known or not, on either side of {id} (D-02, T-13-12)', () => {
  const names = [
    ['feat/ST-9-ENG-123-fix-login', TYPED],
    ['feat/ST-9-ENG-123', TYPED],
    ['fix/ENG-123-fix-login-ST-9', 'fix/{slug}-{id}'],
  ] as const;
  for (const [name, template] of names) {
    const templates = expandBranchTypes([template], ['feat', 'fix']);
    expect(branchIdOf(name, templates, KNOWN)?.id, name).toBe('ST-9');
    expect(branchIdOf(name, templates, () => false)?.id, `${name} with no known id`).toBe('ST-9');
  }
});

it('risk:parsing branchFieldsOf carries the tracker map of a ticket text and leaves out one that is not a map of strings (D-02)', () => {
  expect(branchFieldsOf('---\nid: A-1\ntitle: "T"\ntracker: { linear: "ENG-123" }\n---\nbody')).toEqual({ title: 'T', tracker: { linear: 'ENG-123' } });
  expect(branchFieldsOf('---\nid: A-1\ntracker: ENG-123\n---\n')).toEqual({});
  expect(branchFieldsOf('---\nid: A-1\ntracker: { linear: [a] }\n---\n')).toEqual({});
});
