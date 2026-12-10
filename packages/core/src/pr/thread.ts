// GitHub #523 (item 2): the record of a review thread's fixed answer. One line per fixed thread under `## Thread answers` of the ticket's ledger, `- thread #<n> <ref>: fixed in <sha12> on <branch>`, written only by
// `accord pr thread-fix` after it has checked that the fix commit is on the branch of the pull request that carries the thread. Pure: no node import, no filesystem; the CLI hands it the ledger text and writes the result.
// The reader is a function over the ledger text, the shape `ownerDeferred` has for `## Deferred`, so `accord pr` and the review package can read the record without a snapshot field.
import { normaliseText } from '../load/frontmatter.js';
import { headingKey, scan, stripHtmlComments } from '../load/sections.js';

/** The ref of a pull request comment, as the fragment of its link: a review comment, an issue comment or a review; one to twenty digits, the first not 0. */
export const THREAD_REF = /^(?:discussion_r|issuecomment-|pullrequestreview-)[1-9][0-9]{0,19}$/;

/** The line of the record: `<n>` one to nine digits, `<sha>` 12 to 64 hex, `<branch>` the characters of a branch name that do not start with a dash. Anchored, one flat quantifier per group. */
export const THREAD_ANSWER = /^[-*+] thread #([1-9][0-9]{0,8}) ((?:discussion_r|issuecomment-|pullrequestreview-)[1-9][0-9]{0,19}): fixed in ([0-9a-f]{12,64}) on ([A-Za-z0-9._/][A-Za-z0-9._/-]*)$/;

const SECTION = 'thread answers';
const SKELETON = '# Ledger\n\n## Tasks\n\n## Rulings\n\n## Deferred\n';
const UNREAD_MAX = 160;

/** One answer of the record: pull request `pr`, the comment `ref`, the fix commit `sha` and the `branch` it was checked on. */
export interface ThreadAnswer {
  pr: number;
  ref: string;
  sha: string;
  branch: string;
}

/** An answer as the ledger holds it, with its file line. */
export interface ReadThreadAnswer extends ThreadAnswer {
  line: number;
}

/** The line written for an answer (no newline). */
export function threadAnswerLine(answer: ThreadAnswer): string {
  return `- thread #${answer.pr} ${answer.ref}: fixed in ${answer.sha} on ${answer.branch}`;
}

/**
 * The answers under the first `## Thread answers` section of a ledger, in ledger order, and the lines of that section that read as none (with their file line, cut at 160 characters). Fenced lines, HTML comments
 * and blank lines are skipped, and so is every later section of the same name. A text with no such section gives two empty lists.
 */
export function threadAnswers(ledgerText: string): { answers: ReadThreadAnswer[]; unread: { line: number; text: string }[] } {
  const { sections, fences } = scan(normaliseText(ledgerText), 0);
  const section = sections.find((s) => headingKey(s.heading) === SECTION);
  const answers: ReadThreadAnswer[] = [];
  const unread: { line: number; text: string }[] = [];
  if (section === undefined) return { answers, unread };
  const unfenced = section.lines.filter((l) => !fences.some((f) => l.line >= f.open && l.line <= f.close));
  for (const l of stripHtmlComments(unfenced)) {
    const text = l.text.trimEnd();
    if (text.trim() === '') continue;
    const m = THREAD_ANSWER.exec(text);
    if (m === null) unread.push({ line: l.line, text: text.slice(0, UNREAD_MAX) });
    else answers.push({ pr: Number(m[1]), ref: m[2], sha: m[3], branch: m[4], line: l.line });
  }
  return { answers, unread };
}

/**
 * Adds the answer's line as the last line of `## Thread answers`, creating the skeleton when there is no ledger and the section at the end when the ledger has none. Returns undefined when the section already holds an
 * answer with the same pull request, ref and commit, so a second run writes nothing; another commit for the same thread adds a second line, and the last one is the answer. Output is LF.
 */
export function recordThreadAnswer(text: string | undefined, answer: ThreadAnswer): string | undefined {
  const base = normaliseText(text ?? SKELETON);
  const held = threadAnswers(base).answers;
  if (held.some((a) => a.pr === answer.pr && a.ref === answer.ref && a.sha === answer.sha)) return undefined;
  const entry = threadAnswerLine(answer);
  const lines = base.replace(/\n$/, '').split('\n');
  const { sections } = scan(base, 0);
  const section = sections.find((s) => headingKey(s.heading) === SECTION);
  if (section === undefined) return [...lines, '', '## Thread answers', entry].join('\n') + '\n';
  // the section's last non-blank line, or its heading when it holds none
  let end = section.lines.length === 0 ? section.line : (section.lines[section.lines.length - 1]?.line ?? section.line);
  while (end > section.line && (lines[end - 1] ?? '').trim() === '') end--;
  lines.splice(end, 0, entry);
  return lines.join('\n') + '\n';
}
