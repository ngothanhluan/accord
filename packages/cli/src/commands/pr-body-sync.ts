// GitHub #523 (item 3): the one place accord sends a pull request body back to GitHub for the marked block. `accord pr --update` and the regeneration of `accord pr wait` both come through `syncBody`: the body is read,
// the caller makes the next body from it, the body is read again just before it is sent and nothing is sent when it changed meanwhile (a person or a bot edited it), the send is armed to put the body read back when it fails,
// and every failure is one line. The temp files live in the git path of this checkout and are removed at the end. No ticket, record or ref is written.
import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { UsageError } from '../load/fs.js';
import { ghFirstLine, ghRun } from '../load/gh.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { git } from './worktree.js';

/** What happened to the body: sent, left as it was (the next body equals the one read), refused by the caller, or not sent because `gh` failed or the body changed while it was read. `why` is one line. */
export type Synced = { kind: 'sent' } | { kind: 'same' } | { kind: 'refused'; why: string } | { kind: 'failed'; why: string };

/**
 * Read the body of pull request `pr` (of repository `ghRepo`, or this one), give it to `next` and send what `next` returns with `gh pr edit --body-file`. `next` answers `{ body }` or `{ refused }`; a refusal touches nothing.
 * The body is read again just before the send: when it differs from the first read nothing is sent. The send is armed to put the first read back when it throws (a client timeout can follow a send GitHub applied), but only after reading the body again: an edit made since, by a person or a bot, is left. The temp files carry the process id, so two commands at once do not share them.
 * A failure of `gh` is `{ kind: 'failed' }` with the first line of what it said, through the display filter; a `UsageError` thrown by `next` is the caller's and passes up unchanged.
 */
export function syncBody(ctx: CommandContext, pr: number, ghRepo: string | undefined, next: (body: string) => { body: string } | { refused: string }): Synced {
  const files: string[] = [];
  let restore: (() => string) | undefined;
  const readBody = (): string => {
    const body = (JSON.parse(ghRun(ctx.root, ['pr', 'view', String(pr), '--json', 'body'], ctx.env, ghRepo)) as { body?: unknown }).body;
    if (typeof body !== 'string') throw new Error('gh printed no body');
    return body;
  };
  try {
    const was = readBody();
    const made = next(was);
    if ('refused' in made) return { kind: 'refused', why: made.refused };
    if (made.body === was) return { kind: 'same' };
    const place = (name: string, text: string): string => {
      const file = resolve(ctx.root, git(ctx.root, ['rev-parse', '--git-path', `accord-body-${pr}-${process.pid}-${name}.md`]).trim());
      files.push(file);
      writeFileSync(file, text);
      return file;
    };
    const whole = place('was', was);
    const fresh = place('new', made.body);
    const send = (file: string): void => void ghRun(ctx.root, ['pr', 'edit', String(pr), '--body-file', file], ctx.env, ghRepo);
    // an edit made since the first read is never overwritten
    if (readBody() !== was) return { kind: 'failed', why: 'its body changed while it was being read, so it was not touched' };
    // a send can fail before GitHub applied it or after: the body read goes back only while the body is still the one read or the one sent, never over an edit someone made since
    restore = () => {
      const now = readBody();
      if (now !== was && now !== made.body) return '; the body now holds an edit made since, so the body that was read was not sent back: check it on GitHub';
      send(whole);
      return '; the body that was read was sent back';
    };
    send(fresh);
    restore = undefined;
    return { kind: 'sent' };
  } catch (err) {
    // a usage error comes from `next`, the caller's own check (a reply file that cannot be read, a claims file that is missing): nothing was sent, and it is the caller's to report with its own exit code
    if (err instanceof UsageError) throw err;
    let why = shown(ghFirstLine(err));
    if (restore !== undefined) {
      try {
        why += restore();
      } catch {
        why += '; the body may be left half changed: check it on GitHub';
      }
    }
    return { kind: 'failed', why };
  } finally {
    for (const f of files) rmSync(f, { force: true });
  }
}
