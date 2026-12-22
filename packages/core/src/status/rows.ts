// CLI-05 status rows (D-91, D-92, D-93): document data plus the two cheap derived columns.
// A row is a trace of what is written in the files, never a verdict — a verdict comes from `gate ready`.
import type { Lane, RepoSnapshot } from '../model/snapshot.js';
import { lintSnapshot } from '../lint/index.js';
import { isArchivedId } from '../archive/lookup.js';
import { scoped } from '../gate/index.js';
import { acHash, readyHash } from '../gate/hash.js';
import { resolveStrictness } from '../config/strictness.js';
import { issueLink, trackerKeyOf } from '../pr/tracker-line.js';
import { isTerminalStatus } from './closed.js';
import { DEFAULT_BRANCH_TEMPLATE, renderBranch } from './branch.js';
import { doneOnDefault, nextStep, progressOf } from './stage.js';
import type { Stage } from './stage.js';

export interface StatusRow {
  id: string; // file stem: 'LOGIN-1'
  type?: 'epic' | 'story' | 'bug'; // absent when the frontmatter failed the schema
  status?: 'draft' | 'open' | 'closed' | 'archived' | 'dropped'; // absent when the frontmatter failed the schema; 'archived' and 'dropped' are the D-93 filter, and 'closed' is a finished ticket still listed
  parent?: string; // the D-92 grouping axis
  ui: boolean; // D-21: the loader defaults it to false
  errors: number; // ticket-scoped error findings from the one repo-wide lint
  warnings: number; // ticket-scoped warning findings from the same lint
  ready: 'none' | 'ok' | 'stale'; // frontmatter ac_hash against acHash(scenarios); no ac_hash recorded is 'none'
  ticksVerified: number; // verified.length
  ticksTagged: number; // scenarios carrying an @ac-n tag
  ticksBinding: 'none' | 'bound' | 'stale'; // frontmatter verified_hash against acHash(scenarios) (D-76)
  tracker?: Record<string, string>; // adapter-keyed ids, values always strings
  link?: string; // the tracker issue's link, built from the stored key and the config; present only when there is one
  // Spec §3-§6: set on lane tickets only, so a 0.1.0 ticket's row is byte-identical to 0.1.0.
  title?: string; // ST-LN-2 D-07: lane rows only, so a 0.1.0 row stays byte-identical
  lane?: Lane;
  stage?: Stage;
  stagesOff?: string[]; // ST-LN-50 D-08: the stages the team turned off for this lane, in the order they run; present only when one is off, so a row without a switch stays as it was
  next?: string; // what follows an unwritten or unapproved intent; set only at stage intent, for lane S also at review, and for lane R at every stage
  tasksDone?: number;
  tasksTotal?: number;
  dependsOn?: string[]; // spec §5, as written
  blockedBy?: string[]; // dependsOn entries whose ticket is not done; an id neither done nor archived blocks, an archived id never does (location means finished)
  claimedBy?: string; // host-supplied author of the claim branch
  branch?: string; // the claim branch, or the name a new claim would use
  idleDays?: number; // whole days since the newest activity, present only when greater than stale_days
  waitingSince?: string; // Phase 15 D-22: ISO 8601 UTC time of the newest activity of a ticket verified on its claim branch and not yet done on the default ref, a pull request waiting for its merge; display only, no gate reads it
  claimPushed?: boolean; // whether the branch a waiting row's work is on is on a remote; false means no pull request can exist yet; absent when the loader could not say, so the row draws as before. Display only, no gate reads it
}

/**
 * Phase 15 D-22: how long a pull request has waited, as the text dashboard says it: whole minutes under an hour, whole hours under two days, else whole days. Pure: `now` is in milliseconds and a time
 * that does not parse gives undefined, so a row never fails to draw. The pane's `view.js` holds the same rule for its own draw (it is a plain script and cannot import this one).
 */
export function waitingAge(since: string, now: number): string | undefined {
  const at = Date.parse(since);
  if (Number.isNaN(at)) return undefined;
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

// Code-point order, never a locale-aware compare, so the goldens are identical on every host.
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 'none' when nothing is recorded, 'ok'/'bound' on an exact match, 'stale' otherwise. */
const compare = <T extends string>(recorded: string | undefined, current: string | undefined, match: T) =>
  recorded === undefined ? 'none' : recorded === current ? match : 'stale';

/** `{ stagesOff }` for lane M, L or P when the team turned a stage off for it; `{}` otherwise (lanes S and R have no switchable stage). */
function stagesOffOf(snapshot: RepoSnapshot, lane: Lane): { stagesOff?: string[] } {
  if (lane !== 'M' && lane !== 'L' && lane !== 'P') return {};
  const off = [...resolveStrictness(snapshot.config).stages[lane]];
  return off.length === 0 ? {} : { stagesOff: off };
}

/**
 * D-91: one `lintSnapshot` for the whole repository, split per ticket by `scoped`. `gateReady` and
 * `gateDone` are deliberately not called — a real gate for N tickets is N full-repo lints, and most
 * in-flight tickets would render fail: accurate and useless.
 *
 * Every ticket is returned, archived included; the D-93 filter and the `—` glyphs are the caller's.
 * A dependency counts as done on the default branch the host read (`snapshot.defaultRef`, BUG-LN-13 D-01), else in `plain`,
 * the checkout-only snapshot (spec §5, BUG-LN-2 D-04).
 * Pure: reads the snapshot only, never mutates it, and returns the same result on every call.
 */
export function statusRows(snapshot: RepoSnapshot, now?: number, plain?: RepoSnapshot): StatusRow[] {
  const { findings } = lintSnapshot(snapshot);
  return Object.values(snapshot.tickets)
    .map((ticket): StatusRow => {
      const fm = ticket.frontmatter;
      const mine = scoped(findings, ticket.id);
      const hash = acHash(ticket.scenarios);
      const progress = progressOf(snapshot, ticket);
      const deps = fm?.depends_on;
      const claims = snapshot.claims;
      const last = snapshot.lastActivity?.[ticket.id];
      const idle = now === undefined || last === undefined ? undefined : Math.floor((now - last) / 86400);
      const open = !isTerminalStatus(fm?.status) && progress?.stage !== 'done';
      const link = issueLink(snapshot.config, fm?.tracker, ticket.id);
      return {
        id: ticket.id,
        // D-54: optional fields are omitted, never set to undefined, so JSON.stringify is a stable golden.
        ...(fm?.type === undefined ? {} : { type: fm.type }),
        ...(fm?.status === undefined ? {} : { status: fm.status }),
        ...(fm?.parent === undefined ? {} : { parent: fm.parent }),
        ui: fm?.ui ?? false,
        errors: mine.filter((f) => f.level === 'error').length,
        warnings: mine.filter((f) => f.level === 'warning').length,
        ready: compare(fm?.ac_hash, readyHash(ticket), 'ok'),
        ticksVerified: fm?.verified?.length ?? 0,
        ticksTagged: ticket.scenarios.filter((s) => s.acTag !== undefined).length,
        ticksBinding: compare(fm?.verified_hash, hash, 'bound'),
        ...(fm?.tracker === undefined ? {} : { tracker: fm.tracker }),
        ...(link === undefined ? {} : { link }),
        // Lane rows only, so a 0.1.0 row never moves; progress is undefined exactly when lane is, the two
        // checks are for type narrowing.
        ...(fm?.lane === undefined || progress === undefined
          ? {}
          : {
              title: fm.title,
              lane: fm.lane,
              stage: progress.stage,
              ...stagesOffOf(snapshot, fm.lane),
              ...(progress.stage === 'intent' || (fm.lane === 'S' && progress.stage === 'review') || fm.lane === 'R'
                ? { next: nextStep(ticket, progress.stage as 'intent' | 'review' | 'research' | 'done') }
                : {}),
              tasksDone: progress.tasksDone,
              tasksTotal: progress.tasksTotal,
              ...(deps === undefined ? {} : { dependsOn: deps, blockedBy: deps.filter((d) => !isArchivedId(snapshot, d) && !doneOnDefault(snapshot, d, plain ?? snapshot)) }),
              ...(claims !== undefined && Object.hasOwn(claims, ticket.id) && !(snapshot.queued !== undefined && Object.hasOwn(snapshot.queued, ticket.id)) ? { claimedBy: claims[ticket.id] } : {}),
              branch:
                snapshot.claimBranches !== undefined && Object.hasOwn(snapshot.claimBranches, ticket.id)
                  ? snapshot.claimBranches[ticket.id]
                  : renderBranch(
                      snapshot.claimTemplate ?? DEFAULT_BRANCH_TEMPLATE,
                      { id: ticket.id, title: fm.title, ...(fm.change === undefined ? {} : { change: fm.change }), key: trackerKeyOf(snapshot.config, fm.tracker, ticket.id) },
                      snapshot.config,
                    ),
              ...(open && idle !== undefined && idle > Number(snapshot.config?.stale_days ?? '14') ? { idleDays: idle } : {}),
            }),
      };
    })
    // Outline order: a parentless row keys on its own id, so a parent sorts into the same
    // group as its children instead of into a separate block of orphans above them.
    .sort((a, b) => cmp(a.parent ?? a.id, b.parent ?? b.id) || cmp(a.id, b.id));
}

/**
 * Spec §6 `accord next`: lane tickets that passed Ready (approved at the current hash, and `ac_hash`,
 * which only a passing `gate ready` writes, matching the current criteria), have no task recorded yet, are not archived, wait on no dependency, and are unclaimed.
 * A lane R ticket is offered at its own stage research (ST-LN-94 94-ac-5).
 */
export function nextRows(rows: StatusRow[]): StatusRow[] {
  return rows.filter(
    (r) =>
      (r.stage === 'plan' || r.stage === 'build' || (r.lane === 'R' && r.stage === 'research')) &&
      r.tasksDone === 0 &&
      r.ready === 'ok' &&
      (r.blockedBy ?? []).length === 0 &&
      r.claimedBy === undefined &&
      !isTerminalStatus(r.status),
  );
}
