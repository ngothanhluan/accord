// The link to a ticket's tracker issue, built from the key the ticket stores and the config. Pure core: no file is read here.
import { expect, it } from 'vitest';
import { ISSUE_LINK_MAX, issueLink } from '../src/index.js';

const GITHUB = { tracker: { adapter: 'github-issues' as const, repo: 'o/r' } };
const JIRA = { tracker: { adapter: 'jira' as const, url: 'https://acme.atlassian.net' } };
const LINEAR = { tracker: { adapter: 'linear' as const, url: 'https://linear.app/acme' } };
const PRINTABLE = /^[\x20-\x7e]*$/;

it('risk:regression issueLink builds the link of each adapter from the stored key', () => {
  expect(issueLink(GITHUB, { 'github-issues': '7' }, 'T-1')).toBe('https://github.com/o/r/issues/7');
  expect(issueLink(JIRA, { jira: 'ABC-1' }, 'T-1')).toBe('https://acme.atlassian.net/browse/ABC-1');
  expect(issueLink(LINEAR, { linear: 'ENG-123' }, 'T-1')).toBe('https://linear.app/acme/issue/ENG-123');
});

it('risk:regression a trailing slash of the url is not doubled, Linear without a url and the adapters none and script give no link', () => {
  expect(issueLink({ tracker: { adapter: 'jira', url: 'https://acme.atlassian.net/' } }, { jira: 'ABC-1' }, 'T-1')).toBe('https://acme.atlassian.net/browse/ABC-1');
  expect(issueLink({ tracker: { adapter: 'linear', url: 'https://linear.app/acme/' } }, { linear: 'ENG-1' }, 'T-1')).toBe('https://linear.app/acme/issue/ENG-1');
  expect(issueLink({ tracker: { adapter: 'linear' } }, { linear: 'ENG-123' }, 'T-1')).toBeUndefined();
  expect(issueLink({ tracker: { adapter: 'jira' } }, { jira: 'ABC-1' }, 'T-1')).toBeUndefined();
  for (const adapter of ['none', 'script'] as const) {
    expect(issueLink({ tracker: { adapter, url: 'https://acme.atlassian.net', repo: 'o/r' } }, { jira: 'ABC-1', linear: 'ENG-1', 'github-issues': '7' }, 'T-1'), adapter).toBeUndefined();
  }
  expect(issueLink(undefined, { jira: 'ABC-1' }, 'T-1')).toBeUndefined();
  expect(issueLink(JIRA, undefined, 'T-1')).toBeUndefined();
  expect(issueLink(JIRA, { linear: 'ENG-1' }, 'T-1')).toBeUndefined();
});

it('risk:regression under ids.mode tracker the ticket id is the key, and a legacy id takes its stored value', () => {
  const mode = { ...JIRA, ids: { mode: 'tracker' as const } };
  expect(issueLink(mode, undefined, 'ABC-7')).toBe('https://acme.atlassian.net/browse/ABC-7');
  expect(issueLink(mode, { jira: 'ABC-1' }, 'ABC-7')).toBe('https://acme.atlassian.net/browse/ABC-7');
  expect(issueLink({ ...mode, legacy_ids: ['T-1'] }, { jira: 'ABC-1' }, 'T-1')).toBe('https://acme.atlassian.net/browse/ABC-1');
  expect(issueLink({ ...mode, legacy_ids: ['T-1'] }, undefined, 'T-1')).toBeUndefined();
  expect(issueLink({ ...mode, ids: { mode: 'tracker' as const, projects: ['OPS'] } }, undefined, 'ABC-7')).toBeUndefined();
  expect(issueLink({ ...LINEAR, ids: { mode: 'tracker' as const } }, undefined, 'ENG-9')).toBe('https://linear.app/acme/issue/ENG-9');
});

it('risk:security a repository, number, key or url outside its allow-list gives no link', () => {
  for (const repo of ['o/r\nx', 'o', 'o/r/x', 'o/r#1', '../..', 'o/..', './r', 'o r/x']) {
    expect(issueLink({ tracker: { adapter: 'github-issues', repo } }, { 'github-issues': '7' }, 'T-1'), JSON.stringify(repo)).toBeUndefined();
  }
  for (const n of ['07', '0', '7 ', ' 7', '7\nx', '#7', '12345678901', '4a', '-1']) {
    expect(issueLink(GITHUB, { 'github-issues': n }, 'T-1'), JSON.stringify(n)).toBeUndefined();
  }
  for (const key of ['eng-1', 'ENG-1 ', ' ENG-1', 'ENG-1\nx', 'ENG-0', 'ENG-1/../x', 'ENG-1?x', '$(id)-1']) {
    expect(issueLink(LINEAR, { linear: key }, 'T-1'), JSON.stringify(key)).toBeUndefined();
    expect(issueLink(JIRA, { jira: key }, 'T-1'), JSON.stringify(key)).toBeUndefined();
  }
  for (const url of ['http://acme.atlassian.net', 'https://a b', 'https://acme.atlassian.net/x?y=1', 'https://acme.atlassian.net/x#y', 'https://user@acme.atlassian.net', 'javascript:alert(1)', 'https://', '']) {
    expect(issueLink({ tracker: { adapter: 'jira', url } }, { jira: 'ABC-1' }, 'T-1'), JSON.stringify(url)).toBeUndefined();
  }
});

it('risk:security a link over ISSUE_LINK_MAX characters or holding a character outside printable ASCII gives no link', () => {
  expect(ISSUE_LINK_MAX).toBe(200);
  const suffix = '/browse/ABC-1';
  const exact = 'https://' + 'a'.repeat(ISSUE_LINK_MAX - 'https://'.length - suffix.length);
  expect(issueLink({ tracker: { adapter: 'jira', url: exact } }, { jira: 'ABC-1' }, 'T-1')).toHaveLength(ISSUE_LINK_MAX);
  expect(issueLink({ tracker: { adapter: 'jira', url: exact + 'a' } }, { jira: 'ABC-1' }, 'T-1')).toBeUndefined();
  expect(issueLink({ tracker: { adapter: 'jira', url: 'https://acmé.atlassian.net' } }, { jira: 'ABC-1' }, 'T-1')).toBeUndefined();
  expect(issueLink({ tracker: { adapter: 'jira', url: 'https://acme.atlassian.net/\u001b[31m' } }, { jira: 'ABC-1' }, 'T-1')).toBeUndefined();
  for (const link of [issueLink(GITHUB, { 'github-issues': '7' }, 'T-1'), issueLink(JIRA, { jira: 'ABC-1' }, 'T-1'), issueLink(LINEAR, { linear: 'ENG-1' }, 'T-1')]) {
    expect(link).toMatch(PRINTABLE);
  }
});

it('risk:security a repository name with . or .. on either side of the slash gives no link, and a name that only holds dots does', () => {
  const link = (repo: string) => issueLink({ tracker: { adapter: 'github-issues', repo } }, { 'github-issues': '7' }, 'T-1');
  for (const repo of ['../x', 'x/..', './x', 'x/.']) expect(link(repo), repo).toBeUndefined();
  expect(link('my.org/repo.name')).toBe('https://github.com/my.org/repo.name/issues/7');
  expect(link('.../.github')).toBe('https://github.com/.../.github/issues/7');
});
