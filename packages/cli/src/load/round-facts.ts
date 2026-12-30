// ST-LN-57: the facts the review gate reads from git: each round's head bound or not, its range with the commit kinds,
// the pin at the first round. Every git error fails closed (ledger Rulings 18, 23, 25).
import { execFileSync } from 'node:child_process';
import { mapLayoutOf, mapPathOf, ownRecordsOnly, pinAllowsV1, pinOf, sliceRecordFile, stageOff, workOf } from '@accord-dev/accord-core';
import type { HeadFact, RangeCommit, RecordPin, RepoSnapshot, RoundFacts } from '@accord-dev/accord-core';
import { catBatch, defaultRefOf } from './fs.js';
import { readHistory } from './record-history.js';
import type { RecordHistory } from './record-history.js';
import { nearestCode, readWalk, reach } from './walk.js';
import type { Walk } from './walk.js';

const GIT = {
  encoding: 'utf8' as const,
  stdio: ['pipe', 'pipe', 'pipe'] as ['pipe', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
  env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
};

/** git's first non-blank stderr line without "fatal: ", else the error's own message; always one line (a multi-line message joins its non-blank lines with ": "). */
export function whyGit(e: unknown): string {
  const stderr = String((e as { stderr?: string }).stderr ?? '').split('\n').find((l) => l.trim() !== '');
  const own = ((e as Error).message ?? 'git failed').split('\n').map((l) => l.trim()).filter((l) => l !== '').join(': ');
  return (stderr ?? own).replace(/^fatal: /, '').trim();
}

/** A git failure that turns into the facts' error. */
class FactError extends Error {}

/** The typed heads resolved to full commit shas in one `git cat-file --batch-check`; undefined for one that names no commit. */
function resolveHeads(root: string, heads: (string | undefined)[]): (string | undefined)[] {
  const asked = heads.flatMap((h, i) => (h === undefined ? [] : [{ h, i }]));
  const out: (string | undefined)[] = heads.map(() => undefined);
  if (asked.length === 0) return out;
  let raw: string;
  try {
    raw = execFileSync('git', ['cat-file', '--batch-check'], { cwd: root, ...GIT, input: asked.map(({ h }) => `${h}^{commit}\n`).join('') });
  } catch (e) {
    throw new FactError('git cat-file --batch-check failed: ' + whyGit(e));
  }
  const lines = raw.split('\n');
  asked.forEach(({ i }, k) => {
    const m = /^([0-9a-f]{40,64}) commit \d+$/.exec(lines[k] ?? '');
    if (m !== null) out[i] = m[1];
  });
  return out;
}

/** True when `x` is `y` or an ancestor of it; only `git merge-base --is-ancestor` exit 1 means no, any other failure is an error. */
function isAncestorOrSelf(root: string, walk: Walk, x: string, y: string, reached: (sha: string) => Set<string>): boolean {
  if (x === y) return true;
  const xIn = walk.commits.has(x);
  if (xIn && walk.commits.has(y)) return reached(y).has(x);
  if (xIn) return false;
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', x, y], { cwd: root, ...GIT });
    return true;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw new FactError(`git merge-base --is-ancestor ${x} ${y} failed: ${whyGit(e)}`);
  }
}

/** The first parent of a commit; the commit itself when it has none. */
function firstParent(root: string, walk: Walk, sha: string): string {
  const inWalk = walk.commits.get(sha);
  if (inWalk !== undefined) return inWalk.parents[0] ?? sha;
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', sha + '^'], { cwd: root, ...GIT }).trim().toLowerCase();
  } catch {
    return sha;
  }
}

function pinsOf(h: RecordHistory): Pick<Extract<RoundFacts, { heads: unknown }>, 'pin' | 'pinAt' | 'basePin' | 'baseAt'> {
  return {
    ...(h.pin === undefined ? {} : { pin: h.pin }),
    ...(h.pinAt === undefined ? {} : { pinAt: h.pinAt }),
    ...(h.basePin === undefined ? {} : { basePin: h.basePin }),
    ...(h.baseAt === undefined ? {} : { baseAt: h.baseAt }),
  };
}

/**
 * The commits each later slice of this repository was built with, last slice first: those on HEAD's own line (first parents) from the commit that first wrote the slice's record file, `slices/<n>.md`, which only slice n's
 * branch writes and which `accord worktree slice` commits when it opens the slice. A commit that came in through a merge, a fix of the earlier slice say, is not on that line; a slice with no such commit has none. Read from
 * the walk alone, so no branch, pull request or fetch changes the answer. This repository's first slice, after slices of other repositories, is built on the claim branch with no such file: every commit of the line after
 * the plan's `baseline:` that changes more than records is its own, as no earlier slice has code here.
 */
function builtForSlices(walk: Walk, snapshot: RepoSnapshot, id: string): Set<string>[] {
  const plan = workOf(snapshot, id)?.plan;
  const slices = (plan?.slices ?? []).filter((s) => s.repo === undefined).sort((x, y) => y.n - x.n);
  const firstHere = slices[slices.length - 1]?.n;
  if (firstHere === undefined || slices[0].n === 1) return [];
  const isMap = mapPathOf(mapLayoutOf(snapshot));
  const line: string[] = [];
  for (let sha: string | undefined = snapshot.git!.commit.toLowerCase(); sha !== undefined && walk.commits.has(sha); sha = walk.commits.get(sha)!.parents[0]) line.push(sha);
  return slices.flatMap(({ n }) => {
    if (n === firstHere) {
      const baseline = plan?.baseline?.toLowerCase();
      const at = n === 1 || baseline === undefined ? -1 : line.findIndex((sha) => sha.startsWith(baseline));
      return at === -1 ? [] : [new Set(line.slice(0, at).filter((sha) => !ownRecordsOnly(id, walk.commits.get(sha)!.files, isMap)))];
    }
    const first = line.map((sha) => walk.commits.get(sha)!.files.includes(sliceRecordFile(id, n))).lastIndexOf(true);
    return first === -1 ? [] : [new Set(line.slice(0, first + 1))];
  });
}

function read(root: string, snapshot: RepoSnapshot, id: string): RoundFacts | undefined {
  const lane = snapshot.tickets[id]?.frontmatter?.lane;
  const rec = snapshot.work?.[id]?.rounds;
  if (lane === undefined || rec === undefined || snapshot.git === undefined) return undefined;
  const typed = rec.cycles.flatMap((c) => c.rounds.map((r) => r.head?.toLowerCase()));
  if (typed.length === 0) return undefined;
  const def = defaultRefOf(root);
  const baseline = snapshot.work?.[id]?.plan?.baseline;
  const where = { ...(def === undefined ? {} : { def }), ...(baseline === undefined ? {} : { baseline }) };
  const laneS = lane === 'S';
  const planOff = stageOff(snapshot, id, 'plan');

  // The high of round j: the nearest code commit from the first parent of its record commit, or from HEAD while it is not committed.
  const highs = (walk: Walk, history: RecordHistory): string[] => {
    const head = snapshot.git!.commit.toLowerCase();
    return typed.map((_, j) => {
      const record = history.rounds[j];
      return nearestCode(walk, record === undefined ? head : firstParent(root, walk, record), id, mapPathOf(mapLayoutOf(snapshot)));
    });
  };

  if (rec.version !== 2) {
    const history = readHistory(root, id, undefined, snapshot.config?.accord, where);
    if ('error' in history) return { error: history.error };
    if (pinAllowsV1(history.pin, history.basePin)) return { ...pinsOf(history), heads: [], ranges: [] };
    const walk = readWalk(root, { laneS, def, baseline, planOff });
    if ('error' in walk) return { error: walk.error };
    if (def !== undefined && walk.order.length === 0) return { ...pinsOf(history), skip: 'on-default', heads: [], ranges: [] };
    return { ...pinsOf(history), heads: highs(walk, history).map((high) => ({ high })), ranges: [] };
  }

  const walk = readWalk(root, { laneS, def, baseline, planOff });
  if ('error' in walk) return { error: walk.error };
  if (def !== undefined && walk.order.length === 0) return { skip: 'on-default', heads: [], ranges: [] };
  const history = readHistory(root, id, walk, snapshot.config?.accord, where);
  if ('error' in history) return { error: history.error };
  const resolved = resolveHeads(root, typed);
  const high = highs(walk, history);
  const pins = pinsOf(history);

  const memo = new Map<string, Set<string>>();
  const reached = (sha: string): Set<string> => {
    let set = memo.get(sha);
    if (set === undefined) memo.set(sha, (set = reach(walk, sha)));
    return set;
  };
  // A head that names no commit cannot be placed: its bound, and the bound of the head after it, is unknown.
  const heads: HeadFact[] = high.map((top, j) => {
    const h = resolved[j];
    const low = j === 0 ? undefined : resolved[j - 1];
    const known = h !== undefined && (j === 0 || low !== undefined);
    const bound = !known ? 'unknown' : (low === undefined || isAncestorOrSelf(root, walk, low, h, reached)) && isAncestorOrSelf(root, walk, h, top, reached);
    return { high: top, ...(low === undefined ? {} : { low }), bound };
  });
  if (resolved.some((h) => h === undefined)) return { ...pins, heads, ranges: typed.map(() => []) };

  // Range j: the walk commits reachable from the next head (from HEAD for the last round) and not from this one, oldest first.
  const episodic = new Set(history.episodes.flatMap((e) => [...e.commits]));
  const tip = snapshot.git.commit.toLowerCase();
  const built = builtForSlices(walk, snapshot, id);
  const ranges: RangeCommit[][] = (resolved as string[]).map((h, j) => {
    const upTo = reached(j + 1 < resolved.length ? (resolved[j + 1] as string) : tip);
    const below = reached(h);
    // The slices this round's head holds nothing of: their own commits after it are the slice's build, not the fix of this round. Only up to the next round's head, whose review read them: after the last round no round has
    // read the slice, and its code is asked for like any other.
    const later = j + 1 >= resolved.length ? [] : built.filter((own) => ![...own].some((sha) => below.has(sha)));
    return walk.order
      .filter((sha) => upTo.has(sha) && !below.has(sha))
      .reverse()
      .map((sha) => {
        const c = walk.commits.get(sha)!;
        return { sha, kind: c.parents.length > 1 ? 'merge' : episodic.has(sha) ? 'episode' : 'commit', files: c.files, ...(later.some((own) => own.has(sha)) ? { sliceBuild: true } : {}) } as RangeCommit;
      });
  });
  return { ...pins, heads, ranges };
}

/**
 * The round facts of one ticket, or undefined when it has no lane, no round in review.md, or the snapshot has no HEAD.
 * A version 1 record whose pin allows it needs no walk; any git error is `{ error }`.
 */
export function roundFactsFor(root: string, snapshot: RepoSnapshot, id: string): RoundFacts | undefined {
  try {
    return read(root, snapshot, id);
  } catch (e) {
    if (e instanceof FactError) return { error: e.message };
    return { error: 'git failed reading the review rounds: ' + whyGit(e) };
  }
}

/** `snapshot` with roundFacts[id] set; `snapshot` itself when the ticket has none. */
export function withRoundFacts(root: string, snapshot: RepoSnapshot, id: string): RepoSnapshot {
  const facts = roundFactsFor(root, snapshot, id);
  return facts === undefined ? snapshot : { ...snapshot, roundFacts: { ...snapshot.roundFacts, [id]: facts } };
}

const RECORD_FILE = { plan: 'plan-review.md', approach: 'approach-review.md' } as const;

/** The pin in accord/config.yml at `sha`; undefined when there is no config there or it pins nothing. */
function pinAt(root: string, sha: string): string | undefined {
  const text = catBatch(root, [`${sha}:accord/config.yml`], 'the record pin')[0];
  return text === undefined ? undefined : pinOf(text);
}

/** `git merge-base`: exit 1 means no common commit, any other failure is an error. */
function mergeBase(root: string, a: string, b: string): string | undefined {
  try {
    return execFileSync('git', ['merge-base', a, b], { cwd: root, ...GIT }).trim().toLowerCase();
  } catch (e) {
    if ((e as { status?: number }).status === 1) return undefined;
    throw e;
  }
}

/**
 * ST-LN-91 D-11: the pin of one plan or approach record: in accord/config.yml at the oldest first-parent commit that adds or removes a
 * `## Round` line of the record (HEAD's pin while no round is committed), and at that commit's merge base with the default ref.
 * Any git failure is `{ error }`, which the grounds rule treats as the cut-off.
 */
function recordPinFor(root: string, snapshot: RepoSnapshot, id: string, kind: 'plan' | 'approach'): RecordPin {
  const file = RECORD_FILE[kind];
  try {
    const log = execFileSync(
      'git',
      [
        '-c', 'core.quotePath=false',
        '-c', 'log.showSignature=false', 'log', '--no-show-signature', '--first-parent', '--diff-merges=first-parent', '--reverse',
        '--format=%H', '-G^## Round ', 'HEAD', '--', `:(literal)accord/tickets/${id}/${file}`,
      ],
      { cwd: root, ...GIT },
    );
    const first = log.split('\n').find((l) => l.trim() !== '')?.trim().toLowerCase();
    const pin = first === undefined ? snapshot.config?.accord : pinAt(root, first);
    const def = defaultRefOf(root);
    const baseAt = def === undefined ? undefined : mergeBase(root, first ?? 'HEAD', def);
    const basePin = baseAt === undefined ? undefined : pinAt(root, baseAt);
    return { ...(pin === undefined ? {} : { pin }), ...(basePin === undefined ? {} : { basePin }) };
  } catch (e) {
    return { error: `git failed reading the pin of ${file}: ${whyGit(e)}` };
  }
}

/**
 * `snapshot` with recordPins[id][kind] set, for the grounds rule of `accord round --plan` and `--approach`; `snapshot` itself when the
 * record has no cycle with `minRounds` rounds (nothing is asked of it) or the snapshot has no HEAD. The grounds rule asks from round 2; the
 * plan fix check (ST-LN-91 D-14) asks after round 1, so `accord round --plan` passes 1.
 */
export function withRecordPins(root: string, snapshot: RepoSnapshot, id: string, kind: 'plan' | 'approach', minRounds = 2): RepoSnapshot {
  const rec = kind === 'plan' ? snapshot.work?.[id]?.planRounds : snapshot.work?.[id]?.approachRounds;
  if (rec === undefined || snapshot.git === undefined || !rec.cycles.some((c) => c.rounds.length >= minRounds)) return snapshot;
  const pin = recordPinFor(root, snapshot, id, kind);
  return { ...snapshot, recordPins: { ...snapshot.recordPins, [id]: { ...snapshot.recordPins?.[id], [kind]: pin } } };
}
