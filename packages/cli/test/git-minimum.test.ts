// The readers that ask git about many tickets in one call lean on the shape of git's answer. README names the oldest git
// accord supports, and a job of ci.yml runs those readers, each beside its per-ticket reader, on that git. Both real
// files are read here, so the sentence, the job and the list of test files cannot drift apart.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const MINIMUM = '2.39';

/** The test files that hold a batched git reader against the reads it replaces, or the number of git calls it starts. */
const FILES = [
  'audit-spawns',
  'batch-review-fixes',
  'claim-facts',
  'claim-facts-many',
  'claim-ruleset',
  'dry-clean-oracle',
  'git-batch',
  'lane-r',
  'merged-blobs',
  'queued-batch',
  'research-batch',
  'research-batch-histories-1',
  'research-batch-histories-2',
  'research-batch-shapes',
  'research-budget',
].map((name) => `packages/cli/test/${name}.test.ts`);

interface Job {
  name?: string;
  'runs-on'?: string;
  container?: string;
  if?: string;
  needs?: string[];
  env?: Record<string, unknown>;
  steps: Array<{ name?: string; if?: string; uses?: string; run?: string }>;
}

const read = (path: string): string => readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), 'utf8');
const jobs = (parse(read('.github/workflows/ci.yml')) as { jobs: Record<string, Job> }).jobs;
/** Read inside each case, so a missing job fails the cases and not the loading of the file. */
const job = (): Job => {
  expect(Object.keys(jobs)).toContain('git239');
  return jobs.git239;
};
const runs = (): string[] => job().steps.map((s) => s.run ?? '');

describe(`git ${MINIMUM} is the oldest supported git`, () => {
  it('risk:regression README and the job name the same git version', () => {
    const readme = /Node [\d.]+ or newer and git (\d+\.\d+) or newer\./.exec(read('README.md'))?.[1];
    expect(readme, 'README.md names a minimum git beside the Node version').toBe(MINIMUM);
    expect(job().name).toBe(`batched git readers on git ${readme}`);
  });

  it('risk:regression the job stops on another git before it installs anything', () => {
    // The image decides which git runs, so a newer image must fail here rather than pass for the wrong git.
    const check = runs().findIndex((run) => run.includes('git --version'));
    const install = runs().indexOf('npm ci');
    expect(check, 'a step reads git --version').toBeGreaterThanOrEqual(0);
    expect(check).toBeLessThan(install);
    expect(job().steps[check].if).toBeUndefined();

    const source = /grep -E '([^']+)'/.exec(runs()[check])?.[1];
    expect(source, 'the step fails unless grep -E matches the version').toBeDefined();
    const accepts = new RegExp(source as string);
    expect(accepts.test('git version 2.39.5')).toBe(true);
    for (const other of ['git version 2.38.1', 'git version 2.47.3', 'git version 2.390.0', 'git version 12.39.0']) {
      expect(accepts.test(other), other).toBe(false);
    }
  });

  it('risk:regression the job runs every batched-reader test file in one vitest run, and each file exists', () => {
    expect(job().container).toBe('node:22-bookworm');
    const tests = runs().filter((run) => run.startsWith('npm test -- '));
    expect(tests).toHaveLength(1);
    expect(tests[0].trim().split(/\s+/).slice(3).sort()).toEqual([...FILES].sort());
    for (const file of FILES) expect(existsSync(fileURLToPath(new URL(`../../../${file}`, import.meta.url))), file).toBe(true);
  });

  it('risk:regression ci-ok needs the job, and only the macOS job may be skipped', () => {
    expect(job().if, 'the job has no condition that could skip it').toBeUndefined();
    const gate = jobs['ci-ok'];
    expect(gate.needs).toContain('git239');
    expect(gate.steps.map((s) => s.run ?? '').join('\n')).toContain('all(.value.result == "success" or (.key == "macos" and .value.result == "skipped"))');
  });
});
