// Item 28: `accord gate done` reports one missing citation on a `@ui` owner-check pass block once, as gate.ui-evidence-missing, and not also as gate.evidence-unresolved. Real git in a temporary sandbox,
// from the 0.23.0 release (mocked below), as ui-evidence-gate.test.ts has it.
import { afterEach, expect, it, vi } from 'vitest';
import { LANE_BODY, laneTicket, pinned } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.23.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const BODY = LANE_BODY.replace('@ac-1 @test:export#writes-csv', '@ac-1 @ui');

function sandbox(): string {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, {
    'accord/config.yml': pinned('0.23.0') + 'ui:\n  screenshots: "npm run shots -- {dir}"\n',
    'accord/tickets/T-1.md': laneTicket('T-1', { body: BODY }).replace('ui: false', 'ui: true'),
    'src/export.ts': 'export const write = 1;\n',
  });
  const sha = commitMsg(repo, 'base').slice(0, 12);
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  const block = ['---', 'ticket: "T-1"', `commit: "${sha}"`, 'reviewed_on: "2026-11-28"', '---', '', '## @ac-1 export writes a csv', '', 'Result: pass', 'Tier: owner check', 'Owner: "looks right"', 'Evidence: it looked right', ''];
  writeFiles(repo, { 'accord/tickets/T-1/verification.md': block.join('\n') });
  return repo;
}

interface Found { rule: string; level: string; line?: number; reason: string }

it('risk:regression gate done names the missing citation of a ui owner-check block once and exits 1 (item 28)', async () => {
  const repo = sandbox();
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  const found = (JSON.parse(r.out).findings as Found[]).filter((f) => f.line === 7);
  expect(r.code).toBe(1);
  expect(found.map((f) => f.rule)).toEqual(['gate.ui-evidence-missing']);
  expect(found[0].reason).toContain('cites a repository path');
}, 180_000);
