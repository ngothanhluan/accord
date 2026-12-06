// The setup steps the dashboard names: pure core, facts in and bracket texts out. Nothing is read here.
import { expect, it } from 'vitest';
import { setupSteps, trackerMcpMissing } from '../src/index.js';

it('risk:regression an untrusted script gives the trust step and nothing missing gives none (D-04)', () => {
  expect(setupSteps({ untrusted: ['pr.command'], listed: true })).toEqual(['set up: accord trust']);
  expect(setupSteps({ untrusted: [], listed: true })).toEqual([]);
  expect(setupSteps({ untrusted: [] })).toEqual([]);
});

it('risk:regression the tracker server is missing only when the session named its servers and none is the tracker\'s (D-04, R27)', () => {
  expect(trackerMcpMissing('linear', ['github'])).toBe(true);
  expect(trackerMcpMissing('linear', [])).toBe(true);
  expect(trackerMcpMissing('linear', ['claude_ai_Linear'])).toBe(false);
  expect(trackerMcpMissing('jira', ['atlassian'])).toBe(false);
  expect(trackerMcpMissing('jira', ['claude_ai_Atlassian'])).toBe(false);
  expect(trackerMcpMissing('jira', ['linear'])).toBe(true);
  expect(trackerMcpMissing('github-issues', ['github'])).toBe(false);
  expect(trackerMcpMissing('github-issues', ['linear', 'atlassian'])).toBe(true);
  expect(trackerMcpMissing('linear', undefined)).toBe(false);
  expect(trackerMcpMissing('none', [])).toBe(false);
  expect(trackerMcpMissing('script', [])).toBe(false);
  expect(trackerMcpMissing(undefined, [])).toBe(false);
  expect(trackerMcpMissing('constructor', [])).toBe(false);
});

it('risk:regression the steps come in a fixed order and name the tracker (D-04)', () => {
  const all = { untrusted: ['git.sync'], listed: false, mcpServers: ['github'] };
  expect(setupSteps({ ...all, adapter: 'linear' })).toEqual(['set up: the Linear MCP server', 'set up: accord trust', 'set up: your people entry, asked at your first ticket']);
  expect(setupSteps({ ...all, adapter: 'jira' })[0]).toBe('set up: the Jira MCP server');
  expect(setupSteps({ ...all, adapter: 'github-issues', mcpServers: [] })[0]).toBe('set up: the GitHub MCP server');
  expect(setupSteps({ ...all, adapter: 'none' })).toEqual(['set up: accord trust', 'set up: your people entry, asked at your first ticket']);
  expect(setupSteps({ untrusted: [], listed: true, adapter: 'linear', mcpServers: ['linear'] })).toEqual([]);
});
