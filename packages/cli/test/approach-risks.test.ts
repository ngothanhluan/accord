// GitHub #521 (last item): an approach finding the approach critic left open or unverified needs the owner's accept, one by one, in the ledger's `## Owner decisions` before `accord approve` writes
// approved_hash, for a ticket claimed at or after APPROACH_ACCEPT_FROM (0.34.0, mocked below as the running release). Real git in temporary sandboxes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { APPROACH_ACCEPT_FROM } from '@accord-dev/accord-core';
import { cleanup, commitAll, commitMsg, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { CONFIG } from '../../../test/helpers/lane.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const APPROACH = join('accord', 'tickets', 'T-1', 'approach-review.md');
const LEDGER = 'accord/tickets/T-1/ledger.md';
const TICKET = join('accord', 'tickets', 'T-1.md');
const pinned = (v: string): string => CONFIG.replace(/accord: "[^"]*"/, `accord: "${v}"`);
const rec = (...rounds: string[]): string => 'Round record: 2\n\n' + rounds.join('');
const r = (n: number, mode: string, ...lines: string[]): string => '## Round ' + n + ' (' + mode + ')\n\n' + lines.join('\n') + '\n\n';
const accept = (words = 'yes, the retry can double-send; the receiver de-duplicates', at = '1.2'): string => `## Owner decisions\n- accepts approach ${at}: "${words}"\n`;

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/** A ticket claimed under `claimPin`, its approach rounds committed after the claim, HEAD back on the running version's pin. */
function claimed(claimPin: string, record: string, ledger?: string): string {
  const repo = makeLaneRepo();
  dirs.push(repo);
  writeFiles(repo, { 'accord/config.yml': pinned(claimPin) });
  commitMsg(repo, 'claim: T-1');
  writeFiles(repo, { 'accord/config.yml': CONFIG, [APPROACH]: record, ...(ledger === undefined ? {} : { [LEDGER]: ledger }), 'notes.txt': 'work after the claim\n' });
  commitAll(repo, 'T-1 approach rounds');
  return repo;
}

const SHOULD = '2. Should — the retry can double-send — open';
const SHOULD_LINE = `- accepts approach 1.2: "<the owner's words>"`;

it('risk:regression accord approve refuses an open approach Should the owner has not accepted, prints the line to write, and approves once the ledger holds it (#521)', async () => {
  const repo = claimed(APPROACH_ACCEPT_FROM, rec(r(1, 'whole', '1. Must — the cache has no bound — fixed', SHOULD)));
  const before = readFileSync(join(repo, TICKET));
  const refused = await run(['approve', 'T-1'], repo);
  expect(refused.err).toBe('');
  expect(refused.code).toBe(1);
  expect(refused.out.startsWith('refused: T-1 has approach findings the critic left open that the owner has not accepted one by one')).toBe(true);
  expect(refused.out).toContain('Owner accept needed:');
  expect(refused.out).toContain(SHOULD);
  expect(refused.out).toContain(SHOULD_LINE);
  expect(refused.out).not.toContain('cache has no bound');
  expect(readFileSync(join(repo, TICKET)).equals(before)).toBe(true);
  expect(readFileSync(join(repo, TICKET), 'utf8')).not.toContain('approved_hash');

  writeFiles(repo, { [LEDGER]: accept() });
  commitAll(repo, 'the owner accepts 1.2');
  const approved = await run(['approve', 'T-1'], repo);
  expect(approved.err).toBe('');
  expect(approved.code).toBe(0);
  expect(readFileSync(join(repo, TICKET), 'utf8')).toContain('approved_hash');
}, 120_000);
