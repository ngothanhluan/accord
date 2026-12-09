// The kind of a review finding: one id from a fixed list, written as a trailing ` — kind: <id>` mark on each Must and Should of a version 2 review record, so a later count can tell which kinds of defect repeat
// across tickets without a model reading the prose. The list is data in core: nothing at run time adds to it, and a new id is a code change behind a new cut-off.
import { workOf } from '../gate/work.js';
import { BUILT_IN_LENS_NAMES } from '../lens/spec.js';
import type { RepoSnapshot } from '../model/snapshot.js';
import { FINDING_KIND_FROM, GENERIC_KINDS_FROM, claimPinBefore } from './pin.js';
import { placedRounds } from './scope.js';

/** The ids a reviewer may write, `<group>:<item>`, in the order the reviewer's checklists name them. */
export const FINDING_KINDS = [
  // intent: a criterion, veto, decision or correction the build does not meet, and work beyond what was asked
  'intent:unmet',
  'intent:extra',
  // quality, the defect classes that repeat from ticket to ticket
  'quality:bypass',
  'quality:fail-open',
  'quality:data-loss',
  'quality:ordering',
  'quality:poison-item',
  'quality:unbounded-expansion',
  'quality:stale-snapshot',
  'quality:partial-failure-replay',
  'quality:one-not-many',
  'quality:case-mismatch',
  'quality:file-name',
  'quality:git-shape',
  'quality:remote-state',
  'quality:merge-missed-rule',
  'quality:spawn-growth',
  'quality:false-positive',
  'quality:breaks-check',
  'quality:yaml-by-regex',
  'quality:commit-trailer',
  'quality:undeclared-file',
  'quality:message-remedy',
  'quality:docs-false',
  'quality:report-wrong',
  'quality:skill-gap',
  'quality:skill-contradiction',
  'quality:skill-ambiguous',
  'quality:test-cannot-fail',
  'quality:test-untested-path',
  'quality:test-pinned-to-data',
  'quality:test-timeout',
  'quality:test-os-branch',
  // quality, the other checklist items
  'quality:unneeded',
  'quality:test-policy',
  'quality:test-restates-code',
  'quality:test-getter-setter',
  'quality:test-mocks-only',
  'quality:test-duplicate-layer',
  'quality:test-stale-title',
  'quality:test-text-only',
  'quality:conventions',
  'quality:duplicate-helper',
  'quality:long-function',
  'quality:unused-export',
  // integration
  'integration:interface',
  'integration:link',
  // ui
  'ui:states',
  'ui:keyboard-focus',
  'ui:contrast-labels',
  'ui:components-tokens',
  'ui:design-fidelity',
  // smell
  'smell:restating-comment',
  'smell:defensive-check',
  'smell:swallowed-catch',
  'smell:single-implementation',
  'smell:forwarding-wrapper',
  'smell:unused-option',
  'smell:dead-code',
  'smell:near-duplicate',
  'smell:noisy-logging',
  'smell:magic-value',
  'smell:glossary-drift',
] as const;

/** The five generic defect classes, ids of the list only for a ticket claimed at or after GENERIC_KINDS_FROM: a new id is a code change behind a new cut-off. */
const GENERIC_KINDS: readonly string[] = ['quality:poison-item', 'quality:unbounded-expansion', 'quality:stale-snapshot', 'quality:partial-failure-replay', 'quality:one-not-many'];

/** The id for a finding no listed id fits; it is valid and never counted. */
export const OTHER_KIND = 'other';

/** What a written id may look like: one lower-case segment, or two joined by a colon. The reader and the writer both hold a mark to it, so a value that is not an id is never part of a record. */
export const KIND_SYNTAX = /^[a-z0-9][a-z0-9-]*(?::[a-z0-9][a-z0-9-]*)?$/;

const FAMILY = /^(lens|slop):([a-z0-9][a-z0-9-]*)$/;

/**
 * True when `id` may be recorded: an id of the list, `other`, `slop:` and one segment (the kind of a slop hit), or `lens:` and the name of a team lens. A built-in lens name is no team lens: a built-in
 * lens's findings carry a kind of the list.
 */
export function kindValid(id: string): boolean {
  if ((FINDING_KINDS as readonly string[]).includes(id) || id === OTHER_KIND) return true;
  const family = FAMILY.exec(id);
  if (family === null) return false;
  return family[1] === 'slop' || !(BUILT_IN_LENS_NAMES as readonly string[]).includes(family[2]);
}

/** The list as a refusal prints it; `earlier` (a ticket claimed before GENERIC_KINDS_FROM) leaves out the five generic ids, which that ticket may not use. */
export const kindListText = (earlier = false): string => `one of: ${(earlier ? FINDING_KINDS.filter((k) => !GENERIC_KINDS.includes(k)) : FINDING_KINDS).join(', ')}, lens:<team lens name>, slop:<slop kind>, ${OTHER_KIND}`;

/**
 * What one ticket's review record tells a count across tickets: the distinct kind ids of its Must and Should findings in code-point order (a Nice, a finding the judge dropped and `other` are left out), how
 * many Must and Should findings the judge did not drop, and how many of those are `other`. A finding is counted by the id recorded on it, whatever risk mark it also carries. An empty result for a ticket with
 * no version 2 review record.
 */
export function countedKinds(snapshot: RepoSnapshot, id: string): { kinds: string[]; findings: number; other: number } {
  const rec = workOf(snapshot, id)?.rounds;
  const kinds = new Set<string>();
  let findings = 0;
  let other = 0;
  if (rec !== undefined && rec.version === 2) {
    for (const at of placedRounds(rec)) {
      for (const f of at.round.findings) {
        if (f.severity === 'Nice' || f.state === 'dropped') continue;
        findings++;
        if (f.kind === OTHER_KIND) other++;
        else if (f.kind !== undefined) kinds.add(f.kind);
      }
    }
  }
  return { kinds: [...kinds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), findings, other };
}

/**
 * Each Must and Should of a version 2 review record with no kind, or with a kind that is not on the list, as a record problem at its line, in line order. None when the ticket was claimed before FINDING_KIND_FROM
 * (it keeps the rules it was claimed under) or when there is no version 2 record. A failed claim read is not before the cut-off, so the rule applies. A Nice finding is not held to a kind. One of the five generic ids is refused
 * for a ticket claimed before GENERIC_KINDS_FROM, as an id outside the list is.
 */
export function kindProblems(snapshot: RepoSnapshot, id: string): { line: number; reason: string }[] {
  const rec = workOf(snapshot, id)?.rounds;
  if (rec === undefined || rec.version !== 2 || claimPinBefore(snapshot, id, FINDING_KIND_FROM)) return [];
  const out: { line: number; reason: string }[] = [];
  const earlier = claimPinBefore(snapshot, id, GENERIC_KINDS_FROM);
  for (const at of placedRounds(rec)) {
    for (const f of at.round.findings) {
      if (f.severity === 'Nice') continue;
      const where = `round ${at.p} of cycle ${at.cycle}, finding ${f.n ?? '?'}`;
      if (f.kind === undefined) out.push({ line: f.line, reason: `${where}: no kind; end the finding with " — kind: <id>", ${kindListText(earlier)}` });
      else if (!kindValid(f.kind)) out.push({ line: f.line, reason: `${where}: kind ${f.kind} is not on the list; use ${kindListText(earlier)}` });
      else if (earlier && GENERIC_KINDS.includes(f.kind)) out.push({ line: f.line, reason: `${where}: kind ${f.kind} is on the list from ruleset ${GENERIC_KINDS_FROM}; this ticket was claimed earlier, use another id of the list or other` });
    }
  }
  return out.sort((a, b) => a.line - b.line);
}
