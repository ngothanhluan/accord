// The branches accord pushes besides a claim: a queued draft and a dropped ticket. When the team's `branch:` names new claims, such a branch is named the way that
// template names a claim, with `chore` as its type, so the team's branch rule holds for it too; with no such template it keeps its old name. A reader tells a side
// branch from a claim by content, never by name alone: its tip commit, or a commit it adds over the default branch, carries the queue or the drop subject of the ticket the name holds. Pure: no I/O.
import { renderSubject } from '../commits/subjects.js';
import type { AccordConfig } from '../model/snapshot.js';
import { branchTypesOf, renderBranch } from './branch.js';

/** The two side branches: the draft `accord new ticket --queue` pushes and the ticket `accord drop` pushes. */
export type SideKind = 'queue' | 'drop';

/** The part of a config the names and the subjects read. */
type SideConfig = Pick<AccordConfig, 'branch_types' | 'branch_slug_length' | 'commits'>;

/** The word `{type}` takes in the name of a side branch. */
const SIDE_TYPE = 'chore';

/** The title a drop has in its branch name, so the name reads `chore/<id>-drop`; it is rendered outside the team's slug length. */
const DROP_SLUG = 'drop';

/** The name a side branch has when no template names it: `backlog/<id in lower case>-<date>` for a draft, `drop/<id>` for a drop. */
function oldName(kind: SideKind, fields: { id: string; date: string }): string {
  return kind === 'queue' ? 'backlog/' + fields.id.toLowerCase() + '-' + fields.date : 'drop/' + fields.id;
}

/**
 * The branch name of a side branch and, when it keeps its old name for a reason the person should read, that reason in one sentence. `claimTemplate` is the template the
 * snapshot says names new claims, undefined when none does (the built-in `t/{id}`, or no `branch:`): the old name then stays. A drop keeps `drop/<id>` under a template with
 * no `{slug}`. A template with `{type}` needs `chore` among the team's `branch_types`; with none the old name stays and `warning` says so (the warning holds only fixed text and the
 * old name, never a title).
 */
export function sideBranchName(
  kind: SideKind,
  fields: { id: string; title?: string; date: string },
  claimTemplate: string | undefined,
  config: SideConfig | undefined,
): { name: string; warning?: string } {
  const old = oldName(kind, fields);
  if (claimTemplate === undefined) return { name: old };
  if (kind === 'drop' && !claimTemplate.includes('{slug}')) return { name: old };
  if (claimTemplate.includes('{type}') && !branchTypesOf(config).includes(SIDE_TYPE)) {
    return { name: old, warning: `branch_types has no ${SIDE_TYPE}, so this ${kind === 'queue' ? 'draft' : 'drop'} keeps the branch name ${old}` };
  }
  // the drop slug is a fixed word, so the team's `branch_slug_length` must not cut it
  const cut = kind === 'drop' ? { ...config, branch_slug_length: String(DROP_SLUG.length) } : config;
  return { name: renderBranch(claimTemplate, { id: fields.id, title: kind === 'drop' ? DROP_SLUG : fields.title, change: SIDE_TYPE }, cut) };
}

/** The subject of the one commit a side branch holds over the default branch: the queue subject or the drop subject of `id` under the team's templates. */
export function sideBranchSubject(kind: SideKind, id: string, config: Pick<AccordConfig, 'commits'> | undefined): string {
  return renderSubject(config, kind, id);
}

/** Whether a branch tip's `subject` is the queue or the drop subject of `id` (of `kind` alone when it is given): the content fact that makes a branch a side branch, not a claim. */
export function isSideBranchTip(subject: string, id: string, config: Pick<AccordConfig, 'commits'> | undefined, kind?: SideKind): boolean {
  return (kind === undefined ? (['queue', 'drop'] as const) : [kind]).some((k) => subject === sideBranchSubject(k, id, config));
}
