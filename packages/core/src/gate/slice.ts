// Phase 15 D-31, D-10: what `accord gate done <id> --slice <n>` judges. A slice below the last judges its own `covers:` criteria and the tasks of slices 1..n; the last slice judges the whole ticket.
// Pure: reads the snapshot's plan only. The CLI validates `--slice` through `sliceScope` (undefined is exit 2), and gateDone stamps the restricted scope on the snapshot it runs.
import type { RepoSnapshot } from '../model/snapshot.js';
import { SLICE_CHECKS_FROM, claimPinBefore } from '../round/pin.js';
import { workOf } from './work.js';

const AC_TOKEN = /^@(ac-[1-9][0-9]*)$/;

export interface SliceScope {
  n: number; // the slice the run is for
  of: number; // the plan's last slice number (m)
  last: boolean; // n = m, or the ledger records a task of a later slice: the full set is judged and nothing is restricted
  widened?: true; // n < m, but the ledger holds a task of a later slice, so the slice's own pull request carries later work and the whole ticket is judged (review C-CR-01)
  criteria: number; // how many criteria the run judges: the slice's `@ac-n` tokens and the `earlier` ones, or every tagged scenario of the ticket for the last slice
  tags?: string[]; // `ac-n` tags of the slice's covers: set; absent for the last slice
  earlier?: string[]; // GitHub #523 (item 3): `ac-n` tags of the earlier slices this slice's diff changes the files of (all earlier slices when the host could not tell), judged again with `tags`; absent when none
  tasks?: number[]; // task numbers of slices 1..n; absent for the last slice
}

/** The scope of slice `n` of ticket `id`, or undefined when the ticket has no slice sections, `n` is no whole number or lies outside 1..m, or the plan holds no slice with that number. */
export function sliceScope(snapshot: RepoSnapshot, id: string, n: number): SliceScope | undefined {
  const slices = workOf(snapshot, id)?.plan?.slices;
  if (slices === undefined || slices.length === 0 || !Number.isSafeInteger(n)) return undefined;
  const of = Math.max(...slices.map((s) => s.n));
  const slice = slices.find((s) => s.n === n);
  if (n < 1 || n > of || slice === undefined) return undefined;
  // Review C-CR-01: a slice pull request below the last that carries a later slice's task in the ledger is not a slice of its own any more (the author built the later slices on this branch), so
  // it is judged whole. The ledger is part of the branch, so the evidence is the branch's, not its name.
  const built = workOf(snapshot, id)?.ledger?.done ?? {};
  // Phase 08.9.3 D-14, Ruling R10: only a later slice of the SAME repository as this slice widens it. The ledger lines of another repository's slice are written on this branch while its code lives in that clone, so
  // widening on them would fail CI on an open earlier pull request; the later slice's own run judges them again.
  const widened = n < of && slices.some((s) => s.n > n && s.repo === slice.repo && s.tasks.some((t) => Object.hasOwn(built, String(t))));
  if (n === of || widened) {
    const tagged = new Set((Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].scenarios : []).flatMap((s) => (s.acTag === undefined ? [] : [s.acTag])));
    return { n, of, last: true, ...(widened ? { widened: true as const } : {}), criteria: tagged.size };
  }
  const tags = [...new Set(slice.covers.flatMap((t) => AC_TOKEN.exec(t)?.[1] ?? []))];
  const tasks = [...new Set(slices.filter((s) => s.n <= n).flatMap((s) => s.tasks))];
  const earlier = touchedTags(snapshot, id, n, slices, tags);
  return { n, of, last: false, criteria: tags.length + earlier.length, tags, ...(earlier.length === 0 ? {} : { earlier }), tasks };
}

/**
 * GitHub #523 (item 3): the `ac-n` tags, not already the slice's own, of the earlier slices of this repository whose delivered files slice `n`'s diff changes, from the host's `sliceTouched` fact. A fact that is an error, one read
 * for another slice, and a fact that names a slice the plan does not list count every earlier slice (fail closed). Nothing for a ticket claimed before SLICE_CHECKS_FROM, a slice of another repository and a run with no fact.
 */
function touchedTags(snapshot: RepoSnapshot, id: string, n: number, slices: { n: number; repo?: string; covers: string[] }[], own: string[]): string[] {
  const fact = Object.hasOwn(snapshot.sliceTouched ?? {}, id) ? snapshot.sliceTouched![id] : undefined;
  const slice = slices.find((s) => s.n === n);
  if (fact === undefined || slice === undefined || slice.repo !== undefined || claimPinBefore(snapshot, id, SLICE_CHECKS_FROM)) return [];
  const earlier = slices.filter((s) => s.n < n && s.repo === undefined);
  const readable = 'error' in fact || fact.n !== n ? undefined : fact.touched;
  const judged = readable === undefined || readable.some((t) => !earlier.some((s) => s.n === t.slice)) ? earlier : earlier.filter((s) => readable.some((t) => t.slice === s.n));
  return [...new Set(judged.flatMap((s) => s.covers.flatMap((t) => AC_TOKEN.exec(t)?.[1] ?? [])))].filter((t) => !own.includes(t));
}
