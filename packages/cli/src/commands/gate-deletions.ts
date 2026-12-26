// `accord gate deletions`: every ticket a branch deletes that was approved or done at the base and was not dropped there. The generated workflow and verify ask this
// one command. Only git's objects at the base decide what is protected: neither the working tree nor the change's own copy of a ticket is read for it.
import { deletionLine, droppedState, finishedWhy, isProtectedText, SAFE_ID } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { defaultTicketsWithRecords } from '../load/archive-facts.js';
import { catBatch, gitDefaultRef } from '../load/fs.js';
import { runGitSync } from '../load/git-spawn.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';

const TICKETS = 'accord/tickets/';
const ARCHIVE = 'accord/archive/';
const TICKET_FILE = /^accord\/tickets\/([^/]+)\.md$/;

const NONE = 'no approved or done ticket is deleted';
const NOT_LISTED = 'could not list the files this pull request deletes - the check fails rather than let an approved ticket go unchecked';
const NOT_RUN = 'the deletion check was not run: ';

/** A name git writes quoted in the listings of the shell this command replaces, which therefore never found it intact. */
const oddName = (name: string): boolean => [...name].some((ch) => ch === '"' || ch === '\\' || ch < ' ' || ch === '\x7f');

/** git's NUL-separated answer as latin1 text, so any byte of a file name survives and is compared as it is. */
const records = (root: string, args: string[]): string[] =>
  runGitSync(args, { cwd: root, encoding: 'latin1', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((r) => r !== '');

interface Entry {
  mode: string;
  oid: string;
}
type Tree = Map<string, Entry>;

/** Every file of `rev` under `folders`, by path; none when git cannot say, so nothing is then found intact and every deleted ticket counts as unreadable. */
function treeOf(root: string, rev: string, folders: string[]): Tree | undefined {
  try {
    return new Map(
      records(root, ['ls-tree', '-r', '-z', rev, '--', ...folders]).map((record) => {
        const tab = record.indexOf('\t');
        const [mode, , oid] = record.slice(0, tab).split(' ');
        return [record.slice(tab + 1), { mode, oid }];
      }),
    );
  } catch {
    return undefined;
  }
}

/** The files of `tree` under `folder`, each with its mode, object and path below the folder, in git's order. */
const under = (tree: Tree, folder: string): { rel: string; line: string }[] =>
  [...tree].filter(([path]) => path.startsWith(folder)).map(([path, e]) => ({ rel: path.slice(folder.length), line: `${e.mode} ${e.oid} ${path.slice(folder.length)}` }));

/** The archive move of ticket `name`: its file and every file of its folder stand under accord/archive/ with the mode and object they had at the base, no other file does, and nothing is left under accord/tickets/. */
function movedIntact(base: Tree, head: Tree, name: string): boolean {
  const was = base.get(TICKETS + name + '.md');
  const now = head.get(ARCHIVE + name + '.md');
  if (was === undefined || now === undefined || was.oid !== now.oid || was.mode !== now.mode || oddName(name)) return false;
  const before = under(base, TICKETS + name + '/');
  const after = under(head, ARCHIVE + name + '/');
  if ([...before, ...after].some((f) => oddName(f.rel))) return false;
  if (before.map((f) => f.line).join('\0') !== after.map((f) => f.line).join('\0')) return false;
  return under(head, TICKETS + name + '/').length === 0;
}

/** The base as a commit, or why there is none to compare with. */
function baseCommit(root: string, rev: string | undefined): { sha: string } | { why: string } {
  const named = rev ?? gitDefaultRef(root);
  if (named === undefined) return { why: 'no default branch of origin resolves in this repository - fix: git fetch origin, or pass --base <revision>' };
  if (named !== '' && !named.startsWith('-')) {
    try {
      return { sha: runGitSync(['rev-parse', '--verify', '--quiet', named + '^{commit}'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() };
    } catch {
      // said below
    }
  }
  return { why: `git cannot read the base '${shown(named)}'` };
}

/** Exit 0 when no deletion is refused, 1 when one is or the deletions cannot be listed, 2 when there is no base to compare with, so the check did not run. */
export function gateDeletions(ctx: CommandContext, opts: { base?: string }): number {
  const root = ctx.root;
  const base = baseCommit(root, opts.base);
  if ('why' in base) {
    ctx.stderr.write(NOT_RUN + base.why + '\n');
    return 2;
  }
  let deleted: string[];
  try {
    deleted = records(root, ['diff', '-z', '--name-only', '--no-renames', '--diff-filter=D', `${base.sha}...HEAD`]).filter((path) => TICKET_FILE.test(path));
  } catch {
    ctx.stdout.write(NOT_LISTED + '\n');
    return 1;
  }

  const atBase = deleted.length === 0 ? undefined : treeOf(root, base.sha, [TICKETS]);
  // a ticket git lists as deleted since the branch started and the base no longer holds was deleted there too: nothing is left to protect
  const present = atBase === undefined ? deleted : deleted.filter((path) => atBase.has(path));
  let texts: (string | undefined)[] = [];
  if (atBase !== undefined && present.length > 0) {
    try {
      texts = catBatch(root, present.map((path) => (atBase.get(path) as Entry).oid), base.sha);
    } catch {
      // every text stays unread, so every one of these tickets counts as protected
    }
  }

  let head: Tree | undefined;
  let tickets: RepoSnapshot | undefined;
  /** Whether ticket `id` was finished at the base, by the rule `accord archive` picks its tickets by; any doubt is no. */
  const finished = (id: string): boolean => {
    if (!SAFE_ID.test(id)) return false;
    try {
      tickets ??= defaultTicketsWithRecords(root, base.sha);
      return finishedWhy(tickets, id) !== undefined;
    } catch {
      return false;
    }
  };

  let refused = 0;
  present.forEach((path, i) => {
    const text = texts[i];
    if (text !== undefined && !isProtectedText(text)) return;
    const name = (TICKET_FILE.exec(path) as RegExpExecArray)[1];
    const id = Buffer.from(name, 'latin1').toString('utf8');
    head ??= treeOf(root, 'HEAD', [TICKETS, ARCHIVE]) ?? new Map();
    if (atBase !== undefined && movedIntact(atBase, head, name) && finished(id)) return;
    const state = text === undefined ? 'not-dropped' : droppedState(text);
    if (state === 'dropped') return;
    refused++;
    ctx.stdout.write(deletionLine(shown(id), state) + '\n');
  });
  if (refused > 0) return 1;
  ctx.stdout.write(NONE + '\n');
  return 0;
}
