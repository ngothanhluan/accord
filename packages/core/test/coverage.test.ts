// Phase 10.1.1 D-03 and its full-path Ruling: which changed files every reviewer reply must cover, which are exempt and why, and the pure check that names the files a reply left out. Pure: the host hands
// core the changes from git and the reply text.
import { describe, expect, it } from 'vitest';
import { checkCoverage, coverageOf } from '../src/index.js';

describe('coverageOf (D-03)', () => {
  it('risk:parsing a lock file is exempt with its reason and a source file is required (D-03)', () => {
    expect(
      coverageOf([
        { path: 'src/a.ts', status: 'M', binary: false },
        { path: 'yarn.lock', status: 'M', binary: false },
      ]),
    ).toEqual({ required: ['src/a.ts'], exempt: [{ path: 'yarn.lock', reason: 'lock file' }] });
  });
});

describe('checkCoverage (D-03)', () => {
  it('risk:parsing a reply that names one of two required files starts the block and misses the other (D-03)', () => {
    expect(checkCoverage('Coverage:\n- src/a.ts\n', ['src/a.ts', 'src/b.ts'])).toEqual({ started: true, missing: ['src/b.ts'], skipped: [] });
  });
});
