// The closing line of a pull request body for a GitHub Issues ticket: `Fixes <repo>#<n>` on the pull request that finishes the ticket, `Refs <repo>#<n>` on every other one. Pure core: no file is read here.
import { expect, it } from 'vitest';
import { closingWord, trackerLine, withTrackerLine } from '../src/index.js';

const CONFIG = { tracker: { adapter: 'github-issues' as const, repo: 'o/r' } };
const TRACKER = { 'github-issues': '7' };
const NOT_EPIC = { epic: false, queued: false };

it('risk:regression trackerLine builds one closing line from the repository and the issue number and nothing for another adapter', () => {
  expect(trackerLine(CONFIG, TRACKER, 'Fixes')).toEqual({ line: 'Fixes o/r#7' });
  expect(trackerLine(CONFIG, TRACKER, 'Refs')).toEqual({ line: 'Refs o/r#7' });
  for (const adapter of ['none', 'linear', 'jira'] as const) expect(trackerLine({ tracker: { adapter, repo: 'o/r' } }, TRACKER, 'Fixes'), adapter).toBeUndefined();
  expect(trackerLine(CONFIG, undefined, 'Fixes')).toBeUndefined();
  expect(trackerLine(CONFIG, { linear: 'ABC-1' }, 'Fixes')).toBeUndefined();
  expect(trackerLine(undefined, TRACKER, 'Fixes')).toBeUndefined();
});

it('risk:regression closingWord is Fixes for an unsliced ticket', () => {
  expect(closingWord(undefined, NOT_EPIC)).toBe('Fixes');
});

it('risk:regression closingWord is Refs for every slice before the last and Fixes for the last, and Refs for an epic or a queued draft', () => {
  expect(closingWord({ n: 1, of: 3 }, NOT_EPIC)).toBe('Refs');
  expect(closingWord({ n: 2, of: 3 }, NOT_EPIC)).toBe('Refs');
  expect(closingWord({ n: 3, of: 3 }, NOT_EPIC)).toBe('Fixes');
  expect(closingWord(undefined, { epic: true, queued: false })).toBe('Refs');
  expect(closingWord(undefined, { epic: false, queued: true })).toBe('Refs');
  expect(closingWord({ n: 3, of: 3 }, { epic: false, queued: true })).toBe('Refs');
});

it('risk:regression withTrackerLine puts the line last after one blank line and never twice', () => {
  expect(withTrackerLine('body\n\n\n', 'Fixes o/r#7')).toBe('body\n\nFixes o/r#7\n');
  expect(withTrackerLine('', 'Fixes o/r#7')).toBe('Fixes o/r#7\n');
  const already = 'body\n\nFixes o/r#7\n';
  expect(withTrackerLine(already, 'Fixes o/r#7')).toBe(already);
  expect(withTrackerLine('Fixes o/r#7 is mentioned inline\n', 'Fixes o/r#7')).toBe('Fixes o/r#7 is mentioned inline\n\nFixes o/r#7\n');
});

it('risk:security trackerLine refuses a repository or an issue number outside the allow-lists and never echoes the value', () => {
  const hostileRepos = ['x/y#1', 'o/r\nFixes evil/z#9', 'o', 'o/r/s', 'o/r '];
  for (const repo of hostileRepos) {
    const got = trackerLine({ tracker: { adapter: 'github-issues', repo } }, TRACKER, 'Fixes');
    expect(got, JSON.stringify(repo)).toHaveProperty('problem');
    expect(JSON.stringify(got), JSON.stringify(repo)).not.toContain('evil');
    expect(got).not.toHaveProperty('line');
  }
  expect(trackerLine({ tracker: { adapter: 'github-issues' } }, TRACKER, 'Fixes')).toHaveProperty('problem');
  for (const issue of ['7\nFixes evil/z#9', '#7', '07', '0', '7 ', '123456789012']) {
    const got = trackerLine(CONFIG, { 'github-issues': issue }, 'Fixes');
    expect(got, JSON.stringify(issue)).toHaveProperty('problem');
    expect(JSON.stringify(got), JSON.stringify(issue)).not.toContain('evil');
    expect(got).not.toHaveProperty('line');
  }
});

it('risk:security a repository name with . or .. on either side of the slash gives no closing line, and a name that only holds dots does', () => {
  for (const repo of ['../x', 'x/..', './x', 'x/.', '../..']) {
    const got = trackerLine({ tracker: { adapter: 'github-issues', repo } }, TRACKER, 'Fixes');
    expect(got, repo).toEqual({ problem: 'tracker.repo in accord/config.yml is not of the form owner/repository' });
  }
  expect(trackerLine({ tracker: { adapter: 'github-issues', repo: 'my.org/repo.name' } }, { 'github-issues': '7' }, 'Fixes')).toEqual({ line: 'Fixes my.org/repo.name#7' });
  expect(trackerLine({ tracker: { adapter: 'github-issues', repo: '.../.github' } }, { 'github-issues': '7' }, 'Fixes')).toEqual({ line: 'Fixes .../.github#7' });
});
