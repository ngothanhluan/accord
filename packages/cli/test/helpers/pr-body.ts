// Shared by pr-update.test.ts and pr-wait-block.test.ts: a lane M ticket on a branch cut from a default branch, the body of an open pull request made from the body `accord pr` writes, and a fake `gh` for one
// pull request. The tests intercept `node:child_process` themselves (vi.mock is hoisted per file) and hand `gh.answer` the function `fakePull` returns.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { claimsHash, claimsOf } from '@accord-dev/accord-core';
import { expect } from 'vitest';
import { CONFIG } from '../../../../test/helpers/lane.js';
import { commitAll, commitMsg, gitRun, makeLaneRepo, run, writeFiles } from './repo.js';

export const TEMPLATE = '.github/pull_request_template.md';
export const OLD = 'a'.repeat(40);
export const PROSE = "The writer quotes commas.\nA reviewer's added line.\n";
export const bodyFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.md');
export const claimsFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.claims.md');
export const checkFile = (repo: string): string => join(repo, '.git', 'accord-pr-T-1.check');
export const headOf = (repo: string): string => gitRun(repo, 'rev-parse', 'HEAD').trim();

/** A lane M ticket T-1 on `t/T-1` cut from a default branch (`origin/main`); the template holds one section accord cannot fill. `extra` adds files to the base commit. */
export function branch(dirs: string[], extra: Record<string, string> = {}): string {
  const repo = makeLaneRepo({ 'accord/config.yml': CONFIG, [TEMPLATE]: ['## Description', '', '## Rollout notes', ''].join('\n'), ...extra });
  dirs.push(repo);
  const base = commitAll(repo);
  gitRun(repo, 'update-ref', 'refs/remotes/origin/main', base);
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  writeFiles(repo, { 'src/export.ts': 'export const write = 2;\n' });
  commitMsg(repo, 'feat: the csv writer');
  return repo;
}

/** `branch` in a repository with no pull request template: the body `accord pr` writes is today's commit list, so no section of it is the session's. The template's removal is ruled in the ledger. */
export function noTemplate(dirs: string[]): string {
  const repo = branch(dirs);
  gitRun(repo, 'rm', '-q', TEMPLATE);
  writeFiles(repo, { 'accord/tickets/T-1/ledger.md': `# Ledger\n\n## Rulings\n- Ruling: \`${TEMPLATE}\` removed — the sandbox has no template — none, a test fixture\n` });
  commitMsg(repo, 'chore: no pull request template');
  return repo;
}

/** The body an open pull request holds: the body `accord pr T-1` wrote, its block made from `OLD`, the session's prose under `## Rollout notes` and a reviewer's own line below it. */
export async function liveBody(repo: string): Promise<string> {
  const first = await run(['pr', 'T-1'], repo);
  expect(first.code, first.out + first.err).toBe(0);
  return readFileSync(bodyFile(repo), 'utf8').replace(/head=[0-9a-f]{40}/, `head=${OLD}`).replace('## Rollout notes\n', `## Rollout notes\n${PROSE}`);
}

/** A judge's reply file in the git directory of `repo`: it begins with the hash and head lines of the claims file the judge read, as that file asks, then `lines`. Its path. */
export function judgeReply(repo: string, lines: string[], name = 'judge-reply.md'): string {
  const claims = readFileSync(claimsFile(repo), 'utf8');
  const named = [/^hash: [0-9a-f]{16}$/m, /^head: [0-9a-f]{40,64}$/m].map((r) => r.exec(claims)?.[0]).filter((l): l is string => l !== undefined);
  const file = join(repo, '.git', name);
  writeFileSync(file, [...named, ...lines, ''].join('\n'));
  return file;
}

/** The check record of the session's prose of `body` at `head` as `accord pr --update` reads it (the lines under `## Rollout notes`, the one section the template leaves to the session), as a passed check leaves it. */
export function recordCheck(repo: string, body: string, head: string): void {
  writeFileSync(checkFile(repo), JSON.stringify({ hash: claimsHash(claimsOf(body, readFileSync(join(repo, '.git', 'accord-pr-T-1.generated.md'), 'utf8'), [], ['Rollout notes'])), head }) + '\n');
}

export interface Pull {
  /** The pull request's head commit. */
  head: string;
  base?: string;
  state?: string;
  /** The branch the pull request is of: `t/T-1` unless given. */
  branch?: string;
  number?: number;
  /** The bodies `gh pr view --json body` answers in turn; the last one stays. */
  bodies: string[];
  /** The `pr edit --body-file` calls that fail before the one that works. */
  failures?: number;
  /** Fields laid over the answer of each full `gh pr view` in turn (`{ state: 'MERGED' }`); the last one stays. */
  views?: Record<string, unknown>[];
}

/** A fake `gh` for open pull requests: `answer` is what the test hands its interception, `sent` the file text of every `pr edit --body-file` (read when the call was made), `calls` every argv `answer` saw. */
export function fakePull(p: Pull | Pull[]): { answer: (args: string[]) => string | Error; sent: string[]; calls: string[][]; edits: () => string[][] } {
  const list = (Array.isArray(p) ? p : [p]).map((x) => ({ ...x, bodies: [...x.bodies], failures: x.failures ?? 0, views: [...(x.views ?? [{}])], number: x.number ?? 7, branch: x.branch ?? 't/T-1' }));
  const sent: string[] = [];
  const calls: string[][] = [];
  const answer = (args: string[]): string | Error => {
    calls.push(args);
    if (args[0] === 'api' && args[1] === 'user') return 'me\n';
    if (args[0] === 'api') return '';
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args[args.indexOf('--head') + 1];
      return JSON.stringify(
        list.filter((x) => x.branch === head).map((x) => ({ number: x.number, state: x.state ?? 'OPEN', isDraft: true, baseRefName: x.base ?? 'main', headRefName: x.branch, url: `https://github.com/o/r/pull/${x.number}` })),
      );
    }
    const mine = list.find((x) => String(x.number) === args[2]);
    if (args[0] === 'pr' && args[1] === 'view' && mine !== undefined) {
      if (args[args.indexOf('--json') + 1] === 'body') return JSON.stringify({ body: mine.bodies.length > 1 ? mine.bodies.shift() : mine.bodies[0] });
      const over = mine.views.length > 1 ? (mine.views.shift() as Record<string, unknown>) : mine.views[0];
      return JSON.stringify({
        number: mine.number,
        state: mine.state ?? 'OPEN',
        isDraft: true,
        mergedAt: null,
        commits: [{ committedDate: '2026-11-25T14:00:00Z' }],
        headRefOid: mine.head,
        body: mine.bodies[0],
        baseRefName: mine.base ?? 'main',
        headRefName: mine.branch,
        ...over,
      });
    }
    if (args[0] === 'pr' && args[1] === 'edit' && mine !== undefined) {
      if (!args.includes('--body-file')) return '';
      sent.push(readFileSync(args[args.indexOf('--body-file') + 1], 'utf8'));
      if (mine.failures > 0) {
        mine.failures -= 1;
        return new Error('HTTP 502: bad gateway\nsecond line');
      }
      return '';
    }
    return '';
  };
  return { answer, sent, calls, edits: () => calls.filter((a) => a[0] === 'pr' && a[1] === 'edit') };
}
