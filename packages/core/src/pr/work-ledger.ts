// The replies a session holds where its machine is thrown away, in the ticket's ledger under `## Held replies`: one line for a draft, `- held #<n> <key>... <kind> <time> [<commit>] [closed]`, and its text as `> `
// lines; and one line for each account a reply was posted under, `- posted #<n> as <login>`. Every line of a draft's text starts with `>`, so no reader of the ledger takes one for a heading, a ruling, a fence or a
// record of its own. Whoever can push the branch can write here, so every field is checked on the way in. Pure: the host reads and writes the file.
import { normaliseText } from '../load/frontmatter.js';
import { headingKey, scan } from '../load/sections.js';
import { FULL_SHA } from '../model/sha.js';
import type { ReplyKind } from './levels.js';
import { answeredBy, draftMark, heldReply, isLogin, WORK_HELD_MAX } from './work.js';
import type { HeldReply } from './work.js';

const HEADING = '## Held replies';
const SECTION = 'held replies';
const SKELETON = '# Ledger\n\n## Tasks\n\n## Rulings\n\n## Deferred\n';

const HELD = /^- held #([1-9][0-9]{0,8}) (.+)$/;
const POSTED = /^- posted #([1-9][0-9]{0,8}) as (\S+)$/;
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/;

/** A draft of the ledger: the pull request it answers, and whether that was merged or closed when it was held. */
export interface LedgerDraft extends HeldReply {
  pr: number;
  closed?: true;
}

export interface HeldLedger {
  drafts: LedgerDraft[];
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
  const words = m[2].split(' ');
  const closed = words.at(-1) === 'closed';
  if (closed) words.pop();
  const commit = FULL_SHA.test(words.at(-1) ?? '') ? words.pop() : undefined;
  const at = words.pop() ?? '';
  const kind = words.pop() as ReplyKind;
  const reply = TIME.test(at) ? heldReply({ keys: words, kind, body: body.join('\n'), ...(commit === undefined ? {} : { commit }), at }) : undefined;
  return reply === undefined ? undefined : { pr: Number(m[1]), ...reply, ...(closed ? { closed: true as const } : {}) };
}

/** The entries of every `## Held replies` section, so that two left by a merge both count. A line that starts no entry and quotes none is some other writer's and is passed over. */
function read(text: string): { drafts: Entry[]; logins: { login: string; pr: number }[]; unread: number } {
  const { sections, fences } = scan(normaliseText(text), 0);
  const drafts: Entry[] = [];
  const logins: { login: string; pr: number }[] = [];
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
    }
    flush();
    stray = false;
  }
  return { drafts, logins, unread };
}

export function heldFromLedger(ledgerText: string): HeldLedger {
  const { drafts, logins, unread } = read(ledgerText);
  return { drafts: drafts.map((e) => e.draft), logins: [...new Set(logins.map((l) => l.login))], unread };
}

const entryLines = (d: LedgerDraft): string[] => [
  `- held #${d.pr} ${d.keys.join(' ')} ${d.kind} ${d.at}${d.commit === undefined ? '' : ' ' + d.commit}${d.closed === true ? ' closed' : ''}`,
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
}

/** The ledger with the change made, LF, or undefined when nothing is to be written: the draft is held already, no draft is to go and the account is noted. Every other line stays as it is. */
export function heldSection(text: string | undefined, { add, gone, login }: HeldChange): string | undefined {
  const base = normaliseText(text ?? SKELETON);
  const held = read(base);
  const fresh = add !== undefined && !held.drafts.some(({ draft: d }) => d.pr === add.pr && draftMark(d) === draftMark(add)) ? add : undefined;
  const out = held.drafts.filter(({ draft: d }) => gone?.(d) === true || (fresh !== undefined && d.pr === fresh.pr && answeredBy(fresh)(d)));
  const noted = login === undefined || !isLogin(login.login) || held.logins.some((l) => l.login === login.login) ? undefined : login;
  if (out.length === 0 && fresh === undefined && noted === undefined) return undefined;

  let lines = base.replace(/\n$/, '').split('\n');
  for (const d of [...out].sort((a, b) => b.from - a.from)) lines.splice(d.from - 1, d.to - d.from + 1);
  if (fresh !== undefined) lines = appended(lines, entryLines(fresh));
  if (noted !== undefined) lines = appended(lines, [`- posted #${noted.pr} as ${noted.login}`]);
  return pruned(lines).join('\n') + '\n';
}
