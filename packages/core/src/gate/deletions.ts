// Which ticket may not be deleted before it is dropped, read from the text the ticket had at the revision the change merges into. The rules are the shell's
// of the generated workflow, pattern by pattern, because the workflow of every pinned older release still answers with that shell. No YAML is parsed: what
// these lines cannot settle counts as protected. Where the shell's answer depends on the locale or on bytes that are not UTF-8, the answer is the refusing one.

export type DroppedState = 'dropped' | 'unreadable' | 'not-dropped';

// White space as the C locale reads it: used where matching more would let a deletion through.
const S = '[ \\t\\n\\v\\f\\r]';
// Every character some locale or reader may call white space: used where matching more keeps the ticket.
const W = '[\\s\\x1c-\\x1f\\x85\\u180e]';
// The characters of W that are not in S, on which two locales disagree.
const OTHER = '[\\x1c-\\x1f\\x85\\xa0\\u1680\\u180e\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';
const Q = `['"]?`;
const key = (name: string, space: string): string => `${Q}${name}${Q}${space}*:`;
// What may close a line: nothing, or a comment.
const END = `${S}*(#[\\s\\S]*)?$`;

// The first line only has to end in three dashes, so a byte order mark before them is read; the closing line starts with them.
const OPEN = new RegExp(`---${S}*$`);
const CLOSE = new RegExp(`^---${S}*$`);
const BLANK_OR_COMMENT = new RegExp(`^${S}*(#|$)`);
const INDENTED = new RegExp(`^${S}`);
// A line these rules can read: indented, a comment, a sequence item, a plain key line or empty. Flow, tagged, anchored and explicit-key YAML is none of them.
const PLAIN_LINE = new RegExp(`^(${S}|#|-(${S}|$)|${Q}[A-Za-z0-9_-]+${Q}${S}*:(${S}|#|$)|$)`);

/** The lines the shell reads: it drops NUL bytes and the closing line feeds of what it captures. */
const linesOf = (text: string): string[] => text.replaceAll('\0', '').replace(/\n+$/, '').split('\n');

/** The frontmatter lines of a ticket, or undefined when they cannot be settled: no opening or closing line, an indented first line, or a line of another YAML form. */
function frontmatterLines(text: string): string[] | undefined {
  const [first = '', ...rest] = linesOf(text);
  if (!OPEN.test(first)) return undefined;
  const end = rest.findIndex((line) => CLOSE.test(line));
  if (end < 0) return undefined;
  const lines = rest.slice(0, end);
  const content = lines.find((line) => !BLANK_OR_COMMENT.test(line));
  if (content !== undefined && INDENTED.test(content)) return undefined;
  // U+FFFD stands for bytes that are not UTF-8, which the shell's patterns do not match as characters.
  return lines.every((line) => PLAIN_LINE.test(line) && !line.includes('\uFFFD')) ? lines : undefined;
}

// Approved: the key at any depth.
const APPROVED = new RegExp(`^${W}*${key('approved_hash', W)}`);
// Verified: a top-level key, unless a `verified:` line holds an empty list.
const VERIFIED = new RegExp(`^${key('verified', W)}`);
const VERIFIED_EMPTY = new RegExp(`^${key('verified', S)}${S}*\\[${S}*\\]${END}`);
// Lane S and lane R need no approval, so their criteria hash protects them, as does a lane that cannot be told apart from those two.
const AC_HASH = new RegExp(`^${W}*${key('ac_hash', W)}`);
const LANE_VALUE_OFF_ITS_LINE = new RegExp(`^${key('lane', W)}${W}*([|>][^#]*)?(#[\\s\\S]*)?$`);
const LANE = new RegExp(`^${key('lane', S)}`);
const LANE_S_OR_R = new RegExp(`^${key('lane', W)}${W}*${Q}[SR]${Q}${W}*(#[\\s\\S]*)?$`);

/** True when deleting a ticket with this text needs a drop first: it was approved or verified, or it is a lane S or R ticket with its criteria hash, or that cannot be told. */
export function isProtectedText(text: string): boolean {
  const lines = frontmatterLines(text);
  if (lines === undefined) return true;
  const has = (pattern: RegExp): boolean => lines.some((line) => pattern.test(line));
  if (has(APPROVED)) return true;
  if (has(VERIFIED) && !has(VERIFIED_EMPTY)) return true;
  if (!has(AC_HASH)) return false;
  return has(LANE_VALUE_OFF_ITS_LINE) || !has(LANE) || has(LANE_S_OR_R);
}

const STATUS_DROPPED = new RegExp(`^${key('status', S)}${S}*${Q}dropped${Q}${END}`);
const DROPPED_HEADING = new RegExp(`^##${S}+dropped$`);
const HEADING = new RegExp(`^##${S}`);
// A heading or a dashed line on which two locales disagree: a space only some of them know after the `##`, or at its end.
const LOCALE_DEPENDENT = new RegExp(`^##${S}*${OTHER}|^(##|---)[\\s\\S]*${OTHER}${S}*$`);
const TRAILING = new RegExp(`${S}+$`);
// eslint-disable-next-line no-control-regex -- the control characters are part of the space class the shell's locale may know
const SAID = /[^\s\x1c-\x1f\x85\u180e]/;

/**
 * Whether a ticket with this text is dropped, and says why: `status: dropped` and a `## Dropped` section, outside any fence, that holds text and no comment left open.
 * Where this reading cannot match what lint reads (a comment over several lines, a stray fence) the reason is unreadable, so the deletion is refused.
 */
export function droppedState(text: string): DroppedState {
  if (!frontmatterLines(text)?.some((line) => STATUS_DROPPED.test(line))) return 'not-dropped';
  if (text.includes('\uFFFD')) return 'unreadable';
  let inFrontmatter = true;
  let fence = '';
  let inSection = false;
  let said = false;
  let openComment = false;
  for (const [at, raw] of linesOf(text).entries()) {
    if (LOCALE_DEPENDENT.test(raw)) return 'unreadable';
    const line = raw.replace(TRAILING, '');
    if (inFrontmatter) {
      if (at > 0 && line === '---') inFrontmatter = false;
      continue;
    }
    if (fence === '') {
      if (line.startsWith('```') || line.startsWith('~~~')) fence = line.slice(0, 3);
      else if (!inSection && DROPPED_HEADING.test(line.toLowerCase())) {
        inSection = true;
        continue;
      } else if (inSection && HEADING.test(line)) break;
    } else if (line.startsWith(fence)) fence = '';
    if (!inSection) continue;
    const bare = line.replace(/<!--[^>]*-->/g, '');
    if (bare.includes('<!--') || bare.includes('-->')) openComment = true;
    if (SAID.test(bare)) said = true;
  }
  return said && !openComment ? 'dropped' : 'unreadable';
}

/** The line a refused deletion of ticket `id` prints: dropped at the base with a reason nobody can read, or not dropped there at all. */
export function deletionLine(id: string, why: 'not-dropped' | 'unreadable'): string {
  if (why === 'unreadable') return `${id}: dropped at the base but its ## Dropped reason cannot be read - fix the ## Dropped reason on the default branch, then merge the default branch into this branch and push`;
  return `${id}: an approved or done ticket cannot be deleted before it is dropped - restore the file if this is the ticket's own branch, run accord drop ${id}, merge the pull request of the branch accord drop ${id} pushes, merge the default branch into this branch and push`;
}
