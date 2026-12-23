// SKILL-03 target layout (D-108, D-113, D-119): which files `accord skills sync` writes, and where, for one
// repository's `roles:` and `runtimes:`. The runtime-to-directory table is fixed in source and is never read
// from config — a configurable target path is a free-text path component, and there is then nothing stopping
// a `..` segment from reaching outside the repository (T-06-01).
import { renderSkill, skillLoads } from './render.js';
import { skills } from '../generated/skills.js';
import type { SkillKey } from '../generated/skills.js';
import type { AccordConfig } from '../model/snapshot.js';

export interface SkillFile {
  path: string; // repo-relative, forward slashes, never a native separator (D-51)
  text: string;
}

// Claude Code reads .claude/skills/ only; Codex reads .agents/skills/ only; Cursor and Copilot read both.
// One text, two paths — never two texts (D-108).
const DIRS: Record<AccordConfig['runtimes'][number], readonly string[]> = {
  claude: ['.claude/skills'],
  codex: ['.agents/skills'],
  cursor: ['.claude/skills', '.agents/skills'],
  copilot: ['.claude/skills', '.agents/skills'],
};

// Code-point order, never a locale-aware compare, so the output is identical on every host.
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Every file this configuration installs, sorted by path. A role with no definition in the generated module
 * contributes nothing, so a roster naming a role whose workflow has not been authored yet is not an error.
 *
 * Paths are composed by string concatenation: node:path is banned in core (CORE-01) and a `join` would emit
 * a backslash on Windows, which would then be written into a file and printed to a terminal (D-51).
 *
 * Pure: reads the config and the generated module only, and returns the same list on every call.
 */
/**
 * The target directories this configuration declares, whether or not any role renders into them. The
 * orphan scan (D-113) needs exactly this: a roster whose every role is still unauthored writes no file
 * and must still be able to report an `accord-*` directory a previous roster left behind.
 */
export function skillDirs(config: AccordConfig): string[] {
  return [...new Set(config.runtimes.flatMap((r) => DIRS[r]))].sort(cmp);
}

/**
 * Every directory the table can produce, for any roster at all. This is the set the orphan scan (D-113)
 * opens: a directory abandoned by dropping a runtime is by definition no longer in the declared subset,
 * so a scan over `skillDirs(config)` can never reach it. `skillDirs(config)` remains the **write** set —
 * it is what `skillTargets` composes its paths from, and that is unchanged.
 *
 * Takes no argument on purpose. It reads the `DIRS` literal and nothing else, so T-06-01 holds a
 * fortiori here: widening the scan drops the config input rather than adding one, and no user-supplied
 * string can enter a path through this function.
 */
export function allSkillDirs(): string[] {
  return [...new Set(Object.values(DIRS).flat())].sort(cmp);
}

/** Spec §6: `/accord` and the command skills a person calls on their own (upgrade, audit, debug, onboard, config, resolve-pr, review-pr), by source directory. Queue, continue, pick up and new are no commands: their texts are the files `accord/queue.md`, `accord/continue.md`, `accord/pickup.md` and `accord/new.md` (with `accord/new-epic.md`) that `/accord` loads (Phase 8.3 D-03), the intent stage is the file `accord/intent.md` with `accord/intent-discuss.md` and `accord/intent-research.md`, the approach stage is `accord/approach.md` with `accord/approach-approval.md` and `accord/approach-critique.md`, the plan stage is `accord/plan.md` with `accord/plan-baseline.md`, `accord/plan-critique.md` and `accord/plan-legacy-round1.md`, the build stage is `accord/build.md` with `accord/build-waves.md` and `accord/build-no-plan.md`, the review stage is `accord/review.md` with `accord/review-record.md` and `accord/review-security.md`, and the verify stage is `accord/verify.md` with `accord/verify-ci.md`, `accord/verify-deferred.md` and `accord/verify-writer.md` (D-04): no lane M stage is a command. Installed whatever `roles:` says. */
export const STAGES: readonly string[] = ['accord', 'upgrade', 'audit', 'debug', 'onboard', 'config', 'resolve-pr', 'review-pr'];

/**
 * Phase 8.3 D-04: the file of the accord skill folder `/accord` reads for a lane M stage, keyed by the stage the anchor prints (`intent`, `plan`, `build`, `review`, `verify`, `done`)
 * or by the approach stage (`approach`, which the anchor shows as `intent`). Each fold of a stage skill into the accord folder adds its entry, so a stage with no entry would be one whose
 * command still runs; none is left. The stage section of the accord SKILL.md names every file here, and a test ties the two.
 */
export const STAGE_FILES: Readonly<Record<string, string>> = {
  intent: 'intent.md',
  approach: 'approach.md',
  plan: 'plan.md',
  build: 'build.md',
  review: 'review.md',
  verify: 'verify.md',
  done: 'verify.md',
};

/** Facts about a ticket that move its stage file off the plain stage-to-file map (the routing exceptions `continue.md` once held in prose). */
export interface StageFileFacts {
  /** The ticket's `## Approach` holds a draft or a `- Rejected:` line: at stage `intent` the approach stage is the one to work. */
  approach?: boolean;
  /** The team turned the plan stage off for the ticket's lane. */
  planOff?: boolean;
  /** The team turned the review stage off for the ticket's lane. */
  reviewOff?: boolean;
}

/** What `Stage file:` names for a lane M ticket whose review stage is off, at the stage after build: the review-off section of review-security.md, then verify.md. */
export const REVIEW_OFF_FILE = 'review-security.md, section "With the review stage off", then verify.md';

/**
 * Phase 8.3 D-04, Phase 10 D-13: the file of the accord skill folder to read for a ticket at `lane` and `stage`, as `accord anchor` prints them: `lane-s.md` for lane S, `lane-r.md` for lane R,
 * `STAGE_FILES[stage]` for lanes M, L and P (read alike), otherwise undefined. `facts` carry the exceptions: a ticket at `intent` whose `## Approach` holds content, or whose intent and discuss steps are done, names `approach.md`; with the plan stage
 * off the plan stage names `build.md`; with the review stage off the stage after build (`verify`) names the review-off line. `done` names `verify.md` through the map.
 * The result comes from this fixed map and never from repository text, so a hook may print it as it is.
 */
export function stageFile(lane: string | undefined, stage: string | undefined, facts: StageFileFacts = {}): string | undefined {
  if (lane === 'S') return 'lane-s.md';
  if (lane === 'R') return 'lane-r.md';
  if ((lane !== 'M' && lane !== 'L' && lane !== 'P') || stage === undefined || !Object.hasOwn(STAGE_FILES, stage)) return undefined;
  if (stage === 'intent' && facts.approach === true) return STAGE_FILES.approach;
  if (stage === 'plan' && facts.planOff === true) return STAGE_FILES.build;
  if (stage === 'verify' && facts.reviewOff === true) return REVIEW_OFF_FILE;
  return STAGE_FILES[stage];
}

/** The installed directory name: `accord` is invoked as `/accord`, every other source directory X as `accord-X`. */
export function installedName(dir: string): string {
  return dir === 'accord' ? 'accord' : 'accord-' + dir;
}

export function skillTargets(config: AccordConfig): SkillFile[] {
  const dirs = skillDirs(config);
  const out: SkillFile[] = [];
  // The stage skills replace the 0.1.0 `ba` and `dev` roles; `roles:` keeps them so no config breaks.
  const sources = [...STAGES, ...config.roles.filter((r) => r !== 'ba' && r !== 'dev')];
  for (const source of sources) {
    const key = (source + '/SKILL.md') as SkillKey;
    if (!Object.hasOwn(skills, key)) continue;
    // D-108: the rendered filename is the entry's basename, which is what makes a `./prototype.md`
    // reference inside the skill's SKILL.md resolve in both target directories rather than one.
    const loaded = skillLoads(key).map((entry) => ({ name: entry.split('/').at(-1) as string, text: renderSkill(entry) }));
    const text = renderSkill(key);
    for (const dir of dirs) {
      const base = dir + '/' + installedName(source) + '/';
      out.push({ path: base + 'SKILL.md', text });
      for (const file of loaded) out.push({ path: base + file.name, text: file.text });
    }
  }
  return out.sort((a, b) => cmp(a.path, b.path));
}
