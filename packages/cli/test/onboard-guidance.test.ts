// The typed dashboard names the setup this machine lacks (a script not yet trusted, a missing people entry, the tracker's MCP server) on its actions line, and says nothing when nothing is
// missing. Real files in tmp sandboxes; the guidance is text only, so the JSON and the quiet session-start hook stay as they were.
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitAll, gitRun, makeLaneRepo, run, trustAllow } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const TEAM = '  [team settings: /accord-config]';

/** A committed sandbox whose config is CONFIG with `extra` after it (or with `swap` replacing a line of it), and its git identity set. */
function sandbox(extra = '', swap?: [string, string], email = 'an@example.com'): string {
  const base = swap === undefined ? CONFIG : CONFIG.replace(swap[0], swap[1]);
  const repo = makeLaneRepo({ 'accord/config.yml': base + extra });
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', email);
  commitAll(repo);
  return repo;
}

/** The last non-empty line of the typed dashboard: the actions line. */
async function actions(repo: string, ...flags: string[]): Promise<string> {
  const res = await run(['dashboard', '--no-fetch', ...flags], repo);
  expect(res.code, res.err).toBe(0);
  return res.out.split('\n').filter((l) => l !== '').pop() as string;
}

it('risk:regression an untrusted pr.command puts the trust step on the actions line and the line is as before once it is allowed (D-04, R28)', async () => {
  const plain = await actions(sandbox());
  expect(plain.startsWith('-> ')).toBe(true);
  expect(plain).not.toContain('[set up:');
  const repo = sandbox('pr:\n  command: node pr.mjs\n');
  expect(await actions(repo)).toBe(plain + '  [set up: accord trust]' + TEAM);
  expect((await trustAllow(repo, ['pr.command'])).code).toBe(0);
  expect(await actions(repo)).toBe(plain);
});

it('risk:regression a sandbox that declares no script prints the actions line unchanged (D-04)', async () => {
  const line = await actions(sandbox());
  expect(line).not.toContain('team settings');
  expect(line).not.toContain('[set up:');
});

const LINEAR: [string, string] = ['  adapter: none', '  adapter: linear'];
const OFFER = '  [set up: the Linear MCP server]' + TEAM;

it('risk:regression a tracker with no MCP server in the session is named, and a session that has it or did not say is not (D-04, R27)', async () => {
  const repo = sandbox('', LINEAR);
  const plain = await actions(sandbox());
  expect(await actions(repo, '--mcp-servers', 'github')).toBe(plain + OFFER);
  expect(await actions(repo, '--mcp-servers', 'none')).toBe(plain + OFFER);
  expect(await actions(repo, '--mcp-servers', 'github,claude_ai_Linear')).toBe(plain);
  expect(await actions(repo, '--mcp-servers', 'LINEAR')).toBe(plain);
  expect(await actions(repo)).toBe(plain);
  const none = sandbox();
  expect(await actions(none, '--mcp-servers', 'none')).toBe(plain);
});

it('risk:regression a git email missing from people puts the people entry on the line, whatever the case of the letters (D-04)', async () => {
  const plain = await actions(sandbox());
  const absent = sandbox('people:\n  other@example.com: AB\n');
  expect(await actions(absent)).toBe(plain + '  [set up: your people entry, asked at your first ticket]' + TEAM);
  const listed = sandbox('people:\n  AN@Example.COM: AN\n');
  expect(await actions(listed)).toBe(plain);
});

it('risk:security a hostile --mcp-servers value exits 2 naming the flag and its form, and no name is printed (D-04, T-13-34)', async () => {
  const repo = sandbox('', LINEAR);
  for (const bad of ['a,b;rm -rf', 'x\ny', '', 'a,,b', 'x'.repeat(65)]) {
    const res = await run(['dashboard', '--no-fetch', '--mcp-servers', bad], repo);
    expect(res.code, JSON.stringify(bad)).toBe(2);
    expect(res.err).toContain('--mcp-servers');
    expect(res.err).toContain('comma-separated');
    expect(res.err).not.toContain('rm -rf');
    expect(res.out).toBe('');
  }
});

it('risk:regression the JSON and the quiet session-start hook say nothing of setup, and nothing is stored (D-04, R29)', async () => {
  const repo = sandbox('pr:\n  command: node pr.mjs\npeople:\n  other@example.com: AB\nhook_mode: quiet\n', LINEAR);
  const json = await run(['dashboard', '--no-fetch', '--json', '--mcp-servers', 'github'], repo);
  expect(json.code, json.err).toBe(0);
  expect(json.out).not.toContain('set up');
  expect(json.out).not.toContain('team settings');
  expect(Object.keys(JSON.parse(json.out) as Record<string, unknown>)).not.toContain('setup');
  const hook = await run(['hook', 'session-start'], repo, {}, JSON.stringify({ cwd: repo, session_id: 's-1', source: 'startup' }));
  expect(hook.code, hook.err).toBe(0);
  expect(hook.out).not.toContain('[set up:');
  expect(gitRun(repo, 'status', '--porcelain')).toBe('');
});
