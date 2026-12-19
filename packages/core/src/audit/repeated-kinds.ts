// The finding kinds that finished tickets repeat: `accord audit` hands this the kinds each counted done ticket recorded, and it names the kinds two or more tickets hold, as gaps whose fix is a draft
// ticket for a conventions line and the check that enforces it. Pure: no node import, no filesystem, no git.
import type { AuditGap } from './conventions.js';
import { SAFE_ID } from './hygiene.js';

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** How many ticket ids a gap names before `and <k> more`. */
export const KIND_IDS_SHOWN = 5;

/**
 * `tickets` with every `lens:` or `slop:` kind dropped whose name `exists` does not know: a recorded kind that names no lens file and no slop pattern is a word nobody can act on, so it is not counted. Any other kind is
 * kept without asking. `skipped` lists each dropped kind once with the ids of its tickets, both in code-point order. Names are compared exactly as given.
 */
export function existingKinds(
  tickets: readonly { id: string; kinds: readonly string[] }[],
  exists: (family: 'lens' | 'slop', name: string) => boolean,
): { tickets: { id: string; kinds: string[] }[]; skipped: { kind: string; ids: string[] }[] } {
  const left = new Map<string, Set<string>>();
  const kept = tickets.map((t) => ({
    id: t.id,
    kinds: t.kinds.filter((kind) => {
      const at = kind.indexOf(':');
      const family = at < 0 ? '' : kind.slice(0, at);
      if ((family !== 'lens' && family !== 'slop') || exists(family, kind.slice(at + 1))) return true;
      const ids = left.get(kind);
      if (ids === undefined) left.set(kind, new Set([t.id]));
      else ids.add(t.id);
      return false;
    }),
  }));
  const skipped = [...left].map(([kind, ids]) => ({ kind, ids: [...ids].sort(cmp) })).sort((a, b) => cmp(a.kind, b.kind));
  return { tickets: kept, skipped };
}

/** The kinds that two or more of `tickets` hold, in code-point order, each with the ids of its tickets in code-point order. A kind a ticket names twice counts once for it. */
export function repeatedKinds(tickets: readonly { id: string; kinds: readonly string[] }[]): { kind: string; ids: string[] }[] {
  const byKind = new Map<string, Set<string>>();
  for (const t of tickets) {
    for (const kind of t.kinds) {
      const ids = byKind.get(kind);
      if (ids === undefined) byKind.set(kind, new Set([t.id]));
      else ids.add(t.id);
    }
  }
  return [...byKind]
    .filter(([, ids]) => ids.size >= 2)
    .map(([kind, ids]) => ({ kind, ids: [...ids].sort(cmp) }))
    .sort((a, b) => cmp(a.kind, b.kind));
}

/**
 * One `finding-kind-repeated` gap per repeated kind, in the order given. Only ids a command line may carry (SAFE_ID) are counted and named, at most KIND_IDS_SHOWN of them and `and <k> more`; a kind left with
 * fewer than two such tickets gives no gap. The fix only proposes a draft ticket: the audit never changes code or configuration.
 */
export function kindGaps(repeated: readonly { kind: string; ids: readonly string[] }[]): AuditGap[] {
  return repeated.flatMap((r) => {
    const ids = r.ids.filter((id) => SAFE_ID.test(id));
    if (ids.length < 2) return [];
    const rest = ids.length - KIND_IDS_SHOWN;
    return [
      {
        id: 'finding-kind-repeated',
        text: `${r.kind} was reported in ${ids.length} done tickets: ${ids.slice(0, KIND_IDS_SHOWN).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`,
        fix: `queue a draft ticket with /accord queue <idea> to add a conventions.md line for ${r.kind} and the check that enforces it, on the owner's yes; the audit never changes code or configuration`,
      },
    ];
  });
}
