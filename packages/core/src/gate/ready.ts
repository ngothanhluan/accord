// GATE-01 Ready reasons (D-89, docs/design.md §5). Levels live in rules.ts (D-57); a check returns a
// draft and never a level. Every path here is constructed from the repo-relative ticket id, so no
// absolute path and no backslash can reach a reason (D-51).
import { classifyEars } from '../lint/ears.js';
import { headingKey, stripHtmlComments } from '../load/sections.js';
import type { RepoSnapshot, Section, Ticket } from '../model/snapshot.js';
import { claimPinBefore, claimPinError, DESIGN_FIRST_FROM, DISCUSS_FROM, DISCUSS_RULINGS_FROM, TITLE_RULE_FROM } from '../round/pin.js';
import { changeProblem, DEFAULT_BRANCH_TEMPLATE } from '../status/branch.js';
import { doneOnDefault } from '../status/stage.js';
import { titleProblem, titleRuleLine } from '../tickets/title.js';
import { approvedHash } from './hash.js';
import { stageOff } from './floor.js';
import { decisionIds } from './plan.js';
import type { GateRule } from './rules.js';

const ticketFile = (id: string) => 'accord/tickets/' + id + '.md';
// `Object.hasOwn`, never `in`: an id is caller-supplied and `in` would answer true for `toString`.
const ticketOf = (snapshot: RepoSnapshot, id: string): Ticket | undefined =>
  Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id] : undefined;
const section = (snapshot: RepoSnapshot, id: string, key: string): Section | undefined =>
  ticketOf(snapshot, id)?.sections.find((s) => headingKey(s.heading) === key);
/** Spec §3: the key that opts a ticket into the workflow-layer contract. */
const laneOf = (snapshot: RepoSnapshot, id: string) => ticketOf(snapshot, id)?.frontmatter?.lane;

/** The gated id is not in the snapshot; this is the whole Ready result. */
export const ticketUnknown: GateRule['check'] = (snapshot, id) =>
  ticketOf(snapshot, id) === undefined ? [{ file: ticketFile(id), reason: 'no ticket ' + id + ' in the snapshot' }] : [];

/**
 * docs/design.md §5: `ui: false` is silent on both profiles. On `maintain` the prototype must exist;
 * on `build` either the prototype or a non-empty `design:` URL satisfies it. A ticket marked only with `ui_repo` (its screen lives in another repository, GitHub #549) is not asked for a design.
 */
export const designMissing: GateRule['check'] = (snapshot, id) => {
  const frontmatter = ticketOf(snapshot, id)?.frontmatter;
  if (frontmatter === undefined || !frontmatter.ui) return [];
  const proto = 'accord/assets/' + id + '/prototype.html';
  const hasProto = Object.hasOwn(snapshot.files, proto);
  const hasLink = typeof frontmatter.design === 'string' && frontmatter.design !== '';
  const file = ticketFile(id);
  if ((snapshot.config?.profile ?? 'build') === 'maintain') {
    if (hasProto) return [];
    return [{ file, pointer: '/ui', reason: `ui: true needs ${proto}; on this profile a design: URL is not enough` }];
  }
  if (hasProto || hasLink) return [];
  return [{ file, pointer: '/ui', reason: `ui: true needs a non-empty design: URL or ${proto}` }];
};

/**
 * GATE-01 clause 2. An absent `## Intent` is already lint.heading-missing at error, so this rule only
 * answers the case the heading hides: present, and empty once HTML comments are stripped.
 */
export const intentEmpty: GateRule['check'] = (snapshot, id) => {
  const s = section(snapshot, id, 'intent');
  if (s === undefined) return [];
  if (stripHtmlComments(s.lines).some((l) => l.text.trim() !== '')) return [];
  return [{ file: ticketFile(id), line: s.line, reason: '"## Intent" is empty; Ready needs the intent written' }];
};

/**
 * ST-LN-22 D-08b: a lane ticket claimed at TITLE_RULE_FROM or later keeps the title rule (tickets/title.ts), the one `accord new ticket` prints and checks at creation. The claim pin
 * decides, never the working-tree pin when the host read a claim fact, so an upgrade judges no ticket claimed before it; a failed claim read fails closed (the rule applies).
 */
export const ticketTitle: GateRule['check'] = (snapshot, id) => {
  const ticket = ticketOf(snapshot, id);
  if (ticket?.frontmatter?.lane === undefined || claimPinBefore(snapshot, id, TITLE_RULE_FROM)) return [];
  const problem = titleProblem(ticket.frontmatter.title, snapshot.config);
  if (problem === undefined) return [];
  return [{ file: ticketFile(id), pointer: '/title', reason: `${problem}; ${titleRuleLine(snapshot.config)}` }];
};

/**
 * Issue #341 D-05, R-5, R-8, R-9: when the template a claim would use (the claim template, else this checkout's `branch`) holds `{type}`, the ticket's `change:` must be a word of branch_types, so the
 * claim can be named. An epic is never claimed on a branch of its own. No claim-pin cut-off: every earlier release's schema refuses a `{type}` template, so the condition is the cut-off.
 */
export const changeType: GateRule['check'] = (snapshot, id) => {
  const fm = ticketOf(snapshot, id)?.frontmatter;
  if (fm === undefined || fm.type === 'epic') return [];
  if (!(snapshot.claimTemplate ?? snapshot.config?.branch ?? DEFAULT_BRANCH_TEMPLATE).includes('{type}')) return [];
  const problem = changeProblem(fm.change, snapshot.config);
  if (problem === undefined) return [];
  return [{ file: ticketFile(id), pointer: '/change', reason: `${problem}; add change: <word> to the frontmatter of ${ticketFile(id)}` }];
};

/**
 * GATE-01 clause 3. `classifyEars` owns what an EARS line is (D-61 to D-64); this rule only asks
 * whether any requirement line is one. lint.ears-unclassified fires per unclassifiable line, so it says
 * nothing at all about a section holding no line worth classifying.
 */
export const earsMissing: GateRule['check'] = (snapshot, id) => {
  // Spec §4: a lane ticket has no Requirements section to hold EARS lines.
  if (laneOf(snapshot, id) !== undefined) return [];
  const s = section(snapshot, id, 'requirements');
  const ticket = ticketOf(snapshot, id);
  if (s === undefined || ticket === undefined) return [];
  if (ticket.requirements.some((l) => 'pattern' in classifyEars(l.text))) return [];
  return [
    {
      file: ticketFile(id),
      line: s.line,
      reason: '"## Requirements" has no EARS line; at least one must name "the system shall"',
    },
  ];
};

/** Spec §7: the owner approves an approach, so an empty one cannot be approved meaningfully. */
export const approachEmpty: GateRule['check'] = (snapshot, id) => {
  // ST-LN-94 D-10: a lane R ticket has no Approach.
  const lane = laneOf(snapshot, id);
  if (lane === undefined || lane === 'R') return [];
  const s = section(snapshot, id, 'approach');
  if (s === undefined) return []; // lint.heading-missing owns the absent heading
  if (stripHtmlComments(s.lines).some((l) => l.text.trim() !== '')) return [];
  return [{ file: ticketFile(id), line: s.line, reason: '"## Approach" is empty; the owner approves an approach' }];
};

/** The three labelled lines of a design-first approach (Phase 10.1.1 D-15). */
const DESIGN_LABELS = ['Layers and ports', 'Follows', 'New pattern'] as const;
/**
 * True when `text` is a line of the design label `label`. The line may start with a list marker (`-`, `*`, `+`, `1.` or `1)`), the label may be bold (`**` or `__`) with the colon inside or outside the markers, and the
 * value may touch the colon. The label counts only with a value: a value that is empty, or is a single angle-bracket group such as `<the file it follows>`, is a placeholder, the template's own words left unwritten.
 */
const labelHolds = (label: string, text: string): boolean => {
  const form = new RegExp('^\\s*(?:(?:[-*+]|\\d+[.)])\\s+)?(?:(\\*\\*|__)\\s*' + label + '(?:\\s*:\\s*\\1|\\s*\\1\\s*:)|' + label + '\\s*:)(.*)$', 'i').exec(text);
  if (form === null) return false;
  const value = form[2].replace(/\*\*|__/g, '').trim();
  return value !== '' && !/^<[^<>]*>$/.test(value);
};

/**
 * GitHub #465, Phase 10.1.1 D-15 and D-16: a lane M or P ticket claimed at DESIGN_FIRST_FROM or later keeps three labelled lines in its `## Approach`: the layers and ports it touches, the file it follows, and
 * the new pattern it adds. Each needs a value; `none — <reason>` is one, and the critic judges its content. A warning, never an error. The claim pin decides, so a ticket in flight gets nothing new; an empty
 * approach is gate.approach-empty's, and a switched-off approach stage leaves the rule with it.
 */
export const approachDesignMissing: GateRule['check'] = (snapshot, id) => {
  const lane = laneOf(snapshot, id);
  if (lane !== 'M' && lane !== 'P') return [];
  if (claimPinBefore(snapshot, id, DESIGN_FIRST_FROM) || stageOff(snapshot, id, 'approach')) return [];
  const s = section(snapshot, id, 'approach');
  if (s === undefined) return [];
  const lines = stripHtmlComments(s.lines).filter((l) => l.text.trim() !== '');
  if (lines.length === 0) return []; // gate.approach-empty owns the empty approach
  const missing = DESIGN_LABELS.filter((label) => !lines.some((l) => labelHolds(label, l.text)));
  if (missing.length === 0) return [];
  return [
    {
      file: ticketFile(id),
      line: s.line,
      reason: `"## Approach" lacks ${missing.join(', ')}: write "- Layers and ports:", "- Follows:" and "- New pattern:", each with a value or "none — <reason>" (design first, GitHub #465)`,
    },
  ];
};

/** D-04: a lane S ticket is Ready when Understood and Done when are written; each empty one is named. */
export const sectionEmpty: GateRule['check'] = (snapshot, id) => {
  if (laneOf(snapshot, id) !== 'S') return [];
  return ['Understood', 'Done when'].flatMap((name) => {
    const s = section(snapshot, id, headingKey(name));
    if (s === undefined || stripHtmlComments(s.lines).some((l) => l.text.trim() !== '')) return [];
    return [{ file: ticketFile(id), line: s.line, reason: `"## ${name}" is empty; a lane S ticket needs it written before any change` }];
  });
};

/**
 * ST-LN-91 D-04, D-12, D-15, D-18: the discuss rules apply to a ticket with a lane other than S (D-18: lanes M, L and P all take the discuss
 * stage, as `isLaneM` reads "lane M") claimed at DISCUSS_FROM or later. The pin is the ticket's claim pin, never the working-tree pin when the
 * host read a claim fact, so an upgrade does not send a ticket claimed under 0.4.0 back to discuss.
 */
function discussApplies(snapshot: RepoSnapshot, id: string): boolean {
  const lane = laneOf(snapshot, id);
  // ST-LN-94 D-10: a lane R ticket has no discuss stage, as it has no approach.
  if (lane === undefined || lane === 'S' || lane === 'R') return false;
  return !claimPinBefore(snapshot, id, DISCUSS_FROM);
}

/**
 * Phase 10 D-12 (as amended 2026-11-28), 10-ac-18, 10-ac-19: from DISCUSS_RULINGS_FROM a gray area may end with its Ruling in place of a `D-nn`, and a discuss.md with no gray area is not refused. The claim pin decides, as for every discuss rule: a ticket claimed
 * before it keeps both Phase 3 refusals word for word (10-ac-11), and a failed claim read fails closed to the new rule.
 */
const rulingsApply = (snapshot: RepoSnapshot, id: string): boolean => !claimPinBefore(snapshot, id, DISCUSS_RULINGS_FROM);
/** The line a defaulted gray area ends with (D-12). */
const RULING_FORM = ' — Ruling: <default> — <cost if wrong>';

/** ST-LN-91 WR-01: when git failed reading the claim pin the rule applies as fail-closed, and the finding says why. */
const whyApplies = (snapshot: RepoSnapshot, id: string): string => {
  const error = claimPinError(snapshot, id);
  return error === undefined ? '' : `; the discuss stage applies because ${error}`;
};

/** ST-LN-91 91d-ac-1: a ticket the discuss stage applies to needs `accord/tickets/<id>/discuss.md`. */
export const discussMissing: GateRule['check'] = (snapshot, id) => {
  if (!discussApplies(snapshot, id)) return [];
  const file = 'accord/tickets/' + id + '/discuss.md';
  const discuss = snapshot.work?.[id]?.discuss;
  if (discuss === undefined) {
    return [
      {
        file,
        reason:
          file + ' is missing; from accord ' + DISCUSS_FROM + ' the discuss stage writes it: one line per gray area under ## Gray areas ' +
          'with the D-nn its answer became under ## Decisions' + whyApplies(snapshot, id),
      },
    ];
  }
  if (discuss.areas.length > 0 || rulingsApply(snapshot, id)) return [];
  return [
    {
      file: discuss.file,
      reason: discuss.file + ' lists no gray area under ## Gray areas; the discuss stage writes one line per gray area the owner answered' + whyApplies(snapshot, id),
    },
  ];
};

/**
 * ST-LN-91 91d-ac-1: each gray area of discuss.md names the `D-nn` its answer became, and `## Decisions` holds it. One finding per
 * gray area with no D-nn and one per named D-nn the ticket does not hold, each on the area's own line and quoting its text. An area with no
 * text of its own (a group and a D-nn alone) counts as unmapped (IN-02), and a repeated or continued `## Gray areas` heading is a finding (WR-03, RR-WR-03). From DISCUSS_RULINGS_FROM (D-12) an area that ends in its Ruling counts as mapped, and one whose
 * Ruling lacks a default or a cost is a finding on its line; before it the line is read as it was at 0.23.1 (`legacy`).
 */
export const discussUnmapped: GateRule['check'] = (snapshot, id) => {
  const ticket = ticketOf(snapshot, id);
  const discuss = snapshot.work?.[id]?.discuss;
  if (ticket === undefined || discuss === undefined || !discussApplies(snapshot, id)) return [];
  const known = new Set(decisionIds(ticket));
  const repeated = (discuss.extraHeadings ?? []).map((line) => ({
    file: discuss.file,
    line,
    reason: 'another heading of gray areas besides the first "## Gray areas"; put every gray area under the one "## Gray areas" heading, so each is read once',
  }));
  const rulings = rulingsApply(snapshot, id);
  const areas = discuss.areas.flatMap((read) => {
    // Before the cut-off a line that ends in a Ruling is read as it was at 0.23.1 (its `legacy` reading).
    const area = rulings || read.ruling === undefined ? read : { ...read, ...read.legacy };
    const at = { file: discuss.file, line: area.line };
    if (area.text === '') {
      return [{ ...at, reason: 'this line names no gray area in plain words, only a group and a Decision; write the gray area between them' }];
    }
    if (rulings && area.ruling !== undefined) {
      const lacks = [...(area.ruling.default === '' ? ['default'] : []), ...(area.ruling.cost === '' ? ['cost if wrong'] : [])];
      if (lacks.length === 0) return [];
      return [{ ...at, reason: `the Ruling of gray area "${area.text}" needs a default and a cost if wrong, and this line has no ${lacks.join(' and no ')}; write it as "<gray area>${RULING_FORM}"` }];
    }
    if (area.decisions.length === 0) {
      return [
        {
          ...at,
          reason:
            `gray area "${area.text}" maps to no Decision; write the answer the owner gave as a D-nn line under ## Decisions and name it at the end of this line` +
            (rulings ? `, or, for a gray area that took its default, write "<gray area>${RULING_FORM}"` : ''),
        },
      ];
    }
    return area.decisions
      .filter((d) => !known.has(d))
      .map((d) => ({ ...at, reason: `gray area "${area.text}" names ${d}, which ## Decisions does not hold` }));
  });
  return [...repeated, ...areas].sort((a, b) => a.line - b.line);
};

/** Spec §4: no approval recorded. */
export const approvalMissing: GateRule['check'] = (snapshot, id) => {
  const fm = ticketOf(snapshot, id)?.frontmatter;
  // ST-LN-94 D-10: lane R needs no approval, as lane S needs none; gate ready asks it for the owner's quoted budget instead (D-13).
  if (fm?.lane === undefined || fm.lane === 'S' || fm.lane === 'R' || fm.approved_hash !== undefined) return [];
  return [
    {
      file: ticketFile(id),
      pointer: '/approved_hash',
      reason: 'the owner has not approved this ticket; run accord approve ' + id + ' after the owner says yes',
    },
  ];
};

/** Spec §4: exact comparison, prefix included, as `gate.ac-changed` does (D-75). */
export const approvalStale: GateRule['check'] = (snapshot, id) => {
  const ticket = ticketOf(snapshot, id);
  const recorded = ticket?.frontmatter?.approved_hash;
  if (ticket === undefined || ticket.frontmatter?.lane === undefined || ticket.frontmatter.lane === 'S' || ticket.frontmatter.lane === 'R' || recorded === undefined) return [];
  const now = approvedHash(ticket);
  if (recorded === now) return [];
  return [
    {
      file: ticketFile(id),
      pointer: '/approved_hash',
      reason: `the approved sections changed since approval: approved_hash records ${recorded}, they hash to ${now} now; the owner must approve again`,
    },
  ];
};

/** BUG-LN-13 D-06: each prerequisite not done on the default ref the host read, or with none read in this checkout. One lint already reports (unknown, dropped in the checkout) is left to lint's reason; one dropped on the default ref asks for a re-plan, since its merge never comes. */
export const dependsUnmerged: GateRule['check'] = (snapshot, id) => {
  const deps = ticketOf(snapshot, id)?.frontmatter?.depends_on ?? [];
  const onRef = snapshot.defaultRef?.snapshot;
  const where = snapshot.defaultRef === undefined ? 'in this checkout' : 'on ' + snapshot.defaultRef.ref.replace(/^refs\/(?:remotes|heads)\//, '');
  return deps.flatMap((d, i) => {
    const at = { file: ticketFile(id), pointer: '/depends_on/' + i };
    const here = ticketOf(snapshot, d);
    if (here === undefined || here.frontmatter?.status === 'dropped') return [];
    if (onRef !== undefined && ticketOf(onRef, d)?.frontmatter?.status === 'dropped') {
      return [{ ...at, reason: `depends_on names "${d}", which is dropped ${where}; re-plan this ticket without it` }];
    }
    if (doneOnDefault(snapshot, d)) return [];
    return [
      {
        ...at,
        reason: `depends_on names "${d}", which is not done ${where}; wait until its pull request merges, run git fetch, then run accord gate ready ${id} again; never remove it from depends_on`,
      },
    ];
  });
};
