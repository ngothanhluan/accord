// GATE-04 evidence references, GATE-09 the @ui scenario's note, GATE-10 the verification note.
// One extraction-and-resolution rule used twice (D-82), applied per evidence block with a separate
// non-blocking warning for a stray token (D-83), never accepting an identifier because core holds no
// source text (D-84), and deciding "the note is the scenario pasted back" by string equality and
// substring alone (D-85) — no length threshold, no similarity percentage, no numeric knob anywhere.
// A @ui scenario gets exactly these rules and no stricter variant (D-90).
// Pure string work over the snapshot: no Node built-in, no filesystem, no path join.
import { headingKey, stripHtmlComments } from '../load/sections.js';
import { normaliseKey } from '../load/snapshot.js';
import type { EvidenceBlock, RepoSnapshot, Ticket, Verification } from '../model/snapshot.js';
import { claimPinBefore, UI_EVIDENCE_FROM } from '../round/pin.js';
import { inSlice } from './done.js';
import type { GateRule } from './rules.js';
import { uiRuleApplies, uiTags } from './ui-scope.js';

// D-74 discretion. One place, so extending it is one edit; a miss is preferred over a false positive,
// and a real path is usually caught by the `/` arm regardless of its extension.
const EXT = new Set(
  `ts tsx js jsx mjs cjs json yml yaml md html css scss sql py go rs java rb php sh xml toml txt vue
   svelte`.split(/\s+/),
);
// Stripped from both ends of a token: writers wrap a path in backticks, quotes, or brackets and end the
// sentence with a comma or a full stop.
const PUNCT = '`\'"“”‘’()[]{}<>,;:.!?';
// An editor-style `path:42`, `path:42:7` or `path:12-14` names lines inside a file, not a different file.
const POSITION = /:\d+(?:[:-]\d+)?$/;
const NOTE_BLOCK = /^###\s+@(ac-[1-9][0-9]*)\b/;
const NOTES = 'verification notes';

/** Spec §11: under review mode outcome a lane ticket's human layer is the bound tick alone; notes are not required. */
const notesOptional = (snapshot: RepoSnapshot, t: Ticket): boolean =>
  t.frontmatter?.lane !== undefined && snapshot.config?.review?.mode === 'outcome';

/** One whitespace-delimited token reduced to the thing that might be a path: punctuation off both ends,
 * then the position suffix. A leading dot run is kept only where it starts a path (`./x`, `../x`,
 * `.claude/x`); any other run of dots is stripped (D-08). Returns '' when nothing is left. */
function token(raw: string): string {
  let a = 0;
  let b = raw.length;
  while (b > a && PUNCT.includes(raw[b - 1])) b--;
  while (a < b) {
    if (raw[a] !== '.') {
      if (!PUNCT.includes(raw[a])) break;
      a++;
      continue;
    }
    let r = a;
    while (r < b && raw[r] === '.') r++;
    const next = r < b ? raw[r] : undefined;
    const sep = next === '/' || next === '\\';
    if ((r - a <= 2 && sep) || (r - a === 1 && next !== undefined && !sep && !PUNCT.includes(next))) break;
    a = r;
  }
  return raw.slice(a, b).replace(POSITION, '');
}

/** D-82: a token is a reference candidate when it contains `/`, or carries a recognised extension, or
 * is a test id the report already named. `Object.hasOwn`, never `in`: an id called `toString` would
 * otherwise read as a known test through the prototype chain (T-04-17). */
function shaped(t: string, snapshot: RepoSnapshot): boolean {
  if (t.startsWith('.') && EXT.has(t.slice(1))) return false;
  if (t.includes('/')) return true;
  const dot = t.lastIndexOf('.');
  if (dot >= 0 && EXT.has(t.slice(dot + 1))) return true;
  return Object.hasOwn(snapshot.tests ?? {}, t);
}

/** Every reference candidate in `text`, de-duplicated in first-appearance order (D-82). */
export function candidates(text: string, snapshot: RepoSnapshot): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\s+/)) {
    const t = token(raw);
    if (t === '' || seen.has(t) || !shaped(t, snapshot)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/**
 * D-82: a candidate resolves when it is a test id, an exact tree path, or a **segment-boundary** suffix
 * of one. The `'/' + key` prefix is what stops `s.ts` from matching every `*s.ts` in the tree (T-04-15).
 * Comparison is exact code-point equality: case folding would pass on a case-insensitive filesystem and
 * fail on the CI runner. The tree is repo-relative posix (D-51) and is only ever membership-tested, so a
 * traversal or absolute path simply fails to resolve (T-04-13).
 */
export function resolves(candidate: string, snapshot: RepoSnapshot): boolean {
  if (Object.hasOwn(snapshot.tests ?? {}, candidate)) return true;
  const key = normaliseKey(candidate);
  return snapshot.tree.includes(key) || snapshot.tree.some((p) => p.endsWith('/' + key));
}

/** True when an unresolved candidate is shaped like a file path: no scheme, no glob, a last segment with a
 * real extension, not an existing directory, and not a line anchor on a file that exists (D-02). */
function fileShaped(c: string, snapshot: RepoSnapshot): boolean {
  const hash = c.indexOf('#');
  const head = normaliseKey(hash < 0 ? c : c.slice(0, hash));
  const last = head.slice(head.lastIndexOf('/') + 1);
  if (head.includes('://') || /[*?[\]{}]/.test(head)) return false;
  if (last.includes('..') || !/\.[A-Za-z][A-Za-z0-9]*$/.test(last)) return false;
  if (snapshot.tree.some((p) => p.startsWith(head + '/') || p.includes('/' + head + '/'))) return false;
  return !(hash >= 0 && /^L\d+(?:-L\d+)?$/.test(c.slice(hash + 1)) && resolves(head, snapshot));
}

/** The candidates that name nothing in the snapshot and are shaped like a file path, de-duplicated in
 * first-appearance order (D-83, D-02). */
export function unresolvedRefs(text: string, snapshot: RepoSnapshot): string[] {
  return candidates(text, snapshot).filter((c) => !resolves(c, snapshot) && fileShaped(c, snapshot));
}

/** Every resolving reference removed whole — its backticks and its trailing comma go with it, because
 * the unit dropped is the token, not a substring inside it (D-85). */
export function stripRefs(text: string, snapshot: RepoSnapshot): string {
  const drop = new Set(candidates(text, snapshot).filter((c) => resolves(c, snapshot)));
  return text
    .split(/\s+/)
    .filter((raw) => raw !== '' && !drop.has(token(raw)))
    .join(' ');
}

/**
 * D-85 normalisation: lower case, punctuation and symbols to a space, whitespace collapsed. Combining
 * marks and precomposed letters are left alone — content in a language with diacritics, such as French, is
 * the expected case, and folding them would make `où` and `ou` the same word and manufacture a false match.
 */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The `### @ac-n` blocks under `## Verification notes`, keyed by tag. The first block carrying a tag
 * wins, as the loader does for duplicate headings (D-40). An orphan tag is returned: whether it matches
 * a scenario is `lint.note-orphan`'s business, not this function's. */
export function noteBlocks(ticket: Ticket): Record<string, { line: number; text: string }> {
  const out: Record<string, { line: number; text: string }> = {};
  const section = ticket.sections.find((s) => headingKey(s.heading) === NOTES);
  if (section === undefined) return out;
  let open: { tag: string; line: number; lines: string[] } | undefined;
  const close = () => {
    if (open !== undefined && !Object.hasOwn(out, open.tag)) {
      out[open.tag] = { line: open.line, text: open.lines.join('\n').trim() };
    }
  };
  for (const l of stripHtmlComments(section.lines)) {
    const m = NOTE_BLOCK.exec(l.text);
    if (m) {
      close();
      open = { tag: m[1], line: l.line, lines: [] };
    } else {
      open?.lines.push(l.text);
    }
  }
  close();
  return out;
}

// --- The Human layer: does the evidence name anything real, and does the note say anything of its own? ---

const ticketFile = (id: string) => 'accord/tickets/' + id + '.md';
const ticketOf = (snapshot: RepoSnapshot, id: string): Ticket | undefined =>
  Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined;
const verificationOf = (snapshot: RepoSnapshot, id: string): Verification | undefined =>
  Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id] : undefined;
/** GATE-10's driver set: the ticked tags, in numeric order, so two failing notes read the same way on
 * every host. At Done the three sets must be equal anyway (GATE-02). Phase 15 D-31: `gate done --slice n` reads only the ticks of the slice. */
const ticked = (ticket: Ticket, snapshot: RepoSnapshot, id: string): string[] =>
  [...new Set(ticket.frontmatter?.verified ?? [])].filter((t) => inSlice(snapshot, id, t)).sort((a, b) => Number(a.slice(3)) - Number(b.slice(3)));
const cites = (text: string, snapshot: RepoSnapshot): boolean =>
  candidates(text, snapshot).some((c) => resolves(c, snapshot));

/**
 * The text of a block that is searched for citations. A ticket claimed before UI_EVIDENCE_FROM reads the label lines after `Evidence:` (Tier, Evidence commit, Owner, UI repository) as part of it, as
 * the release that added them did; a ticket claimed at or after it reads the evidence without them, so the owner's words never stand for a cited path. The cut-off sits here, where the blocks are consumed,
 * because the parser is pure over text and holds no claim pin.
 */
const evidenceText = (snapshot: RepoSnapshot, id: string, b: EvidenceBlock): string =>
  claimPinBefore(snapshot, id, UI_EVIDENCE_FROM) ? b.evidenceWithLabels : b.evidence;

/**
 * GATE-04 (D-83): the unit is the whole `## @ac-n` block, never a single line — a line of context
 * followed by the citation is the most natural way a human writes evidence. An empty block cites
 * nothing and fails the same way.
 * One block is left to gate.ui-evidence-missing: a `Result: pass` block of a `@ui` scenario at Tier: owner check on a ticket that rule judges. That rule names the missing
 * citation for it, so the same missing citation is not reported twice. Every other block is judged here.
 */
export const evidenceUnresolved: GateRule['check'] = (snapshot, id) => {
  const v = verificationOf(snapshot, id);
  if (v === undefined) return [];
  const uiJudged = uiRuleApplies(snapshot, id) ? uiTags(snapshot, id) : new Set<string>();
  return v.blocks
    .filter((b) => inSlice(snapshot, id, b.acTag))
    .filter((b) => !(b.result === 'pass' && b.tier === 'owner check' && uiJudged.has(b.acTag)))
    .filter((b) => !cites(evidenceText(snapshot, id, b), snapshot))
    .map((b) => ({
      file: v.file,
      line: b.line,
      reason: `evidence block "@${b.acTag}" cites no file, test, or command that exists in the snapshot`,
    }));
};

/** D-83, warning: a writer who cited real evidence and mistyped one character still passes GATE-04. This
 * never changes the verdict and can never stand in for `gate.evidence-unresolved`. */
export const referenceUnknown: GateRule['check'] = (snapshot, id) => {
  const v = verificationOf(snapshot, id);
  if (v === undefined) return [];
  return v.blocks.filter((b) => inSlice(snapshot, id, b.acTag)).flatMap((b) =>
    unresolvedRefs(evidenceText(snapshot, id, b), snapshot).map((t) => ({
      file: v.file,
      line: b.line,
      reason: `evidence block "@${b.acTag}" names "${t}", which is not in the snapshot`,
    })),
  );
};

/** GATE-10: a tick with no note is a claim nobody wrote down. */
export const noteMissing: GateRule['check'] = (snapshot, id) => {
  const t = ticketOf(snapshot, id);
  if (t === undefined || notesOptional(snapshot, t)) return [];
  const blocks = noteBlocks(t);
  const line = t.sections.find((s) => headingKey(s.heading) === NOTES)?.line;
  return ticked(t, snapshot, id)
    .filter((tag) => !Object.hasOwn(blocks, tag))
    .map((tag) => ({
      file: ticketFile(id),
      ...(line === undefined ? {} : { line }),
      reason: `verified lists @${tag} but "## Verification notes" has no "### @${tag}" block`,
    }));
};

/** GATE-10 via D-84: "symbol present in the snapshot" is the D-82 rule and nothing else. */
export const noteUnresolved: GateRule['check'] = (snapshot, id) => {
  const t = ticketOf(snapshot, id);
  if (t === undefined || notesOptional(snapshot, t)) return [];
  const blocks = noteBlocks(t);
  return ticked(t, snapshot, id)
    .filter((tag) => Object.hasOwn(blocks, tag) && !cites(blocks[tag].text, snapshot))
    .map((tag) => ({
      file: ticketFile(id),
      line: blocks[tag].line,
      reason: `note "@${tag}" names no file or test that exists in the snapshot; a bare identifier is not enough, because the snapshot holds no source text`,
    }));
};

/**
 * GATE-10 via D-85: remove every resolving reference, normalise what is left, and fail when it is empty
 * or is a substring of the scenario's own text. A note may quote the scenario and then explain — that
 * remainder contains the scenario rather than being contained by it. No threshold is involved, in either
 * direction. A tag no scenario carries is skipped: that is `lint.note-orphan`'s business.
 */
export const notePasted: GateRule['check'] = (snapshot, id) => {
  const t = ticketOf(snapshot, id);
  if (t === undefined || notesOptional(snapshot, t)) return [];
  const blocks = noteBlocks(t);
  return ticked(t, snapshot, id).flatMap((tag) => {
    const block = Object.hasOwn(blocks, tag) ? blocks[tag] : undefined;
    const scenario = t.scenarios.find((s) => s.acTag === tag);
    if (block === undefined || scenario === undefined) return [];
    const remainder = normalise(stripRefs(block.text, snapshot));
    const text = normalise(scenario.name + ' ' + scenario.steps.join(' '));
    if (remainder !== '' && !text.includes(remainder)) return [];
    return [
      {
        file: ticketFile(id),
        line: block.line,
        reason: `note "@${tag}" adds nothing beyond the scenario text and its references`,
      },
    ];
  });
};
