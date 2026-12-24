// How long each finished stage of a ticket took, from the author times of commits it already holds. Display only: accord records no time, and no gate, lint rule or round command reads a figure.
// Pure: no clock and no I/O; the CLI reads the commits and hands them over.
import type { Stage } from './stage.js';

/** A gap between two commits longer than this, in seconds, is shown apart as time with no commits. */
export const LONG_GAP_SECONDS = 3600;

/** One figure: the stage and its ready text, without the stage's name. A reader draws it and does not count. */
export interface StageTime {
  stage: Stage;
  text: string;
}

/** The boundaries of a ticket's stages, epoch seconds: `start` is where the first stage begins, and each later stage begins at the end of the one before it. */
export interface StageBoundaries {
  start: number | undefined;
  stages: readonly { stage: Stage; end: number | undefined }[];
}

const duration = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return '<1m';
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
};

/** `~2h22 (+5h33 no commits)`: the work, then the stretches with no commits when they make a minute or more. Each part is rounded down to whole minutes on its own. */
export function stageTimeText(seconds: number, idle: number): string {
  return '~' + duration(seconds) + (idle >= 60 ? ` (+${duration(idle)} no commits)` : '');
}

/**
 * One figure per stage whose two ends are known and in order; a stage with an end missing, or one that ends before it starts, has none, so no figure is ever guessed.
 * `times` holds the author time of every commit, in any order: the gaps between the two ends are summed, short ones as work and long ones apart.
 */
export function stageTimes(boundaries: StageBoundaries, times: readonly number[]): StageTime[] {
  const sorted = [...times].sort((a, b) => a - b);
  const out: StageTime[] = [];
  let start = boundaries.start;
  for (const { stage, end } of boundaries.stages) {
    const from = start;
    start = end;
    if (from === undefined || end === undefined || end < from) continue;
    let previous = from;
    let work = 0;
    let idle = 0;
    for (const t of [...sorted.filter((at) => at > from && at < end), end]) {
      const gap = t - previous;
      previous = t;
      if (gap > LONG_GAP_SECONDS) idle += gap;
      else work += gap;
    }
    out.push({ stage, text: stageTimeText(work, idle) });
  }
  return out;
}
