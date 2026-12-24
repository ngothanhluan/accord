// How long each finished stage of a ticket took, worked out from commit times alone: the figure is approximate, a long stretch with no commit is shown apart, and nothing is guessed.
import { expect, it } from 'vitest';
import { finishedStages, LONG_GAP_SECONDS, stageTimes, stageTimeText } from '../src/index.js';

const T = 1_750_000_000;
const min = (m: number): number => T + m * 60;

/** The one figure of a build that starts at `from` and ends at `to`, over the commit times `times`. */
const build = (from: number, to: number, times: number[] = [from, to]): string | undefined =>
  stageTimes({ start: from, stages: [{ stage: 'build', end: to }] }, times)[0]?.text;

it('risk:regression a build with one long stretch with no commit shows the work and the stretch apart, and a plan before it has its own figure', () => {
  const times = [min(-10), min(0), min(50), min(100), min(433), min(475)];
  const boundaries = { start: min(-10), stages: [{ stage: 'plan' as const, end: min(0) }, { stage: 'build' as const, end: min(475) }] };
  expect(stageTimes(boundaries, times)).toEqual([
    { stage: 'plan', text: '~10m' },
    { stage: 'build', text: '~2h22 (+5h33 no commits)' },
  ]);
  // without the long gap the second part is absent
  expect(build(min(0), min(100), [min(0), min(50), min(100)])).toBe('~1h40');
  // the order the times arrive in changes nothing, and a time outside the two ends is not read
  expect(build(min(0), min(475), [min(475), min(100), min(900), min(433), min(0), min(-500), min(50)])).toBe('~2h22 (+5h33 no commits)');
});

it('risk:complex-branching a gap of an hour is work and one second more is a stretch with no commits, and figures are whole minutes rounded down', () => {
  expect(LONG_GAP_SECONDS).toBe(3600);
  expect(build(T, T + 3600)).toBe('~1h00');
  expect(build(T, T + 3601)).toBe('~<1m (+1h00 no commits)');
  expect(build(T, T + 59)).toBe('~<1m');
  expect(build(T, T + 60)).toBe('~1m');
  expect(build(T, T + 3599)).toBe('~59m');
  // one commit at both ends
  expect(build(T, T)).toBe('~<1m');
  // the two parts are each rounded down on their own: 119 seconds of work and 3719 seconds of pause
  expect(build(T, T + 119 + 3719, [T, T + 119, T + 119 + 3719])).toBe('~1m (+1h01 no commits)');
  expect(stageTimeText(3660, 0)).toBe('~1h01');
  expect(stageTimeText(0, 59)).toBe('~<1m');
});

it('risk:data-loss a stage with an end that is missing or lies before its start has no figure, and a neighbour has one only from two known ends', () => {
  const stages = [
    { stage: 'intent' as const, end: min(10) },
    { stage: 'plan' as const, end: undefined },
    { stage: 'build' as const, end: min(40) },
    { stage: 'review' as const, end: min(30) },
    { stage: 'verify' as const, end: min(50) },
  ];
  const times = [min(0), min(10), min(30), min(40), min(50)];
  expect(stageTimes({ start: min(0), stages }, times)).toEqual([
    { stage: 'intent', text: '~10m' },
    { stage: 'verify', text: '~20m' },
  ]);
  expect(stageTimes({ start: undefined, stages: stages.slice(0, 1) }, times)).toEqual([]);
});

it('risk:complex-branching a lane has its own stages, only the finished ones are timed, and one that is turned off is left out', () => {
  const none = (): boolean => false;
  for (const lane of ['M', 'L', 'P'] as const) {
    expect(finishedStages(lane, 'intent', none)).toEqual([]);
    expect(finishedStages(lane, 'plan', none)).toEqual(['intent']);
    expect(finishedStages(lane, 'build', none)).toEqual(['intent', 'plan']);
    expect(finishedStages(lane, 'verify', none)).toEqual(['intent', 'plan', 'build', 'review']);
    expect(finishedStages(lane, 'done', none)).toEqual(['intent', 'plan', 'build', 'review', 'verify']);
  }
  expect(finishedStages('M', 'done', (stage) => stage === 'review')).toEqual(['intent', 'plan', 'build', 'verify']);
  expect(finishedStages('M', 'review', (stage) => stage === 'plan')).toEqual(['intent', 'build']);
  expect(finishedStages('S', 'review', none)).toEqual(['intent', 'build']);
  expect(finishedStages('S', 'done', none)).toEqual(['intent', 'build', 'review']);
  expect(finishedStages('R', 'intent', none)).toEqual([]);
  expect(finishedStages('R', 'research', none)).toEqual(['intent']);
  expect(finishedStages('R', 'done', none)).toEqual(['intent']);
});
