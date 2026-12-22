// Shared by pr-update-fills.test.ts and gh-repo-env.test.ts: a lane M ticket whose pull request body was written by `accord pr` before verify filled its evidence lines, then verified.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { LANE_BODY, laneTicket } from '../../../../test/helpers/lane.js';
import { bodyFile, branch as branchOf, OLD } from './pr-body.js';
import { commitMsg, run, writeFiles } from './repo.js';

export const FILLS_TEMPLATE = ['## Description', '', '## Test plan', '', '## Rollout notes', ''].join('\n');
// the first scenario carries a test tag, the second has neither a tag nor a verification block until verify writes one
const TICKET = laneTicket('T-1', { body: LANE_BODY.replace('@test:export#writes-csv', '@test:cart-coupon').replace('@ac-2 @test:export#escapes-commas', '@ac-2') });
const verification = (result: string): string => ['---', 'ticket: T-1', 'commit: abc1234', 'reviewed_on: 2026-11-20', '---', '', '## @ac-2 commas are escaped', `Result: ${result}`, 'Evidence: ran it', ''].join('\n');
export const generatedFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.generated.md');

/** A lane M ticket on `t/T-1` whose pull request body was written by `accord pr` (with `before` as its verification, none when undefined) and then verified as `after`: the sandbox and the body as the open pull request holds it. */
export async function opened(dirs: string[], before: string | undefined, after: string): Promise<{ repo: string; created: string }> {
  const repo = branchOf(dirs, { '.github/pull_request_template.md': FILLS_TEMPLATE, 'accord/tickets/T-1.md': TICKET, ...(before === undefined ? {} : { 'accord/tickets/T-1/verification.md': verification(before) }) });
  const made = await run(['pr', 'T-1'], repo);
  expect(made.code, made.out + made.err).toBe(0);
  const created = readFileSync(bodyFile(repo), 'utf8').replace(/head=[0-9a-f]{40}/, `head=${OLD}`);
  writeFiles(repo, { 'accord/tickets/T-1/verification.md': verification(after) });
  commitMsg(repo, 'docs: verified');
  return { repo, created };
}

/** The body of `created` as a teammate leaves it when the Description heading is deleted on GitHub: the template's sections can no longer be placed. */
export const withoutDescription = (created: string): string => created.replace('## Description\n', '');
