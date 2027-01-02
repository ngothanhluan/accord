// The replies a session holds where its machine is thrown away, in the ticket's ledger under `## Held replies`: one line for a draft, `- held #<n> <key>... <kind> <time> [<commit>] [closed]`, and its text as `> `
// lines; one line for each account a reply was posted under, `- posted #<n> as <login>`; and one for the items whose draft the owner rejected, `- discarded #<n> <key>...`. A draft or a rejection of a pull request of
// another repository names it before the number, `<owner>/<repo>#<n>`. Every line of a draft's text starts with `>`, so no reader of the ledger takes one for a heading, a ruling, a fence or a record of its own.
// The loop of a bot's reviews stands here too, since a lost count would let a paid request pass the cap: one line `- loop #<n> <the loop as JSON>` for each pull request.
// Whoever can push the branch can write here, so every field is checked on the way in. Pure: the host reads and writes the file.
import { normaliseText } from '../load/frontmatter.js';
import { headingKey, scan } from '../load/sections.js';
import { FULL_SHA } from '../model/sha.js';
import type { ReplyKind } from './levels.js';
import { countedLoop } from './loop.js';
import type { PrLoop } from './loop.js';
import { answeredBy, draftMark, heldReply, isLogin, itemKey, prLoop, WORK_HELD_MAX } from './work.js';
import type { HeldReply } from './work.js';

const HEADING = '## Held replies';
const SECTION = 'held replies';
const SKELETON = '# Ledger\n\n## Tasks\n\n## Rulings\n\n## Deferred\n';

/** The pull request an entry is of: its number, after `<owner>/<repo>` when it is one of another repository. */
const PULL = String.raw`([A-Za-z0-9][A-Za-z0-9_-]{0,38}/[A-Za-z0-9._-]{1,100})?#([1-9][0-9]{0,8})`;
const HELD = new RegExp(`^- held ${PULL} (.+)$`);
const DISCARDED = new RegExp(`^- discarded ${PULL} (.+)$`);
const POSTED = /^- posted #([1-9][0-9]{0,8}) as (\S+)$/;
const LOOP = new RegExp(`^- loop ${PULL} (.+)$`);
/** What of a loop's JSON could read as Markdown, or end its line for a reader; it stands only inside a string there, where the escape says the same. */
const MARKDOWN = /[<>`\u2028\u2029]/g;
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/;

/** A draft of the ledger: the pull request it answers, and whether that was merged or closed when it was held. */
export interface LedgerDraft extends HeldReply {
  pr: number;
  /** `<owner>/<repo>` of a pull request of another repository, absent for one of this repository. */
  repo?: string;
  closed?: true;
}

/** An item whose draft the owner rejected. */
export interface Dismissed {
  pr: number;
  repo?: string;
  key: string;
}

/** The loop of a pull request's bot reviews. */
export interface LedgerLoop {
  pr: number;
  repo?: string;
  loop: PrLoop;
}

export interface HeldLedger {
  drafts: LedgerDraft[];
  /** One for each pull request, left out when there is none. */
  loops?: LedgerLoop[];
  /** A loop line cannot be read, so a count of rounds may be lost. */
  brokenLoop?: true;
  /** The items whose draft the owner rejected, left out when there is none. */
  dismissed?: Dismissed[];
  /** The accounts replies were posted under. */
  logins: string[];
  /** The entries that cannot be read. They stay in the file. */
  unread: number;
}

/** A draft read, with the file lines it stands on, first and last. */
interface Entry {
  draft: LedgerDraft;
  from: number;
  to: number;
}

interface Open {
  head: string;
  from: number;
  to: number;
  body: string[];
}

function draftOf({ head, body }: Open): LedgerDraft | undefined {
  const m = HELD.exec(head);
  if (m === null) return undefined;
  const words = m[3].split(' ');
  const closed = words.at(-1) === 'closed';
  if (closed) words.pop();
  const commit = FULL_SHA.test(words.at(-1) ?? '') ? words.pop() : undefined;
  const at = words.pop() ?? '';
  const kind = words.pop() as ReplyKind;
  const reply = TIME.test(at) ? heldReply({ keys: words, kind, body: body.join('\n'), ...(commit === undefined ? {} : { commit }), at }) : undefined;
  return reply === undefined ? undefined : { pr: Number(m[2]), ...(m[1] === undefined ? {} : { repo: m[1] }), ...reply, ...(closed ? { closed: true as const } : {}) };
}

/** A `- discarded ` line: the pull request, the keys of the items and its file line. */
interface Rejection {
  pr: number;
  repo?: string;
  keys: string[];
  line: number;
}

/** A `- loop ` line that reads, with its file line. */
interface LoopLine extends LedgerLoop {
  line: number;
}

function loopLine(entry: string, line: number): LoopLine | undefined {
  const m = LOOP.exec(entry);
  if (m === null) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(m[3]);
  } catch {
    return undefined;
  }
  const loop = prLoop(value);
  return loop === undefined ? undefined : { pr: Number(m[2]), ...(m[1] === undefined ? {} : { repo: m[1] }), loop, line };
}

/** Whether two entries are of one pull request: the number and, for another repository, its name in any case. */
const onePull = (a: { pr: number; repo?: string }, b: { pr: number; repo?: string }): boolean => a.pr === b.pr && a.repo?.toLowerCase() === b.repo?.toLowerCase();
const named = ({ pr, repo = '' }: { pr: number; repo?: string }): string => `${repo}#${pr}`;

/** The entries of every `## Held replies` section, so that two left by a merge both count. A line that starts no entry and quotes none is some other writer's and is passed over. */
function read(text: string): { drafts: Entry[]; logins: { login: string; pr: number }[]; rejected: Rejection[]; loops: LoopLine[]; brokenLoop: boolean; unread: number } {
  const { sections, fences } = scan(normaliseText(text), 0);
  const drafts: Entry[] = [];
  const logins: { login: string; pr: number }[] = [];
  const rejected: Rejection[] = [];
  const loops: LoopLine[] = [];
  let brokenLoop = false;
  let unread = 0;
  let open: Open | undefined;
  /** Quoted lines under no entry count once. */
  let stray = false;
  const flush = (): void => {
    if (open === undefined) return;
    const draft = draftOf(open);
    if (draft === undefined || drafts.length === WORK_HELD_MAX) unread++;
    else drafts.push({ draft, from: open.from, to: open.to });
    open = undefined;
  };
  for (const section of sections.filter((s) => headingKey(s.heading) === SECTION)) {
    for (const { line, text: raw } of section.lines) {
      const fenced = fences.some((f) => line >= f.open && line <= f.close);
      if (!fenced && raw.startsWith('>')) {
        if (open !== undefined) {
          open.body.push(raw.startsWith('> ') ? raw.slice(2) : raw.slice(1));
          open.to = line;
        } else if (!stray) {
          unread++;
          stray = true;
        }
        continue;
      }
      flush();
      stray = false;
      if (fenced) continue;
      const entry = raw.trimEnd();
      const posted = POSTED.exec(entry);
      if (entry.startsWith('- held ')) open = { head: entry, from: line, to: line, body: [] };
      else if (posted !== null && isLogin(posted[2])) logins.push({ pr: Number(posted[1]), login: posted[2] });
      else if (entry.startsWith('- posted ')) unread++;
      else if (entry.startsWith('- loop ')) {
        const found = loopLine(entry, line);
        if (found !== undefined) loops.push(found);
        else {
          brokenLoop = true;
          unread++;
        }
      } else if (entry.startsWith('- discarded ')) {
        const m = DISCARDED.exec(entry);
        const keys = m === null ? [] : m[3].split(' ').filter((k) => itemKey(k) !== undefined);
        if (m === null || keys.length === 0) unread++;
        else rejected.push({ pr: Number(m[2]), ...(m[1] === undefined ? {} : { repo: m[1] }), keys, line });
      }
    }
    flush();
    stray = false;
  }
  return { drafts, logins, rejected, loops, brokenLoop, unread };
}

/** One loop for each pull request: where a merge left two lines, the one that counts the most. */
function oneEach(lines: readonly LoopLine[]): LedgerLoop[] {
  const out: LedgerLoop[] = [];
  for (const { pr, repo, loop } of lines) {
    const entry: LedgerLoop = { pr, ...(repo === undefined ? {} : { repo }), loop };
    const at = out.findIndex((other) => onePull(other, entry));
    if (at < 0) out.push(entry);
    else out[at] = { ...out[at], loop: countedLoop(out[at].loop, entry.loop)! };
  }
  return out;
}

export function heldFromLedger(ledgerText: string): HeldLedger {
  const { drafts, logins, rejected, loops, brokenLoop, unread } = read(ledgerText);
  const dismissed = rejected.flatMap((r) => r.keys.map((key) => ({ pr: r.pr, ...(r.repo === undefined ? {} : { repo: r.repo }), key })));
  const counted = oneEach(loops);
  return { drafts: drafts.map((e) => e.draft), logins: [...new Set(logins.map((l) => l.login))], ...(dismissed.length === 0 ? {} : { dismissed }), ...(counted.length === 0 ? {} : { loops: counted }), ...(brokenLoop ? { brokenLoop: true as const } : {}), unread };
}

const entryLines = (d: LedgerDraft): string[] => [
  `- held ${named(d)} ${d.keys.join(' ')} ${d.kind} ${d.at}${d.commit === undefined ? '' : ' ' + d.commit}${d.closed === true ? ' closed' : ''}`,
  ...d.body.split('\n').map((line) => (line === '' ? '>' : '> ' + line)),
];

/** `lines` with `added` as the last lines of the first `## Held replies` section, which is made at the end when there is none. */
function appended(lines: string[], added: string[]): string[] {
  const section = scan(lines.join('\n') + '\n', 0).sections.find((s) => headingKey(s.heading) === SECTION);
  if (section === undefined) return [...lines, '', HEADING, ...added];
  let end = section.lines.at(-1)?.line ?? section.line;
  while (end > section.line && (lines[end - 1] ?? '').trim() === '') end--;
  return [...lines.slice(0, end), ...added, ...lines.slice(end)];
}

/** `lines` without each `## Held replies` section that holds nothing any more, and without the blank line before it. */
function pruned(lines: string[]): string[] {
  const empty = scan(lines.join('\n') + '\n', 0)
    .sections.filter((s) => headingKey(s.heading) === SECTION && s.lines.every((l) => l.text.trim() === ''))
    .reverse();
  const out = [...lines];
  for (const s of empty) {
    const first = s.line > 1 && out[s.line - 2].trim() === '' ? s.line - 2 : s.line - 1;
    out.splice(first, (s.lines.at(-1)?.line ?? s.line) - first);
  }
  return out;
}

export interface HeldChange {
  /** A draft to keep. It takes the place of each draft of its pull request that answers nothing it leaves out. */
  add?: LedgerDraft;
  /** The drafts to take out. */
  gone?: (draft: LedgerDraft) => boolean;
  /** An account a reply was posted under. */
  login?: { pr: number; login: string };
  /** Items whose draft the owner rejected. */
  dismiss?: { pr: number; repo?: string; keys: readonly string[] };
  /** The loop of a pull request as it stands now, in place of its line; without `loop` the line goes. */
  loop?: { pr: number; repo?: string; loop: PrLoop | undefined };
}

/**
 * The ledger with the change made, LF, or undefined when nothing is to be written: the draft is held already, no draft is to go, the account and the rejected items are noted and the loop stands as it is. A draft
 * that is added lifts the rejection of each item it answers. Every other line stays as it is.
 */
export function heldSection(text: string | undefined, { add, gone, login, dismiss, loop }: HeldChange): string | undefined {
  const base = normaliseText(text ?? SKELETON);
  const held = read(base);
  const fresh = add !== undefined && !held.drafts.some(({ draft: d }) => onePull(d, add) && draftMark(d) === draftMark(add)) ? add : undefined;
  const out = held.drafts.filter(({ draft: d }) => gone?.(d) === true || (fresh !== undefined && onePull(d, fresh) && answeredBy(fresh)(d)));
  const noted = login === undefined || !isLogin(login.login) || held.logins.some((l) => l.login === login.login) ? undefined : login;
  const known = new Set(held.rejected.filter((r) => dismiss !== undefined && onePull(r, dismiss)).flatMap((r) => r.keys));
  const rejects = dismiss?.keys.filter((k) => itemKey(k) !== undefined && !known.has(k)) ?? [];
  const drafted = new Set(add?.keys.map((k) => itemKey(k)?.ref));
  const lifted = held.rejected.filter((r) => add !== undefined && onePull(r, add) && r.keys.some((k) => drafted.has(itemKey(k)?.ref)));
  const old = loop === undefined ? [] : held.loops.filter((l) => onePull(l, loop));
  const line = loop?.loop === undefined ? undefined : `- loop ${named(loop)} ${JSON.stringify(loop.loop).replace(MARKDOWN, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))}`;
  const moved = loop !== undefined && !(old.length === 0 && line === undefined) && !(old.length === 1 && base.split('\n')[old[0].line - 1] === line);
  if (out.length === 0 && fresh === undefined && noted === undefined && rejects.length === 0 && lifted.length === 0 && !moved) return undefined;

  let lines = base.replace(/\n$/, '').split('\n');
  const changes: { from: number; to: number; with: string[] }[] = [
    ...out.map(({ from, to }) => ({ from, to, with: [] })),
    ...(moved ? old.map((l) => ({ from: l.line, to: l.line, with: [] })) : []),
    ...lifted.map((r) => {
      const left = r.keys.filter((k) => !drafted.has(itemKey(k)?.ref));
      return { from: r.line, to: r.line, with: left.length === 0 ? [] : [`- discarded ${named(r)} ${left.join(' ')}`] };
    }),
  ];
  // from the bottom up, so that the lines above keep their numbers
  for (const c of changes.sort((a, b) => b.from - a.from)) lines.splice(c.from - 1, c.to - c.from + 1, ...c.with);
  if (fresh !== undefined) lines = appended(lines, entryLines(fresh));
  if (rejects.length > 0) lines = appended(lines, [`- discarded ${named(dismiss!)} ${rejects.join(' ')}`]);
  if (noted !== undefined) lines = appended(lines, [`- posted #${noted.pr} as ${noted.login}`]);
  if (moved && line !== undefined) lines = appended(lines, [line]);
  return pruned(lines).join('\n') + '\n';
}
