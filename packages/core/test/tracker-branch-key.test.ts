// The Linear or Jira key of a ticket outside tracker mode (D-02, D-11): which key a ticket carries, how it joins a pull request title, and how it joins a claim branch name. Pure core: no file is read here.
import { expect, it } from 'vitest';
import { prTitle, titleWithKey, trackerKeyOf } from '../src/index.js';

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
