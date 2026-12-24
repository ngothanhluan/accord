// An upgrade moves the pin and nothing else in the config: comments, key order, CRLF line ends and an unset `hook_mode` stay, so a repository that starts in full
// or quiet starts the same way after it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { QUIET_LINE } from '../src/commands/hook-early.js';
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { heldCommit } from './helpers/upgrade.js';
import { copyClone, makeTemplate } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

const CONFIG = 'accord/config.yml';
const v = pkg.version;

let tpl: Clone;
let other: string;
const clones: Clone[] = [];

beforeAll(() => {
  tpl = makeTemplate();
  other = tpl.otherClone();
  gitRun(other, 'config', 'gc.auto', '0');
}, 120_000);
afterEach(() => {
  for (const c of clones.splice(0)) c.cleanupAll();
});
afterAll(() => tpl.cleanupAll());

/** A clone whose default branch holds a CRLF config with comments, a pin older than this accord and `extra` as its last lines; upgraded and checked out. */
async function upgraded(extra: string[]): Promise<{ c: Clone; before: string; after: string }> {
  const c = copyClone(tpl, [other]);
  clones.push(c);
  const o = c.others[0]!;
  const kept = readFileSync(join(o, CONFIG), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l !== '' && !l.startsWith('accord:'));
  const lines = ['# the team wrote this comment', ...kept, 'accord: "0.0.9" # moved by accord upgrade', '# and this one', ...extra];
  gitRun(o, 'config', 'core.autocrlf', 'false');
  writeFiles(o, { [CONFIG]: lines.join('\r\n') + '\r\n' });
  commitMsg(o, 'config with comments');
  gitRun(o, 'push', '-q', 'origin', 'main');

  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const sha = heldCommit(c, v);
  const before = c.git('show', `${sha}^:${CONFIG}`);
  const after = c.git('show', `${sha}:${CONFIG}`);
  c.git('-c', 'core.autocrlf=false', 'checkout', '-q', '--detach', sha);
  return { c, before, after };
}

const start = (c: Clone) => run(['hook', 'session-start'], c.root, {}, JSON.stringify({ cwd: c.root, session_id: 's-1', source: 'startup' }));

/** The lines of `after` that differ from `before`, which must have as many. */
function changed(before: string, after: string): string[] {
  const a = before.split('\n');
  const b = after.split('\n');
  expect(b).toHaveLength(a.length);
  return b.filter((l, i) => l !== a[i]);
}

it('risk:regression upgrade changes the accord line of the config and no other, and a repository with no hook_mode still starts in full', async () => {
  const { c, before, after } = await upgraded([]);
  expect(before, 'the config is committed with CRLF').toContain('\r\n');
  expect(changed(before, after)).toEqual([`accord: "${v}" # moved by accord upgrade\r`]);
  expect(after).not.toContain('hook_mode');
  const s = await start(c);
  expect(s.code, s.err).toBe(0);
  expect(s.out).toContain('# accord rules');
});

it('risk:regression upgrade leaves hook_mode quiet as written, and the session start stays quiet', async () => {
  const { c, before, after } = await upgraded(['hook_mode: quiet']);
  expect(changed(before, after)).toEqual([`accord: "${v}" # moved by accord upgrade\r`]);
  const s = await start(c);
  expect(s.code, s.err).toBe(0);
  expect(s.out.startsWith(QUIET_LINE + '\n'), s.out).toBe(true);
  expect(s.out).not.toContain('# accord rules');
});
